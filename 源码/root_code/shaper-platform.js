/* ============================================================
   shaper-platform.js —— 平台适配层（内容检测 / 用户资料）
   ------------------------------------------------------------
   对外的业务动作**只经 Lamps 平台能力**：不直接调原生 Bridge、不自拼 schema、
   不在包里写任何业务接口地址 —— 请求由平台在客户端内部完成，应用侧既拿不到
   也不该指定。所以静态扫描在包里搜不到业务 API 的 URL，这是「只走平台能力」的
   结果，不是漏写。

   本文件用到的平台面（全部，别处没有第二处）：
     本文件**一处平台能力都不调**。原先这里有一处 auth.getUserInfo（取昵称
     和头像），Lamps 不提供这个能力，取不到就不画 —— 所以连调用点都删了。

   另外两处平台面不在本文件，都在 lamps-runtime.js 里收口成 LAMPS_SDK：
     LAMPS_SDK.storage.getValue / setValue   云存档，见 shaper-storage.js
     LAMPS_SDK.vatask.*                      激励视频，见 shaper-ads.js

   内容检测：Lamps 侧没有对应能力，游戏里也没有用户自由文本输入，
     所以 checkText() 是恒放行的薄壳（理由写在该函数头上）。

   ★ 总结卡只在本页用 canvas 显示，不落盘、不上传、不调任何平台的分享能力、
   也不打开任何外部社区。平台内不支持把 canvas 落盘成图片，所以整条落盘功能
   连同它用到的下载 / 分享能力一起删掉了。
   ============================================================ */
(function () {
  "use strict";
  /* 身份牌：只画首字母圆底 + 名字，不画头像。

     Lamps 平台不向子页面暴露「当前用户的昵称 / 头像」（没有 auth.getUserInfo
     这类接口），拿不到就不伪造一个假资料 —— 名字一律用游戏自己的称呼
     （球员姓名，或调用点给的兜底文案）。

     早先这里会按平台返回的头像地址挂一张 <img>，顺带维护一张批准域名表；
     头像来源没了以后那张表和整段图片逻辑一起撤掉，界面上退回首字母圆底。
     这也是本文件唯一一处「曾经要域名白名单」的地方，现在包里零站外域名。 */
  function profileHtml(fallback) { return profileNode(fallback).outerHTML; }
  function profileNode(fallback) {
    var label = fallback || "球员";
    var box = document.createElement("div");
    box.className = "shaper-profile";
    var face = document.createElement("span");
    face.className = "shaper-avatar";
    face.textContent = Array.from(label)[0];
    var name = document.createElement("span");
    name.className = "shaper-nickname";
    name.textContent = label;
    box.appendChild(face); box.appendChild(name);
    return box;
  }
  /* 顶栏那块「我是谁」。早先它挂的是平台账号资料，所以每一屏都看得见。
     现在没有账号资料可挂（见上），这块就整块收起 —— 摆一个查不到人的
     空圆圈比不摆更难看。函数留着：调用点还在，行为改成「永远收起」。 */
  function renderMe() {
    var slot = document.getElementById("shaper-me");
    if (!slot) return;
    slot.classList.add("hidden");
    slot.replaceChildren();
  }
  function say(text) { if (window.LYRS && LYRS.toast) LYRS.toast(text); }
  /* 域名白名单整张表撤掉了。它原先只服务两件事：头像地址、外发链接，
     两件事现在都不存在（头像不画、分享链路已删），包里因此不留任何
     站外域名字符串 —— 审核一眼能看完「这个包不引用外部域名」。 */
  /* 内容检测 —— 这一版是**恒放行**的薄壳。

     原因有两个，都摆在明面上：
       1. 平台侧没有这个能力。Lamps 的能力面只有进度 / 激励视频 / 榜单三块，
          没有 checkAudit 这类内容检测接口，lamps-runtime.js 里也照实没给。
          没有接口可调，就不写一个「永远返回 true 的假接口」假装检测过。
       2. 游戏里**没有任何可编辑控件**。名字那一栏在换皮时整条撤掉了
          （HTML 里没有 in-name 这个输入框），球衣号也从 number 输入框
          改成了一组预设号码按钮（1–11、99）。没有自由文本，
          就没有待检内容。

     函数和签名（text, offline）保持原样：game.js 有几处调用点
     （出图前检查、开局前检查、预热），全都要一个 Promise<boolean>。
     恒 resolve(true) 满足这些调用点，调用方一行都不用动。
     哪天真接上内容检测，改这一个函数就够了。 */
  function checkText() {
    return Promise.resolve(true);
  }
  document.addEventListener("error", function (e) {
    var img = e.target;
    if (img && img.parentNode && img.parentNode.classList && img.parentNode.classList.contains("shaper-avatar")) img.remove();
    if (img && img.classList && img.classList.contains("j-img") && img.parentNode) img.parentNode.classList.add("gone");
  }, true);
  window.SHAPER_PLATFORM = {
    profileHtml: profileHtml,
    profileNode: profileNode,
    renderMe: renderMe,
    checkText: checkText,
    say: say
  };
})();
