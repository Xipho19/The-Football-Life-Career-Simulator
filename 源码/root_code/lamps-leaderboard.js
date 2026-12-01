/* ============================================================
   lamps-leaderboard.js —— Lamps 排行榜入口
   ------------------------------------------------------------
   对应 skill: lamps-game-leaderboard（version "9"）
   对外只暴露：
     window.LampsPlatform.submitLeaderboardScore(score, gameRankType?, dataLoad?)
     window.LampsPlatform.getLeaderboard(gameRankType?)
     window.LampsPlatform.getMyLeaderboardRecord(gameRankType?)

   契约（照 skill 原文）：
     · 返回 Promise，失败用 ok:false 给出，不会 reject
     · UA 不含 LampsSDK 时：提交直接返回 ok:false「排行榜暂时打不开」；
       getLeaderboard 返回空列表；getMyLeaderboardRecord 返回 record: null
       —— 这是为了让站外预览不至于报错，不是降级伪装
     · 得分只接受整数，小数截断，无法转数字返回 ok:false
     · gameRankType 自己选定稳定字符串，提交与查询必须用同一个值
     · dataLoad 必须是普通对象，不要传数组或基本类型
     · 读榜单看 res.data.list；读本人最佳看 res.data.record
     · 严禁用 localStorage / fetch 冒充云端榜单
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

  function hasLampsSdkUa() {
    try {
      return (
        String((global.navigator && global.navigator.userAgent) || "").indexOf(
          "LampsSDK"
        ) !== -1
      );
    } catch (e) {
      return false;
    }
  }

  function callHost(method, payload) {
    var b = bridge();
    if (!b || typeof b.callHost !== "function") {
      return Promise.resolve({
        ok: false,
        message: "榜单功能暂时用不了",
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

  function toLeaderboardScore(score) {
    if (typeof score === "number" && isFinite(score)) return Math.trunc(score);
    if (typeof score === "string" && String(score).trim()) {
      var parsed = Number(score);
      if (isFinite(parsed)) return Math.trunc(parsed);
    }
    return null;
  }

  function toGameRankType(value) {
    if (typeof value !== "string") return "";
    return String(value).trim();
  }

  function withGameRankType(payload, gameRankType) {
    var type = toGameRankType(gameRankType);
    if (type) payload.gameRankType = type;
    return payload;
  }

  function toDataLoad(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value;
  }

  function withDataLoad(payload, dataLoad) {
    var data = toDataLoad(dataLoad);
    if (data) payload.dataLoad = data;
    return payload;
  }

  function submitLeaderboardScore(score, gameRankType, dataLoad) {
    if (!hasLampsSdkUa()) {
      return Promise.resolve({
        ok: false,
        message: "排行榜暂时打不开",
        data: null,
      });
    }
    var normalized = toLeaderboardScore(score);
    if (normalized == null) {
      return Promise.resolve({
        ok: false,
        message: "分数得是整数",
        data: null,
      });
    }
    return callHost(
      "submitLeaderboardScore",
      withDataLoad(withGameRankType({ score: normalized }, gameRankType), dataLoad)
    );
  }

  function getLeaderboard(gameRankType) {
    if (!hasLampsSdkUa()) {
      return Promise.resolve({
        ok: true,
        data: { list: [] },
      });
    }
    return callHost("getLeaderboard", withGameRankType({}, gameRankType));
  }

  function getMyLeaderboardRecord(gameRankType) {
    if (!hasLampsSdkUa()) {
      return Promise.resolve({
        ok: true,
        data: { record: null },
      });
    }
    return callHost(
      "getMyLeaderboardRecord",
      withGameRankType({}, gameRankType)
    );
  }

  var api = global.LampsPlatform || {};
  api.submitLeaderboardScore = submitLeaderboardScore;
  api.getLeaderboard = getLeaderboard;
  api.getMyLeaderboardRecord = getMyLeaderboardRecord;
  if (!api.bridge) api.bridge = bridge;
  global.LampsPlatform = api;
})(typeof window !== "undefined" ? window : globalThis);
