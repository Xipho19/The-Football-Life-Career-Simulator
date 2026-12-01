/* 绿茵人生 —— 随机事件库

   一个事件长这样：
     id      唯一标识
     title   标题，可用 {club} {rival} {league} 插值
     weight  基础权重，越大越常出现
     cn      true = 中国特色事件。这类事件只在球员还在国内联赛时才进池子
             （出国踢球以后就不该再有人拿红包找你了），并且总量被 CN_RATIO 压着，
             保证一段生涯里它们是佐料不是主食。
     stage   限定阶段：youth(16-20) / prime(21-32) / vet(33+)，不写就是全程
     tone    "light" = 场外日常的轻喜剧。整组一段生涯最多出 3 次、停赛期不出，
             限制写在 sim.js 的 pickEvent 里。详见文件末尾那一组的说明。
     when    额外触发条件，拿到状态快照 s 返回 bool
     desc    正文，同样支持插值
     options 选项数组，每项 { label, hint, odds, apply(s, rng) -> 结果 }

   带概率的选项：apply 里掷 hit(rng, p) 的那些，点下去会先跑一段两边跳的抽签动画。
   两边的文字这么来：
     · hint 写成「60% 载入集锦 / 40% 打飞看台」的，直接从 hint 里拆，不用额外写字段；
     · hint 是句大白话（"赌运气"）又不想剧透的，补一个 odds: ["中了的说法", "没中的说法"]，
       顺序必须是「hit 命中 / 没命中」，跟 apply 里那个三元的两支对上。
   两样都没有就退回「成了 / 没成」，不会坏，只是不好看。

   apply 返回的结果对象里可以放：
     ovr        立即能力变化（会被年龄和天赋摊平，是一次性冲击）
     roleDelta  队内地位升降，±1 一档
     guanxi     关系 ±，影响国字号征召和裁判尺度
     clean      清白 ±，掉太低会在反腐事件里被带走
     fame       名气 ±，影响舆论类事件和商业收入
     money      个人财富变化，单位万元人民币
     ban        禁赛期数
     retire     true = 直接退役
     leave      true = 本期结束后强制离队
     mult       本期夺冠概率倍率，如 { league: 2, cont: .5 }
     text       结果文案（必填，玩家只看这个）
*/
(function () {
  "use strict";

  // 掷一次骰子。rng() 返回 [0,1)。
  // 顺手把最后这一掷记下来（概率是多少、中没中），game.js 的抽签动画要照着它决定落点。
  // 只记不改，rng 的消耗和以前一模一样，同种子的生涯不受影响。
  var lastRoll = null;
  var forced = null;              // 作弊码用：null = 照常掷，true/false = 钦定这一掷的结果
  var tilt = null;                // 骰子加成用：把原概率换算成加成后的概率，null = 原样
  function hit(rng, p) {
    // 钦定结果也照样掷一次：rng 的消耗必须和以前一格不差，
    // 否则同种子的正常局会跟着变，服务端重放也对不上。
    var q = tilt ? tilt(p) : p;
    var ok = rng() < q;
    if (forced !== null) ok = forced;
    lastRoll = { p: q, ok: ok };
    return ok;
  }
  window.EV_ROLL = {
    reset: function () { lastRoll = null; },
    last: function () { return lastRoll; },
    /* 作弊码的入口，给 sim.js 的 cheatResolve 用：钦定 true 跑一遍、钦定 false
       再跑一遍，挑对玩家更有利的那一支。为什么不直接把 hit 钉成 true —— 见那边的注释。
       传 null 恢复正常掷骰。 */
    force: function (v) { forced = (v === true || v === false) ? v : null; },
    /* 骰子加成：sim.js 在结算某个选项时传入一个「原概率 → 真掷概率」的函数。 */
    tilt: function (fn) { tilt = typeof fn === "function" ? fn : null; }
  };

  /* ==================== 跟面板挂钩的概率 ====================

     以前所有概率都是写死的：能力 46 的替补和能力 92 的核心站上点球点，
     都是五五开。玩家盯着左边那张卡上的数字做了半天决策，到了掷骰子这一步
     那些数字一个也不参与 —— 这正是「有些概率感觉可以和数据面板挂钩」说的事。

     接法是给选项加一个可选的 p(s)：
       · sim.js 在 resolveEvent 里先算出 p，再把它作为第三个参数交给 apply，
         apply 里写 hit(rng, p) 就行；
       · hint 也可以写成函数 (s, p) => "72% 罚进 / 28% 被扑出"，
         由同一个 p 现拼出来。
     两处读的是同一个数，所以「界面上写的概率」和「真掷的概率」不可能对不上。
     没写 p 的选项一切照旧，还是那个写死的数。

     odds()：base 是「各项都在中游」时的成功率，terms 里每一项是
     [当前值, 中位数, 每差一点挪多少]，最后夹在 [lo, hi] 里。
     两头都留口子是有意的：堆满了也不该 100%，一无所有也不该 0% ——
     写成必中或必挂，这一格就不必点了。 */
  function odds(base, terms, lo, hi) {
    var p = base;
    for (var i = 0; i < terms.length; i++) {
      p += (terms[i][0] - terms[i][1]) * terms[i][2];
    }
    return Math.max(lo == null ? .1 : lo, Math.min(hi == null ? .9 : hi, p));
  }
  // 把概率拼成 hint 那种「72% 这样 / 28% 那样」的说法，game.js 照样能拆出两边的标签
  function pctHint(p, a, b) {
    var n = Math.round(p * 100);
    return n + "% " + a + " / " + (100 - n) + "% " + b;
  }

  /* 按位置挑一句结果文案。用法：byPos(s, { gk: "…", def: "…", other: "…" })，
     没写的那一档退回 other。

     为什么需要它：这个库里一百多条是通用事件，写的时候脑子里默认站着一个
     踢球的人 —— 于是门将会收到「你从中卫挪到了边路」「你在角旗区前面助攻了
     一个球」「两回合你一球一助攻」。数值上没错，读起来出戏，而出戏一次
     就把前面攒的可信度全花掉了。

     只换文案，不换数值和骰子：hit() 的消耗一格不差，同种子的生涯和服务端
     重放都不受影响。位置专属的**事件**是另一回事，那些照旧卡 when。

     串位是扫得出来的，别靠眼睛：node tools/check-pos-text.js。 */
  function byPos(s, m) {
    return (s && m[s.posGroup]) || m.other;
  }

  var EVENTS = [

    /* ==================== 通用：训练与身体 ==================== */
    {
      id: "extra_training", title: "留下来加练", icon: "🏃", weight: 90, repeat: 2,
      desc: "球队安排了一轮封闭训练，教练问你跟不跟着上量。",
      options: [
        { label: "跟上练", hint: "70% 球技+4 / 30% 球技-2",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 4, text: "整轮练完，体脂掉了，停球也稳了。教练开始在战术板上把你的名字往前提。" }
              : { ovr: -2, text: "练到第三周就伤了。在床上躺了两个月，回来发现自己的位置已经换人。" };
          } },
        { label: "照原计划走", hint: "一切照旧",
          apply: function () { return { text: "你按自己的节奏练完了。没什么惊喜，也没出岔子。" }; } }
      ]
    },
    {
      id: "nutritionist", title: "那套食谱", icon: "🥗", weight: 70,
      desc: "队医给你列了一份难以下咽的食谱，说照着吃能多踢三年。",
      options: [
        { label: "就按这个吃", hint: "65% 球技+3 / 35% 球技-1",
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { ovr: 3, text: "半年后体能测试全线回升。你也顺带摸清了水煮西兰花的七种做法。" }
              : { ovr: -1, text: "体重掉了六公斤，对抗也跟着没了。教练让你先把肉长回来。" };
          } },
        { label: "该吃就吃", hint: "一切照旧",
          apply: function () { return { text: "你照旧吃自己的。队医耸耸肩，那份食谱后来贴到了别人的柜门上。" }; } }
      ]
    },
    {
      id: "supplement", title: "没有标签的瓶子", icon: "💊", weight: 40,
      desc: "有人往你手里塞了两瓶看不清字的胶囊：「队里好几个人都在吃，查不出来。」",
      options: [
        { label: "吃下去", hint: "72% 球技+6 / 28% 停赛+名声重创",
          apply: function (s, rng) {
            return hit(rng, .72)
              ? { ovr: 6, clean: -12, text: "体能确实上了一个台阶。那两瓶里装的是什么，你一直没问。" }
              : { ovr: -3, clean: -25, ban: 1, fame: -20,
                  text: "赛后被抽检，结果阳性。禁赛通知贴出来那天你才明白，「查不出来」只是句安慰。" };
          } },
        { label: "扔掉", hint: "名声+5",
          apply: function () { return { clean: 5, text: "你把那两瓶东西倒进了马桶。递瓶子的人此后再没出现在你面前。" }; } }
      ]
    },
    {
      id: "load", title: "一周三赛", icon: "📅", weight: 65, repeat: 2, stage: "prime",
      desc: "赛程密到七天三场。队医劝你歇一轮，主教练希望场场都看到你。",
      options: [
        { label: "一场不落", hint: "68% 位置上升 / 32% 伤停",
          apply: function (s, rng) {
            return hit(rng, .68)
              ? { roleDelta: 1, fame: 6, text: "这段时间你一分钟没歇。更衣室里再没人讨论主力该是谁。" }
              : { ovr: -4, roleDelta: -1, text: "联赛第 31 轮，身边没人，你自己倒了下去。医生的诊断是长期积劳。" };
          } },
        { label: "听医生的", hint: "位置下滑，球技+2",
          apply: function () { return { roleDelta: -1, ovr: 2, text: "一半的比赛没上，身体保住了，首发没了。" }; } }
      ]
    },

    /* ==================== 通用：位置与队内 ==================== */
    {
      id: "position_change", title: "换个位置踢", icon: "🔄", weight: 55,
      // 门将不改位置。中卫改后腰、边锋改边后卫都是常事，门将改踢别的位置
      // 一个赛季里全世界也出不了一例 —— 这条以前没写，门将撞见「改踢另一个位置」
      // 是这个事件库里最扎眼的一处串位。
      when: function (s) { return s.posGroup !== "gk"; },
      desc: "主教练把你叫进办公室，想让你改踢别的位置——「那边更缺人」。",
      options: [
        { label: "换位置", hint: "首发稳的，但球技短期-2",
          apply: function () { return { ovr: -2, roleDelta: 1, text: "新位置踢得别扭，可每场名单里都有你。踢顺了之后，你反倒觉得这地方更对路。" }; } },
        { label: "不换", hint: "上场时间下降",
          apply: function () { return { roleDelta: -1, text: "你守着自己那块地不走，教练也守着他的选择。两边都没让步。" }; } }
      ]
    },
    {
      id: "competition", title: "来了个抢饭碗的", icon: "⚔️", weight: 60, repeat: 2,
      /* 用户报的：「我在球队的地位已经是绝对核心了，突然蹦出来个事件说
         球队要找个人来顶替我位置」。俱乐部当然还会在你的位置上买人，但
         买来的人是不是冲着「顶掉你」来的，取决于你现在是谁 —— 绝对核心
         那一档走下面的 competition_star（同一件事，措辞和结果都不一样）。 */
      when: function (s) { return s.roleRank <= 3; },
      desc: "{club}砸钱买了个跟你踢同一个位置的，见面会上管他叫「体系升级的关键一环」。",
      options: [
        { label: "争一争", hint: "50% 位置上升 / 50% 沦为轮换",
          apply: function (s, rng) {
            if (!hit(rng, .5)) {
              return { roleDelta: -2, text: "他的转会费是你的十倍，教练当然得用。你开始记住替补席第几个座位最不硌人。" };
            }
            // 抢位置这事各个位置都有，但「凭什么赢下来」不一样
            var how = s.posGroup === "gk" ? "热身赛你两场没丢球，他漏了三个"
                    : s.posGroup === "def" ? "热身赛你守的那一侧一直没被突破"
                    : "热身赛你独中两元，他一球未进";
            return { roleDelta: 1, ovr: 2, fame: 8, text: how + "。首发名单里写的依然是你。" };
          } },
        { label: "寻个机会走", hint: "这一期打完就走",
          apply: function () { return { leave: true, text: "你让经纪人把话递了出去：只要能踢上球，去哪都行，就是不待在这儿。" }; } }
      ]
    },
    {
      /* 绝对核心版本。同样是「队里买了个同位置的」，但你已经是这支队的答案，
         所以这件事的题目变了：不是保不保得住位置，是愿不愿意让出一部分。 */
      id: "competition_star", title: "俱乐部找了个接班人", icon: "🧩", weight: 52, repeat: 2,
      when: function (s) { return s.roleRank >= 4; },
      desc: "{club}签了个同位置的年轻人。发布会上教练把话说得很清楚：「买他是为了让主力少踢十场，不是来顶谁的。」",
      options: [
        { label: "杯赛和垃圾时间都让出去", hint: "收着踢，身体先顾住",
          apply: function () { return { ovr: 2, roleDelta: -1, fame: 3,
            text: "整个赛季你少踢了九场，全是胜负早定的那种。三月赛程最挤的时候，主力里只有你没进理疗室。" }; } },
        { label: "一场也不让", hint: "场次拉满，但后果自己担", odds: ["顶住了", "顶不住"],
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 10, roleDelta: 1,
                  text: "那个赛季你一分钟没缺。他一整年只踢了四百分钟，赛季结束就转会走了。" }
              : { ovr: -3, roleDelta: -1,
                  text: "四月，大腿后侧终于响了一下。最后八轮你躺着看完，场上全是他。" };
          } }
      ]
    },
    {
      id: "prospect", title: "梯队冒出个十八岁的", icon: "🌱", weight: 45, stage: "vet",
      // 原来写的是「一个 18 岁的边锋，训练里过你像过训练桩」——门将和中卫都不吃这一套。
      // 抢班夺权这件事跟位置无关，写成同位置的后辈就行。
      // 「训练里已经压得你抬不起头」放在一个绝对核心身上是失真的，
      // 那一档走 competition_star。
      when: function (s) { return s.roleRank <= 3; },
      desc: "梯队提上来一个十八岁的，位置和你一样，训练里已经把你压得抬不起头。记者的稿子都写好了。",
      options: [
        { label: "带着他练", hint: "球队捧杯机会翻倍，自己位置下滑",
          apply: function () { return { roleDelta: -1, mult: { league: 2, cup: 2 }, fame: 5,
            text: "你把自己会的都教了。赛季末他拿了最佳新人，致谢名单第一个念的是你的名字。" }; } },
        { label: "把他压住", hint: "50% 保住位置 / 50% 更衣室里失人心",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: 1, text: "你靠表现把话说了，他又回到了替补席。教练说，老将还是稳。" }
              : { roleDelta: -2, fame: -8, text: "队里开始传你压新人。教练干脆两个都不用，先上了第三个人。" };
          } }
      ]
    },
    {
      id: "captain", title: "那条袖标", icon: "🎖️", weight: 40, stage: "prime",
      when: function (s) { return s.roleRank >= 3 && s.seasonsAtClub >= 2; },
      desc: "老队长离队，教练在几个人里挑不定，顺口问了你一句：愿不愿意。",
      options: [
        { label: "戴上", hint: "声望+，但责任也大", odds: ["压得住", "顶不住"],
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { fame: 15, roleDelta: 1, text: "袖标戴上了。你开始练习在输球之后，第一个走向看台。" }
              : { fame: -6, ovr: -1, text: "成绩一差，骂声全冲着袖标去。你这才掂出那块布的重量。" };
          } },
        { label: "让给人家", hint: "一切照旧",
          apply: function () { return { text: "你说自己还是只想专心踢球。教练点点头，这事就翻篇了。" }; } }
      ]
    },
    {
      id: "coach_change", title: "新教练来了", icon: "📋", weight: 55, repeat: 3,
      desc: "{club}中途换了帅。新教练第一堂训练课，就把所有人的位置重新排了一遍。",
      options: [
        { label: "跟着他的路子走", hint: "55% 位置上升 / 45% 下降",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { roleDelta: 1, ovr: 1, text: "新体系反倒合你的胃口。发布会上，新帅专门点了你的跑动。" }
              : { roleDelta: -1, text: "你不在他的计划里。他到走都没把你的名字叫全。" };
          } }
      ]
    },

    /* ==================== 通用：转会与去留 ==================== */
    {
      id: "rival_offer", title: "同城死敌来敲门", icon: "🔥", weight: 70, stage: "prime",
      desc: "{rival}来挖你。钱更多，荣誉也更近，代价是穿上这座城市最不该穿的那件球衣。",
      options: [
        { label: "走一趟", hint: "转投{rival}，捧杯机会提升，声望受损",
          apply: function (s) { return { transferTo: s.rivalId, fame: -18, mult: { league: 1.8, cont: 1.8 },
            text: "你走了。老东家的球迷在你楼下拉了条横幅，上面没有一个脏字，可每个字都很难听。" }; } },
        { label: "留下来", hint: "位置更稳，声望+",
          apply: function () { return { fame: 14, roleDelta: 1, text: "你在采访里说「我不走」。后来这句话被印上了看台的横幅。" }; } }
      ]
    },
    {
      id: "crisis", title: "球队掉进了保级区", icon: "📉", weight: 50,
      // 保级版只给中游往下的队。以前这条没限制，于是曼城也会「半个赛季只赢两场，
      // 保级区就在脚下」—— 豪门有豪门的掉队，见下面那条 crisis_big。
      when: function (s) { return s.clubRep <= 2; },
      desc: "{club}半个赛季只赢了两场，脚底下就是降级区。已经有别的队来打听你。",
      options: [
        { label: "留下陪球队保级", hint: "捧杯机会归零，声望+",
          apply: function () { return { fame: 12, mult: { league: 0, cup: .5 },
            text: "你留了下来，最后一轮还打进了保级的关键一球。这个赛季你什么都没拿到，除了球迷会一直记着你。" }; } },
        { label: "离开", hint: "这一期打完就走",
          apply: function () { return { leave: true, fame: -8, text: "球队最难的时候，你递了转会申请。这件事会被记很久。" }; } }
      ]
    },
    {
      // 同一件事落在豪门身上是另一副样子：不是保级，是掉出争冠圈、主帅被架在火上。
      id: "crisis_big", title: "争冠没戏了", icon: "📉", weight: 50,
      when: function (s) { return s.clubRep >= 3; },
      // 豪门不会「半个赛季只赢两场」，那是保级队的数字。放到这种队身上，
      // 三连败就已经是能上头版的危机了。
      desc: "{club}三连败，榜首已经看不见了。主帅要下课的消息一天一个说法，更衣室分成两拨人。",
      options: [
        { label: "站出来顶着", hint: "捧杯机会减半，声望+",
          apply: function () { return { fame: 14, mult: { league: .4, cup: 1.2 },
            text: "发布会上你把话讲死了：成绩是全队的事。那半个赛季你场场首发，球队最终没追上，但更衣室的事再没人提。" }; } },
        { label: "不掺和", hint: "一切照旧",
          apply: function () { return { text: "你一句话没说。主帅走那天你在训练场，隔着玻璃看他往车上搬东西。" }; } },
        { label: "让经纪人去放话", hint: "这一期打完就走，声望-",
          apply: function () { return { leave: true, fame: -8,
            text: "「这种球队配不上他」——这话见报第二天，看台就有人举出你的名字，是骂人的那种。" }; } }
      ]
    },
    {
      id: "renew", title: "谈合同", icon: "✍️", weight: 50, stage: "prime",
      when: function (s) { return s.seasonsAtClub >= 3; },
      desc: "合同只剩一年。俱乐部开的价比你预想的低了一截，经纪人说可以再拖一拖。",
      options: [
        { label: "签字", hint: "位置稳当，进账平平",
          apply: function (s) { return { money: 100 + s.ovr * 4, roleDelta: 1,
            text: "你签了。数字不算好看，但住处和孩子上学的事不用再操心。" }; } },
        { label: "熬成自由身", hint: "60% 大合约到手 / 40% 没人来问",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 400 + s.ovr * 7, leave: true, text: "自由身换回一份翻倍的合同。经纪人这一把赌赢了。" }
              : { money: -60, roleDelta: -2, text: "拖到最后没人接。俱乐部把你摁在替补席上，等你主动降价。" };
          } }
      ]
    },
    {
      id: "return_home", title: "家里那通电话", icon: "🏠", weight: 40, stage: "prime",
      when: function (s) { return !s.inChina; },
      desc: "父母年纪上来了，每次通话都问你什么时候回国踢。国内的报价也一直没断。",
      options: [
        { label: "回国内", hint: "回中超，进账大增，球技停滞",
          apply: function () { return { returnHome: true, money: 180, ovr: -2,
            text: "回国首战，全场都在喊你的名字。这种感觉你已经很久没尝过。" }; } },
        { label: "再踢几年", hint: "球技+2，家庭关系受损",
          apply: function () { return { ovr: 2, fame: -3,
            text: "你留了下来。那年春节还是没回去，视频里母亲把手机凑得很近。" }; } }
      ]
    },

    /* ==================== 通用：场上与场外 ==================== */
    {
      id: "penalty", title: "那个点球", icon: "🥅", weight: 35, stage: "prime",
      // 补时最后一分钟的点球轮不到门将走过半场来罚。门将想罚点球有自己那条
      // gk_shootout_pen，那条写的是点球大战最后一轮，那才是门将真会上去的场合。
      when: function (s) { return s.roleRank >= 3 && s.posGroup !== "gk"; },
      desc: "杯赛决赛，补时最后一分钟，主裁的手指向点球点。你走过去，把球放好。",
      options: [
        { label: "往左下角踢", p: penaltyOdds,
          hint: function (s, p) { return pctHint(p, "一蹴而就", "让人扑了"); },
          apply: function (s, rng, p) { return penaltyResult(rng, p); } },
        { label: "往右上角踢", p: penaltyOdds,
          hint: function (s, p) { return pctHint(p, "打进", "被挡出"); },
          apply: function (s, rng, p) { return penaltyResult(rng, p); } },
        // 勺子比推射低一档，但高能力带来的加成更大：敢勺又勺得进的，靠的就是那点手感
        { label: "来记勺子", p: function (s) { return odds(.34, [[s.ovr, 62, .01]], .2, .72); },
          hint: function (s, p) { return pctHint(p, "勺子吊进", "被抱住了"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { fame: 30, ovr: 2, mult: { cup: 4 }, text: "球轻轻飘进网里，门将还趴在地上。这个镜头会被人反复播放一辈子。" }
              : { fame: -25, ovr: -2, text: "门将一步没挪，球稳稳抱进怀里。你连头都抬不起来。" };
          } }
      ]
    },
    {
      id: "red_card", title: "那张红牌", icon: "🟥", weight: 45, repeat: 2,
      desc: "你在中圈放倒了对方核心，主裁直接掏红牌。慢镜头看，那是个五五开的拼抢。",
      options: [
        { label: "认下来", hint: "禁赛两轮",
          apply: function () { return { banGames: 2, text: "你没有申诉。停赛的两场你坐上看台，等人走空了才离开。" }; } },
        { label: "赛后开火", hint: "声望+，停赛加到 4 场",
          apply: function () { return { banGames: 4, fame: 15, guanxi: -10,
            text: "混合区里你丢下一句「这哨子真该查查」。热搜第一挂了两天，追加停赛两场。" }; } }
      ]
    },
    {
      id: "statement", title: "话说过了", icon: "🎤", weight: 45, repeat: 2,
      desc: "输球后你在采访里说「有些人根本不想赢」。第二天全网都在猜你指的是谁。",
      options: [
        { label: "认错", hint: "位置下滑",
          apply: function () { return { roleDelta: -1, fame: -5, text: "俱乐部替你写好一份声明，你照着念完，全程没抬头。" }; } },
        { label: "不收回", hint: "声望+，更衣室里闹翻",
          apply: function () { return { fame: 20, roleDelta: -2, guanxi: -10,
            text: "你一个字也没收回。球迷说你敢讲真话，队友说你这人难处。两边都没说错。" }; } }
      ]
    },
    {
      id: "sponsor", title: "有品牌来签你", icon: "💼", weight: 45, stage: "prime",
      when: function (s) { return s.fame >= 45; },
      desc: "一个运动品牌找上门，开价比你半年工资还高，条件是要拍一支尬到不行的广告。",
      options: [
        { label: "签下", hint: "进账大增，声望+",
          apply: function (s) { return { money: 250 + s.fame * 5, fame: 10, ovr: -1,
            text: "广告一播，你在超市被认出来三回。那句台词被队友学了一整年。" }; } },
        { label: "拒绝", hint: "专心踢球，球技+2",
          apply: function () { return { ovr: 2, text: "你说时间要留给训练。品牌换了个人，那支广告后来还挺火。" }; } }
      ]
    },
    {
      id: "nightlife", title: "凌晨三点的照片", icon: "🌃", weight: 40, stage: "prime",
      // 原来写的是「某国脚凌晨三点仍在」—— 这条事件没有任何 caps 门槛，
      // 一个一次国家队都没进过的人被媒体叫「国脚」是错的。改成球队口径，
      // 顺带比原来更具体（{club} 会插成当前俱乐部）。
      desc: "赛季中途，你在酒吧的照片被人发上网，配文是「{club} 的人凌晨三点还没走」。",
      options: [
        { label: "认罚", hint: "进账-，声望小损",
          apply: function () { return { money: -90, fame: -8, text: "俱乐部的罚款通报贴在更衣室门口。你每天进出都得从它下面过。" }; } },
        { label: "说那是旧照片", hint: "50% 糊弄过去 / 50% 被扒",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { text: "三天就没人提了。网上永远有下一个人可以骂。" }
              : { fame: -22, roleDelta: -1, clean: -5, text: "有人放出了带日期的原图。你不光没洗清，还多贴了个「不诚实」的标签。" };
          } }
      ]
    },
    {
      id: "nt_conflict", title: "俱乐部不放行", icon: "🛫", weight: 45, repeat: 2, stage: "prime",
      when: function (s) { return s.caps >= 1; },
      desc: "国家队要集训，俱乐部拿着一纸伤情报告不放人。两边都把电话打到了你这儿。",
      options: [
        { label: "去报到", hint: "征召稳固，队内位置不保",
          apply: function () { return { guanxi: 12, roleDelta: -1, fame: 10,
            text: "你自己买了张机票飞过去。下一场大名单里，你的名字被划掉了。" }; } },
        { label: "留在队里", hint: "位置稳当，国字号机会下降",
          apply: function () { return { guanxi: -15, roleDelta: 1,
            text: "你留了下来。名单公布那天，评论区有人说你「心里没这个国家」。" }; } }
      ]
    },
    {
      id: "injury_peak", title: "偏偏这时候伤了", icon: "🩹", weight: 35, repeat: 2, stage: "prime",
      when: function (s) { return s.ovr >= 72; },
      desc: "膝盖有积液。队医说打一针能上，代价是这阵子打完可能得歇半年。前面就是决赛。",
      options: [
        { label: "打封闭上", hint: "捧杯机会大增，球技-4",
          apply: function () { return { ovr: -4, mult: { league: 2.5, cup: 3, cont: 2.5 }, fame: 18,
            text: "你把那场踢完了。奖杯举起来的时候，你想蹲下都得有人扶。" }; } },
        { label: "先养伤", hint: "捧杯机会降低，球技保住",
          apply: function () { return { mult: { league: .4, cup: .4, cont: .4 },
            text: "那场决赛你在看台上看完。膝盖保住了，别的什么也没保住。" }; } }
      ]
    },
    {
      id: "tattoo", title: "小臂上的图案", icon: "🖋️", weight: 25,
      desc: "你想在小臂上纹一整片。有人提醒：国内有些场合，你得穿长袖。",
      options: [
        { label: "纹上去", hint: "声望+，关系-",
          apply: function () { return { fame: 12, guanxi: -8, text: "图案确实好看。可之后每次转播，你都被人要求贴一块肉色胶布。" }; } },
        { label: "就这样吧", hint: "一切照旧",
          apply: function () { return { text: "你把图纸打印出来，贴在衣柜门上，一贴就是好几年。" }; } }
      ]
    },
    {
      id: "study", title: "那张学历", icon: "📚", weight: 25, stage: "youth",
      // 说法从「俱乐部和体校的合作班」改成不带国别的：这条是**唯一**一条
      // 不卡 cn 的学历来源（另外三条都是国内口径），一个从十二岁就在欧洲
      // 青训营的孩子，得留着这条路才够得着「学霸」那条结局。
      desc: "俱乐部和学校办了个班，能边踢边把学历读完，代价是训练时间被切走一块。",
      options: [
        { label: "念出来", hint: "球技-1，退役后有出路",
          apply: function () { return { ovr: -1, clean: 5, degree: true,
            text: "队里能自己读懂合同条款的人不多，你成了其中一个。它的用处，很多年后才显出来。" }; } },
        { label: "一心踢球", hint: "球技+2",
          apply: function () { return { ovr: 2, text: "你把时间全给了球。这个年纪，这是最容易做、也最难做的决定。" }; } }
      ]
    },

    /* ==================== 留洋线 ==================== */
    {
      id: "language", title: "听不懂的战术会", icon: "🗣️", weight: 55,
      when: function (s) { return !s.inChina && s.seasonsAbroad <= 3; },
      desc: "战术会开了二十分钟，你只听懂三句。翻译不在，队友都等着你开口。",
      options: [
        { label: "下功夫学", hint: "球技+3，位置上升",
          apply: function () { return { ovr: 3, roleDelta: 1, text: "半年后你能在更衣室讲笑了。人混熟了，球也顺了。" }; } },
        { label: "用翻译", hint: "位置下滑",
          apply: function () { return { roleDelta: -1, text: "翻译不可能跟你一起上场。那几次跑位出错，都是因为没听见队友喊你。" }; } }
      ]
    },
    {
      id: "homesick", title: "除夕夜", icon: "🥟", weight: 40,
      when: function (s) { return !s.inChina; },
      desc: "除夕队里照样训练。你回出租屋煮了袋速冻饺子，视频那头闹哄哄的。",
      options: [
        { label: "咬牙熬过", hint: "球技+2",
          apply: function () { return { ovr: 2, text: "第二天你照常出现在训练场，比谁都早。有些东西就是熬出来的。" }; } },
        { label: "让中介安排回国", hint: "回中超，进账增加",
          apply: function () { return { returnHome: true, money: 450,
            text: "你回来了。机场接机的人，比你在欧洲三年见到的还多。" }; } }
      ]
    },

    /* ==================== 中国特色 ==================== */
    {
      id: "cn_zuxiao", title: "那张录取通知", icon: "🎒", weight: 80, cn: true, stage: "youth",
      /* 下面这一批全部卡 s.inAcademy。用户报的原话是「足校学习、青训比赛这种
         应该只在球员还在梯队的时候才发生」—— 一个十七岁已经在中超一线队
         拿工资的人，收到「全国最好的足校发来通知书」「国少集训名单快出了」
         「梯队教练留下你聊家常」，读起来是倒退回去的。
         注意这不会缩窄梯队孩子的池子（他们的 inAcademy 是 true，照旧能碰上），
         缩掉的只是「已经签了职业合同却还在过青训生活」那一半。 */
      when: function (s) { return s.inAcademy; },
      desc: "全国最好的足校寄来了录取通知，一年学费抵得上家里两年收入。父亲说，把车卖了也供。",
      options: [
        { label: "过去", hint: "球技+5，家里背上债",
          apply: function () { return { ovr: 5, money: -25,
            text: "你去了。开学第一天才知道，六个人的宿舍，五家都卖了点东西。" }; } },
        { label: "留在市里这支", hint: "球技+1，稳",
          apply: function () { return { ovr: 1, text: "你留在了市队。教练很上心，只是场地是水泥的，下雨就滑。" }; } }
      ]
    },
    {
      id: "cn_age", title: "改年龄", icon: "🆔", weight: 70, cn: true, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 改年龄是为了在青少年组占便宜
      desc: "有人劝你父亲把出生年份往后改两年，说这样能一路踢进国少。「大家都这么干，不改是你吃亏。」",
      options: [
        { label: "改掉", hint: "青年队位置大涨，名声重创",
          apply: function () { return { roleDelta: 2, ovr: 3, clean: -20, ageFraud: true,
            text: "你顶着「十五岁」的名头，在十七岁组踢了两年，场上没人扛得住你。也没人问过你胡子为什么那么重。" }; } },
        { label: "留着", hint: "关系-，名声+",
          apply: function () { return { clean: 10, guanxi: -8,
            text: "你按真实年龄踢。同组的对手比你矮半个头，却个个快你半步——因为他们也没改。" }; } }
      ]
    },
    {
      id: "cn_bone", title: "抽骨龄", icon: "🦴", weight: 400, cn: true, stage: "youth",
      // 权重给到 400：这是改年龄那一步的账单，改了就该大概率被抽中，
      // 否则前面那个选择等于白送。青年期只有两三次决策，权重给小了它永远轮不上。
      when: function (s) { return s.ageFraud; },
      desc: "全国青少年比赛加了骨龄抽检。名单里有你，第二天上午去医院。",
      options: [
        { label: "去查一查", hint: "一旦被翻出来就全完了", odds: ["被查实", "压线过关"],
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { clean: -25, ban: 1, roleDelta: -2, fame: -15,
                  text: "报告显示骨龄比年龄组大了两岁以上。通报里没写全名，只写「某队 X 某」。" }
              : { text: "机器给出的区间正好卡在边上，判定通过。你在走廊坐了很久才站起来。" };
          } },
        { label: "托人换一份报告", hint: "花钱消灾，名声再降",
          apply: function (s) { return { money: -12, clean: -15, guanxi: 8,
            text: "报告过了。那天晚上你父亲喝了很多酒，一句多余的话也没说。" }; } }
      ]
    },
    {
      id: "cn_hongbao", title: "教练那句话", icon: "🧧", weight: 75, repeat: 2, cn: true, stage: "youth",
      when: function (s) { return s.inAcademy; },   // desc 里写死了「梯队教练」
      desc: "训练结束后梯队教练把你留下，先聊了几句家常，最后说：「你爸最近忙不忙？有空一起吃个饭。」",
      options: [
        { label: "让家里人去坐坐", hint: "首发稳的，名声-，花钱",
          apply: function () { return { roleDelta: 2, money: -8, clean: -12, guanxi: 10,
            text: "下一场你就首发了。你踢得不错，可每次听见人夸你，你都会想起那顿饭。" }; } },
        { label: "装作没听懂", hint: "长年蹲替补席",
          apply: function () { return { roleDelta: -2, clean: 8,
            text: "你装作没听懂。接下来的半年，你的出场时间加一起不到九十分钟。" }; } }
      ]
    },
    {
      id: "cn_guoshao", title: "国少名单", icon: "📝", weight: 55, cn: true, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 国少是 U17，签了成年队的人早过了这一茬
      desc: "国少集训名单快公布了。有人报了个价，说这个数能保证你在里面。",
      options: [
        { label: "掏钱打点", hint: "征召+，名声-",
          apply: function () { return { money: -20, clean: -18, guanxi: 15, caps: 3,
            text: "你穿上了国字号球衣。集训队里有几个脚下明显不如你的，你没敢往下想。" }; } },
        { label: "靠本事等", hint: "看球技，可能落选", odds: ["榜上有你", "榜上无名"],
          apply: function (s, rng) {
            return hit(rng, Math.min(.7, (s.ovr - 50) / 40))
              ? { caps: 3, clean: 5, fame: 8, text: "名单公布，有你。很久以后你才知道，被你顶掉的那个人交过钱。" }
              : { clean: 5, fame: -4, text: "名单公布，没有你。教练组的说法是「技术特点不符合体系需要」。" };
          } }
      ]
    },
    {
      id: "cn_liuyang", title: "两条路", icon: "✈️", weight: 85, cn: true,
      when: function (s) { return s.inChina && s.age >= 18 && s.age <= 27 && s.ovr >= 62; },
      desc: "一支欧洲二级联赛球队愿意给你合同，周薪不到现在的十分之一。同一天，{club}把续约报价翻了一倍。",
      options: [
        { label: "出去试试", hint: "转会海外，进账大减，成长加速",
          apply: function () { return { goAbroad: true, money: -120, ovr: 2,
            text: "你走了。第一年在替补席上学会了一门外语，也学会了一个人过节。" }; } },
        { label: "留下挣钱", hint: "进账大增，球技增长放缓",
          apply: function (s) { return { money: 900, ovr: -1, roleDelta: 1, stagnate: true,
            text: "你签了。数字很好看，好看到此后再没有欧洲球队来问过你。" }; } }
      ]
    },
    {
      id: "cn_jinyuan", title: "那份天价合同", icon: "💰", weight: 60, cn: true,
      when: function (s) { return s.inChina && s.ovr >= 68; },
      desc: "投资方老板亲自出面，桌上放着一份年薪高得离谱的合同，其中一条写着：五年内不得转会海外。",
      options: [
        { label: "续上", hint: "天价进账，锁死留洋",
          apply: function () { return { money: 900, lockAbroad: 5, roleDelta: 1, ovr: -1,
            text: "落笔之后，你成了全亚洲身价最高的中国球员。这句评价，此后没人再提过。" }; } },
        { label: "不续", hint: "位置不保，保留可能",
          apply: function () { return { roleDelta: -1, fame: 8,
            text: "你拒了。老板笑着说「年轻人有想法是好事」，之后半年没跟你说过一句话。" }; } }
      ]
    },
    {
      id: "cn_arrears", title: "三个月没发钱", icon: "💸", weight: 80, repeat: 3, cn: true,
      when: function (s) { return s.inChina; },
      desc: "工资已经三个月没到账。队委会问要不要一起去要，也有人说别闹，闹大了更没人接手。",
      options: [
        { label: "带头去要", hint: "声望+，被俱乐部记恨", odds: ["补上六成", "一个子儿没有"],
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { money: 120, fame: 18, roleDelta: -1, text: "补发了六成。俱乐部从此把你记在「不稳定因素」那一栏。" }
              : { money: -60, fame: 12, roleDelta: -2, text: "一分钱没要到，倒上了新闻。下一期大名单里没有你。" };
          } },
        { label: "忍下来", hint: "一切照旧，钱可能拿不回来",
          apply: function () { return { money: -180, text: "你忍了一年。后来俱乐部换了投资人，那笔账再没人提。" }; } }
      ]
    },
    {
      id: "cn_dissolve", title: "球队快散了", icon: "🏚️", weight: 55, cn: true,
      when: function (s) { return s.inChina && s.clubRep <= 2; },
      desc: "背后的地产商资金链断了，{club}直接宣告退出职业联赛。一夜之间，全队没了东家。",
      options: [
        { label: "先找好下家", hint: "被俱乐部强行卖掉",
          apply: function () { return { leave: true, money: -90, fame: 5,
            text: "公告贴上门墙的那天，你回更衣室清柜子，隔壁的球衣早被人卷走当了纪念。" }; } },
        { label: "跟队友一块讨薪", hint: "讨回一部分欠薪，这一期白搭",
          apply: function () { return { leave: true, money: 150, ovr: -3, fame: 10,
            text: "整个下午你们堵在体育局门前。钱追回来一部分，注册窗口却已经关了。" }; } }
      ]
    },
    {
      id: "cn_neutral", title: "换名字", icon: "🏷️", weight: 40, cn: true,
      when: function (s) { return s.inChina; },
      desc: "新规要求球队名字去掉企业色彩，赞助商当天撤资走人。队徽描了新字，基地门口那块招牌拆到一半就烂在那儿。",
      options: [
        { label: "接受安排", hint: "进账缩水，捧杯机会下降",
          apply: function () { return { money: -60, mult: { league: .6, cup: .6 },
            text: "名字改完之后，球迷区被顶到最高的一帖只有一句话：这还算我们认识的那支队吗。底下没人答得上来。" }; } }
      ]
    },
    {
      id: "cn_fixed", title: "饭桌上的信封", icon: "✉️", weight: 65, repeat: 2, cn: true,
      when: function (s) { return s.inChina && s.roleRank >= 2; },
      desc: "赛前有人请你吃饭。整顿饭没聊比赛，临走只丢下一句「今晚少赢一球，谁的日子都好过」，随后桌面被推过来一个厚信封。",
      options: [
        { label: "接过来", hint: "一大笔钱，名声重创",
          apply: function (s) { return { money: 180, clean: -45, fixed: true,
            text: "那晚在禁区里，你晚了半步。隔天信封里的数目就躺进了账户。整宿你没能合眼。" }; } },
        { label: "退回去", hint: "名声+，得罪人",
          apply: function () { return { clean: 15, guanxi: -12,
            text: "信封原样推了回去，饭没吃完你就起身。接下来半年，哨子好像总盯着你。" }; } },
        { label: "去举报", hint: "名声大增，代价惨重",
          apply: function () { return { clean: 30, guanxi: -30, roleDelta: -2, fame: 20,
            text: "你带着录音去了该去的地方。案子查了三年，你也换了四支球队，没有一家把你写进首发。" }; } }
      ]
    },
    {
      id: "cn_gamble", title: "群里那盘球", icon: "🎲", weight: 50, repeat: 2, cn: true,
      desc: "队友把你拉进一个群，里头押的全是本队的比赛。「就几百块，图个乐。」",
      options: [
        { label: "一起玩", hint: "小赚，名声-", odds: ["先下一城", "两个月没赢"],
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 180, clean: -28, gambled: true, text: "头一把就中了。来钱竟比" + byPos(s, {
                    gk: "挡出一记点球", other: "攻入一球"
                  }) + "太容易得到，才最要人命。" }
              : { money: -350, clean: -28, gambled: true, text: "两个月的工资打了水漂。你脑子里只剩一件事：下一场怎么翻本。" };
          } },
        { label: "退出群聊", hint: "名声+",
          apply: function () { return { clean: 10, text: "你退了群。三年后，那个群里的人出现在了通报上，名字排了很长一串。" }; } }
      ]
    },
    {
      id: "cn_anticorruption", title: "专案组进驻", icon: "🚨", weight: 95, cn: true, repeat: 3,
      when: function (s) { return s.age >= 22; },
      desc: "专案组进了足协大楼。这两天不断有人被请去配合调查，其中最照顾你的那位也在名单里。",
      options: [
        { label: "老实配合", hint: "名声低的人扛不过去", odds: ["被通报了", "挺过来了"],
          apply: function (s, rng) {
            // 清白越低，翻车概率越高：50 分是安全线，30 分以下基本必进通报。
            var risk = s.clean >= 68 ? 0 : (68 - s.clean) / 45;
            if (hit(rng, risk)) {
              return { banned: true, fame: -40,
                text: "通报念到第二段，出现了你的名字。终身禁赛。所有捧杯合影里的那张脸都被打上了马赛克。" };
            }
            if (s.clean < 68) {
              return { clean: -5, guanxi: -25, roleDelta: -1, fame: -10,
                text: "问话问了两整天。什么也没查出来，可国字号的名额却没了，理由从头到尾没人提。" };
            }
            return { clean: 6, guanxi: -15, fame: 12,
              text: "你身上干净得没话讲。风波平息之后，队里清白的人屈指可数，你算一个。" };
          } },
        { label: "赶紧脱身", hint: "关系降到零",
          apply: function () { return { guanxi: -35, clean: 5, fame: -5,
            text: "那晚你把聊天记录删了个干净。往后几年你确实没被牵扯，也确实再没进过任何名单。" }; } }
      ]
    },
    {
      id: "cn_yinyang", title: "一明一暗", icon: "📄", weight: 45, cn: true,
      when: function (s) { return s.inChina && s.ovr >= 65; },
      desc: "桌上摆着两份文件：一份拿去备案，一份才是真拿钱。财务丢下一句「谁不是这么弄的」。",
      options: [
        { label: "签了", hint: "进账大增，名声-",
          apply: function () { return { money: 550, clean: -18, yinyang: true,
            text: "卡上多出不少。那份真正生效的复印件，被你收进了保险柜最底层。" }; } },
        { label: "只签备案那份", hint: "进账少，名声+",
          apply: function () { return { money: -180, clean: 12,
            text: "财务抬头看了你一会儿，只说了句「你是头一个这么干的」。听不出是佩服还是别的意思。" }; } }
      ]
    },
    {
      id: "cn_tax", title: "上门核查", icon: "🧾", weight: 55, cn: true,
      when: function (s) { return s.yinyang || s.money >= 3000; },
      desc: "税务开始逐笔核对体育圈的申报。关于你那两份文件，已经有人把材料送了上去。",
      options: [
        { label: "主动补上", hint: "花钱消灾",
          apply: function (s) { return { money: -Math.max(250, s.money * .4 | 0), clean: 6,
            text: "税和滞纳金一起扣，划走了你大半家底。好歹这一页翻过去了。" }; } },
        { label: "硬扛", hint: "40% 平安无事 / 60% 挨重罚",
          apply: function (s, rng) {
            return hit(rng, .4)
              ? { text: "材料交上去以后石沉大海。提心吊胆一整年，后来也就慢慢放下了。" }
              : { money: -900, ban: 1, fame: -25, clean: -10,
                  text: "通报里写清了你的名字。罚金翻到补缴额的四倍，外加半年停赛。那年做警示教育，用的就是你。" };
          } }
      ]
    },
    {
      id: "cn_titi", title: "达标线", icon: "⏱️", weight: 60, repeat: 3, cn: true,
      when: function (s) { return s.inChina; },
      desc: "开赛前的测试又换了花样：十二分钟跑加折返跑。跑不过就不给注册，会不会踢球没人在意。",
      options: [
        { label: "死练体能", hint: "球技+1，稳过",
          apply: function () { return { ovr: 1, text: "整个冬天你都在刷长跑。测试那天轻松过关，此后一辈子没再跑这么远。" }; } },
        { label: "赌一把能过", hint: "70% 过 / 30% 整期报不上名",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { text: "堪堪卡在线上。你在终点躺了好一阵，队医蹲下来问你还有没有气。" }
              : { roleDelta: -3, ovr: -2, text: "还差四十米。半个赛季你都坐在看台，队里脚下最细的那个也在你旁边。" };
          } }
      ]
    },
    {
      id: "cn_u23", title: "十五分钟", icon: "🔢", weight: 55, cn: true,
      when: function (s) { return s.inChina && s.age <= 23; },
      desc: "新规要求每场必须派年轻球员上场。你进了首发，踢到第十五分钟就被叫下来——名额交差了。",
      options: [
        { label: "听从安排", hint: "出场场次虚高，球技停滞",
          apply: function () { return { roleDelta: 1, ovr: -1,
            text: "这一年你的出场场次排进队内前三，累计时间却只排到第十七。" }; } },
        { label: "要一个真机会", hint: "50% 争取到 / 50% 被弃",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: 1, ovr: 3, text: "你跟教练把话挑明了。他给了你完整一场，你用" + byPos(s, {
                    gk: "一场不失球", def: "一次门线救险", other: "一次喂饼"
                  }) + "把首发位置抢了过来。" }
              : { roleDelta: -2, text: "教练回你：「那这十五分钟就交给别人」。之后连这十五分钟也不归你了。" };
          } }
      ]
    },
    {
      id: "cn_jixun", title: "拉去长期集训", icon: "🏕️", weight: 50, cn: true,
      when: function (s) { return s.inChina && s.age <= 26 && s.ovr >= 60; },
      desc: "为备战大赛，上面拼了一支长期集训队，从各单位抽人，半年不打联赛。",
      options: [
        { label: "去一趟", hint: "征召+，联赛位置不保",
          apply: function () { return { caps: 4, guanxi: 12, roleDelta: -2, ovr: -1,
            text: "半年踢了二十场热身赛，赢了十七场。回联赛一看，你的位置早有人占着。" }; } },
        { label: "称伤不去", hint: "位置守住，关系-",
          apply: function () { return { guanxi: -20, roleDelta: 1,
            text: "队医开了张证明。凭这张纸你保住了首发，也从此和所有名单绝缘。" }; } }
      ]
    },
    {
      id: "cn_leader", title: "主席台有人", icon: "🎩", weight: 45, repeat: 2, cn: true,
      when: function (s) { return s.inChina; },
      desc: "今天主席台上坐满了人。赛前动员，教练只说了一句：这场球「三分之外还有别的账」。",
      options: [
        { label: "豁出去表现", hint: "60% 一夜扬名 / 40% 劲使过了头",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 15, guanxi: 12, roleDelta: 1, text: "全场最漂亮的那脚出自你。散场时有人在通道口叫住你，手一握就握了很久。" }
              : { ovr: -2, banGames: 3, text: "你太急着证明自己，半小时不到就因为一次多余的动作吃了红牌。主席台上没有一双手在鼓掌。" };
          } },
        { label: "照常踢", hint: "一切照旧",
          apply: function () { return { text: "你就按平常的样子踢满了九十分钟。赛后复盘，从头到尾没人提你。" }; } }
      ]
    },
    {
      id: "cn_weibo", title: "挂在热搜上", icon: "📱", weight: 65, repeat: 3, cn: true,
      // 文案写的是国家队输球，所以得先进过国家队，否则 18 岁的青训球员也会被挂上热搜
      when: function (s) { return s.caps >= 1; },
      desc: "国足又输了一场。你那场其实不算差，可热搜第一偏偏是你，配图还是你散步的截图。",
      options: [
        { label: "回一句", hint: "声望+，也可能更糟", odds: ["风向变了", "越说越糟"],
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { fame: 22, text: "你写了三百来字，该认的认了，该讲的讲了。评论区头一回出现了「挺你」。" }
              : { fame: -18, ovr: -1, text: "你的回应被切成九张图，一句一句拿来调侃。你删了那条微博，可删不掉网上的你。" };
          } },
        { label: "关评论区", hint: "声望-，心态保住",
          apply: function () { return { fame: -6, ovr: 1,
            text: "你把软件卸了，第二天照样准点到训练场。有些声音，听不见就等于没有。" }; } }
      ]
    },
    {
      id: "cn_naturalize", title: "新来的两个人", icon: "🛂", weight: 45, cn: true,
      // 归化来的人抢的是主力位置，抢不动这支队的绝对核心
      when: function (s) { return s.inChina && s.roleRank <= 3; },
      desc: "队里来了两名入籍球员，工资是你的六倍，位置又正好和你重叠。发布会上，两人背了一段提前练好的中文。",
      options: [
        { label: "认下现实", hint: "位置下滑，球技+2",
          apply: function () { return { roleDelta: -2, ovr: 2,
            text: "整整一年你坐在替补席上看他们踢。脚下确实强，这点你从没嘴硬过。" }; } },
        { label: "提出转会", hint: "走人",
          apply: function () { return { leave: true, fame: -5,
            text: "你递了转会申请。离队时俱乐部发了篇通稿，谢你「为球队作出的贡献」，全文四十来个字。" }; } }
      ]
    },
    {
      id: "cn_liveshow", title: "镜头前", icon: "📺", weight: 40, cn: true,
      when: function (s) { return s.inChina && s.fame >= 40; },
      desc: "一家机构找上门，说按你现在的热度，播一晚上的坑位费等于三个月工资。",
      options: [
        { label: "开直播", hint: "进账大增，球技-，声望+",
          apply: function (s) { return { money: 450 + s.fame * 4, ovr: -3, fame: 15,
            text: "你在灯下站了三个钟头，嘴里「家人们」喊个不停。当晚的数字很漂亮，第二天的折返跑你掉在最后。" }; } },
        { label: "推掉", hint: "球技+2",
          apply: function () { return { ovr: 2, text: "你说自己还想当球员。那家机构转头签了个刚退役的，如今已经是头部主播。" }; } }
      ]
    },
    {
      id: "cn_zhoubao", title: "老队员做东", icon: "🍻", weight: 45, repeat: 2, cn: true,
      when: function (s) { return s.inChina; },
      desc: "赢球当晚，几个老队员张罗了一桌，名义是「统一思想」。教练组知道，也从不插手。",
      options: [
        { label: "去集训", hint: "队内位置+，球技-",
          apply: function () { return { roleDelta: 1, ovr: -2, clean: -4,
            text: "喝到凌晨三点才散。第二天训练人人脚下留情，气氛好得不能再好。" }; } },
        { label: "不去了", hint: "众人躲着，球技+",
          apply: function (s) { return { ovr: 2, roleDelta: -1,
            text: "你回房睡自己的。此后半年，" + byPos(s, {
              gk: "后卫给你的回传总是又急又飘，没人肯多跑两步帮你找个好角度。",
              other: "边路起球总也找不到你的点。"
            }) }; } }
      ]
    },
    {
      id: "cn_transfer_block", title: "标价吓退买家", icon: "🔒", weight: 45, cn: true,
      when: function (s) { return s.inChina && s.ovr >= 66; },
      desc: "海外来了报价，俱乐部却把价格抬到离谱，明摆着不打算放你走，同时也没打算给你加钱。",
      options: [
        { label: "公开反对", hint: "50% 放行 / 50% 冷冻",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { goAbroad: true, fame: 15, text: "你把这事说了出去。舆论压下来，俱乐部先软了口。" }
              : { roleDelta: -3, fame: 8, text: "俱乐部干脆把你晾着，一年没进过一线队名单。窗口关了，你也荒了半年。" };
          } },
        { label: "认下", hint: "一切照旧",
          apply: function () { return { ovr: -1, text: "报价就这么过期。俱乐部对外称「球员本人没有离队意愿」——这句话你是在新闻里读到的。" }; } }
      ]
    },
    {
      id: "cn_school_pick", title: "岔路口", icon: "🎓", weight: 55, cn: true, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 已经在职业队领工资的人不会再纠结志愿表
      desc: "到了高三。体校教练说再熬两年就能签职业合同，班主任说你分数够上重点。父母为这事吵了一整宿。",
      options: [
        { label: "去踢球", hint: "球技+4，退路没了",
          apply: function () { return { ovr: 4, text: "志愿表上你一个学校都没填。那晚母亲待在厨房里，一直没出来。" }; } },
        { label: "先去考大学", hint: "球技-3，多一条路",
          apply: function () { return { ovr: -3, clean: 8, degree: true,
            text: "你考上了，念体育教育。四年后还是回到球场，只是比同龄人晚了整整四年起步。" }; } }
      ]
    },
    {
      id: "cn_ref", title: "没吹的那声", icon: "📯", weight: 50, cn: true,
      when: function (s) { return s.inChina && s.guanxi >= 45; },
      desc: "关键一战，一个再明显不过的犯规，哨子没响。占便宜的是你这边，客队所有人冲上去围住了裁判。",
      options: [
        { label: "一个字不说", hint: "捧杯机会提升，名声-",
          apply: function () { return { mult: { league: 1.6, cup: 1.6 }, clean: -8,
            text: "你一个字没说，转身跑回半场。赛后集锦里，那一段被剪得干干净净。" }; } },
        { label: "向裁判示意", hint: "声望大增，得罪人",
          apply: function () { return { fame: 25, guanxi: -18, mult: { league: .7 },
            text: "你跑过去跟裁判说那是犯规。这条上了热搜，也让你在某些人心里彻底留了名。" }; } }
      ]
    },
    {
      id: "cn_farewell", title: "退役之后", icon: "🧭", weight: 40, cn: true, stage: "vet",
      desc: "你开始盘算退了以后做什么。有人劝你去考证当教练，也有人说现在做青训正好赶上时候。",
      options: [
        { label: "去考教练证", hint: "名声+，进账-",
          apply: function () { return { money: -60, clean: 5, coachCert: true,
            text: "趁着休赛期你去报了班。同班一半是退了役的球员，另一半是从没碰过球的老板。" }; } },
        { label: "出钱搞青训", hint: "碰运气", odds: ["名额满了", "积蓄见底"],
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { money: 180, academy: true, text: "头一批学员招满了。你站在场边看他们跑，突然想起自己十六岁那年。" }
              : { money: -750, text: "场租和工资把积蓄烧没了，最后只来了十一个孩子。第二年你把场地退了。" };
          } }
      ]
    },
    /* ==================== 补充：队内与场上 ==================== */
    {
      id: "late", title: "四十分钟", icon: "⏰", weight: 55, repeat: 2,
      desc: "冬训第一天你晚了四十分钟。全队在冷风里站着等你，教练始终没开口。",
      options: [
        { label: "公开认错", hint: "声望-，队内关系回暖",
          apply: function () { return { fame: -8, roleDelta: 1,
            text: "队会上你站起来道了歉。老队员在你背上拍了两下，这事就算翻篇。" }; } },
        { label: "编个理由", hint: "50% 糊弄过去 / 50% 被停训",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { text: "你说路上碰了车。没有人去查，也没有人信。" }
              : { roleDelta: -2, clean: -5, text: "监控被调了出来，九点钟你的车还停在酒店门口。停训两周。" };
          } }
      ]
    },
    {
      id: "coach_clash", title: "摔在地上的球衣", icon: "😠", weight: 55, repeat: 2, stage: "prime",
      desc: "中场被换下来时，你把球衣甩在了草皮上，镜头一秒都没漏。",
      options: [
        { label: "私下认个错", hint: "位置守住，声望-",
          apply: function () { return { fame: -10, roleDelta: 1,
            text: "你在教练办公室待了二十分钟。出来后没人再提，你也再没在中场被换下。" }; } },
        { label: "不认账", hint: "球迷认这笔账，教练却不派你",
          apply: function () { return { fame: 16, roleDelta: -2,
            text: "球迷夸你有血性。接下来六轮，你一场不落地坐在替补席上看完了。" }; } }
      ]
    },
    {
      id: "worldie", title: "四十米外", icon: "🎯", weight: 50, repeat: 2,
      // 「禁区外四十米抬头看门将站位」——自家禁区外四十米就是中圈，门将不在那儿。
      when: function (s) { return s.roleRank >= 2 && s.posGroup !== "gk"; },
      desc: "离球门四十米，你抬眼扫了一下门将的站位。",
      options: [
        { label: "抡一脚", hint: "60% 进十佳球 / 40% 一脚踢上看台",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 22, ovr: 2, text: "球钻进死角。这脚球被放进了本赛季每一个集锦的片头。" }
              : { fame: -6, text: "球飞上了看台第七排。解说只留下一句「这个选择有待商榷」。" };
          } },
        { label: "回敲", hint: "一切照旧",
          apply: function () { return { text: "你把球分给了后腰。这是最合理的选择，也是最不会有人记住的选择。" }; } }
      ]
    },
    {
      id: "own_goal", title: "自家球门", icon: "😵", weight: 45,
      // 门将也会送乌龙，但那是脱手不是解围，而且第二个选项里「下半场你把球
      // 送进了对方球门」门将做不到。门将的同类事件是 gk_howler（黄油手）。
      when: function (s) { return s.posGroup !== "gk"; },
      desc: "一次解围，你把球送进了自家大门——偏偏还是德比。",
      options: [
        { label: "顶住", hint: "50% 追回比分 / 50% 状态垮掉",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 10, text: "易边之后你把球打进了对面球门。赛后你只说了句「我欠球队一个」。" }
              : { ovr: -3, fame: -14, text: "此后好几个月你都不敢再往前插。那个球在你脑子里转了一整个赛季。" };
          } }
      ]
    },
    {
      id: "teammate_fight", title: "动了手", icon: "🥊", weight: 45, stage: "prime",
      desc: "训练里一次对脚越吵越凶，最后两个人在更衣室滚成一团。",
      options: [
        { label: "两边各罚", hint: "都被罚，声望-",
          apply: function () { return { money: -40, fame: -8, roleDelta: -1,
            text: "俱乐部各扣一个月工资。赛季结束时你们握了手，可再没同桌吃过饭。" }; } },
        { label: "责任自己扛", hint: "花钱，队内位置+",
          apply: function () { return { money: -80, roleDelta: 1, fame: -4,
            text: "你对外承认是自己先出的手。队友后来在采访里提到你，说这号人值得交。" }; } }
      ]
    },
    {
      id: "father_ill", title: "一通家里的电话", icon: "🏥", weight: 45,
      desc: "赛季过半，家里来了电话：父亲要动手术，得有人在旁边守着。",
      options: [
        { label: "请个假回去", hint: "错过比赛，球技-",
          apply: function () { return { ovr: -3, roleDelta: -1, money: -60, guanxi: 4,
            text: "你在病房守了三周。回去时联赛已过五轮，你的号码正穿在别人身上。" }; } },
        { label: "踢完再走", hint: "位置保住了，良心不安",
          apply: function () { return { roleDelta: 1, fame: 4, ovr: -1,
            text: "你留了下来，那几场也踢得不差。手术那天，你的手机静了整整九十分钟。" }; } }
      ]
    },
    {
      id: "agent_switch", title: "换个人谈", icon: "🤝", weight: 45, stage: "prime",
      desc: "一家大经纪公司找过来，说能把你的身价翻一番，条件是先跟现在的老经纪解约。",
      options: [
        { label: "换掉", hint: "转会机会+，要掏解约金",
          apply: function (s) { return { money: -Math.max(60, s.money * .12 | 0), fame: 10,
            text: "违约金交得心疼。新公司确实有本事，也确实同时签着二十个和你抢饭碗的人。" }; } },
        { label: "就这么用", hint: "交情+",
          apply: function () { return { guanxi: 8, fame: -3,
            text: "老经纪人从你十六岁起就跟着你。本事平常，但从没坑过你一次。" }; } }
      ]
    },
    {
      id: "relapse", title: "又疼了", icon: "🦯", weight: 50, repeat: 2, stage: "prime",
      when: function (s) { return s.age >= 27; },
      desc: "老地方又开始疼。核磁片子上写着旧伤，医生给两条路：保守治，或者开刀。",
      options: [
        { label: "打封闭接着踢", hint: "这一期能踢，球技持续下滑",
          apply: function () { return { ovr: -4, roleDelta: 1,
            text: "你靠打封闭撑完了这一段。每场比赛前四十分钟，你都得先回更衣室。" }; } },
        { label: "动手术", hint: "歇掉这一期，往后能恢复",
          apply: function () { return { ovr: 2, roleDelta: -3,
            text: "手术很顺利，你也因此缺席了半年。回来时身体是自己的，位置是别人的。" }; } }
      ]
    },
    {
      id: "leader", title: "队里的话", icon: "🗣", weight: 40, stage: "vet",
      when: function (s) { return s.roleRank >= 2; },
      desc: "老队长挂了靴。训练结束后，年轻人开始往你身边凑，什么都问。",
      options: [
        { label: "带带他们", hint: "队伍变强，你上场变少",
          apply: function () { return { roleDelta: -1, mult: { league: 1.7, cup: 1.7 }, fame: 8,
            text: "赛后第一个开口的变成了你。数据不好看，可队伍没散。" }; } },
        { label: "先管自己", hint: "保住出场，队里没人理",
          apply: function () { return { roleDelta: 1, fame: -6,
            text: "你把心思全收回自己身上。后来那些年轻人转去问别人了。" }; } }
      ]
    },

    /* ==================== 补充：中国特色 ==================== */
    {
      id: "cn_donxun", title: "海埂", icon: "🏔", weight: 60, cn: true, repeat: 3,
      desc: "又是昆明海埂。一天三练：上午越野，下午对抗，晚上看录像开到十一点。",
      options: [
        { label: "全都上", hint: "65% 球技+3 / 35% 练废",
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { ovr: 3, text: "一个冬天练完，体测全队第一。开季六轮，你像换了副身体。" }
              : { ovr: -4, roleDelta: -1, text: "第三周膝盖开始积水。老队员说这就叫「练废了」，每年都有那么几个。" };
          } },
        { label: "留点力", hint: "球技+1，被说不刻苦",
          apply: function () { return { ovr: 1, guanxi: -8, roleDelta: -1,
            text: "你照自己的节奏练。总结会上，教练组撂下一句「有的人心不在这儿」。" }; } }
      ]
    },
    {
      id: "cn_xianxin", title: "一刀切", icon: "✂️", weight: 70, cn: true, repeat: 2,
      when: function (s) { return s.inChina; },
      desc: "足协下了文，工资帽一刀切。你刚落笔的合同一夜之间要作废重签，降幅过半。",
      options: [
        { label: "补签协议", hint: "进账大减",
          apply: function (s) { return { money: -Math.max(120, s.money * .3 | 0),
            text: "你签了字。同一间会议室，去年吹引援投入的那批人一个都没露面。" }; } },
        { label: "不签，去仲裁", hint: "50% 拿回部分 / 50% 被冷冻",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { money: 100, fame: 12, guanxi: -15,
                  text: "仲裁只支持了你一部分。钱俱乐部照给，可从此把你当过路人。" }
              : { roleDelta: -3, money: -150, fame: 8,
                  text: "官司拖了一年多。这一年你没踢过一场，钱也没见着一分。" };
          } }
      ]
    },
    {
      id: "cn_waiyuan", title: "五个名额", icon: "🛫", weight: 60, cn: true, repeat: 2,
      // 中超的外援名额从来不用在门将上（本土门将是硬规矩），
      // 而且第一个选项是「改踢别的位置，去踢边路」，门将走不了这条路。
      // 外援名额是拿来挤本土主力的，队里的绝对核心不在被挤的那一档
      when: function (s) { return s.inChina && s.posGroup !== "gk" && s.roleRank <= 3; },
      desc: "新赛季外援名额放开到五个，个个都在你的位置上轮班。",
      options: [
        { label: "换去别的位", hint: "有球踢，球技-2",
          apply: function () { return { ovr: -2, roleDelta: 1,
            text: "你被挪去边路。两年后才回到中路，那些原本熟练的动作已经生疏了。" }; } },
        { label: "守住位置", hint: "50% 争到手 / 50% 这一年白扔",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: 1, ovr: 2, fame: 8,
                  text: "热身赛上，你把那个八百万欧的外援挤到了替补席。这种事一年能有一两回。" }
              : { roleDelta: -3, text: "一整年下来你只踢了四百分钟，全是胜负已定之后的垃圾时间。" };
          } }
      ]
    },
    {
      id: "cn_yidi", title: "整队外迁", icon: "🚚", weight: 45, cn: true,
      when: function (s) { return s.inChina; },
      desc: "投资人把整支队伍搬去了两千公里外的省份。球迷在球场外面坐了整夜。",
      options: [
        { label: "跟着去", hint: "保住合同，声望-",
          apply: function () { return { fame: -12, money: 60,
            text: "你跟着走了。新主场首秀，看台只坐了三百人，挂出来的横幅是本地商家的广告。" }; } },
        { label: "留队换环境", hint: "收拾走人",
          apply: function () { return { leave: true, fame: 10,
            text: "你说这座城养了你八年。老球迷把这话记在了心里，尽管球队已经不属于这里。" }; } }
      ]
    },
    {
      id: "cn_qingxun", title: "十二岁那张纸", icon: "📄", weight: 45, cn: true,
      when: function (s) { return s.age <= 24; },
      desc: "老东家翻出一份你十二岁时签的字据，开口要一笔高得离谱的培养费，转会就此卡死。",
      options: [
        { label: "自己掏钱", hint: "花钱但走成",
          apply: function (s) { return { money: -Math.max(80, s.money * .35 | 0),
            text: "这笔钱你自己掏了。落笔那天你才明白，十二岁那年家里签下的到底是什么。" }; } },
        { label: "走法律", hint: "再拖一年，多半白等", odds: ["仲裁打赢了", "拖了一年没结果"],
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { fame: 8, clean: 5, text: "仲裁判定那份协议不作数。你赢了官司，也在场外干坐了整整一年。" }
              : { roleDelta: -2, ovr: -2, text: "这官司打了一年半，转会窗关了三次。到头来你两手空空。" };
          } }
      ]
    },
    {
      id: "cn_yuetan", title: "请你喝茶", icon: "☕", weight: 50, cn: true, repeat: 2,
      when: function (s) { return s.inChina && s.fame >= 30; },
      desc: "赛后你只说了句「这场球大家都看见了」。第二天，纪律委员会叫你过去坐坐。",
      options: [
        { label: "写检讨", hint: "声望-，关系+",
          apply: function () { return { fame: -12, guanxi: 10,
            text: "三千字检讨，当众念完还要录像。此后半年，裁判对你客气得反常。" }; } },
        { label: "拒绝写", hint: "挨重罚，球迷叫好",
          apply: function () { return { banGames: 5, money: -80, fame: 20, guanxi: -20,
            text: "五场停赛加一笔罚款。你那句话被球迷做成了表情包，用了好些年。" }; } }
      ]
    },
    {
      id: "cn_saihui", title: "封闭四个月", icon: "🏨", weight: 45, cn: true,
      when: function (s) { return s.inChina; },
      desc: "整个赛季挤在一座城市打完，全程封闭，四个月不许出酒店。",
      options: [
        { label: "熬着", hint: "球技+2，心态受损",
          apply: function () { return { ovr: 2, fame: -4,
            text: "那四个月你把酒店走廊走了上万遍。也有人在这里把婚离了。" }; } },
        { label: "申请特批回家", hint: "打回来还挨了处分",
          apply: function () { return { guanxi: -12, roleDelta: -1,
            text: "申请没批下来。领队说「大家都一样」，可实际上并不一样。" }; } }
      ]
    },
    {
      id: "cn_zhuanye", title: "以后做什么", icon: "💼", weight: 45, cn: true, stage: "vet",
      desc: "俱乐部请人来讲职业规划。台下二十个人，谁也不知道明年会在哪儿。",
      options: [
        { label: "考个教练证", hint: "掏钱铺路，退役后有去处",
          apply: function () { return { money: -50, clean: 4, coachCert: true,
            text: "你去报了 C 级教练班。同期学员里有三个当年的对手，如今都在等同一个位置。" }; } },
        { label: "暂时不想", hint: "专心踢球，球技+2",
          apply: function () { return { ovr: 2,
            text: "你说自己还能踢几年。讲师笑了一下：每年都有人这么说。" }; } }
      ]
    },

    /* ==================== 补充：留洋线 ==================== */
    {
      id: "visa", title: "差三场", icon: "🛂", weight: 50,
      when: function (s) { return !s.inChina && s.seasonsAbroad <= 2; },
      desc: "转会都谈妥了，卡在劳工证要求的国家队出场数上——你还差三场。",
      options: [
        { label: "等下一个转会窗", hint: "半年没球踢",
          apply: function () { return { ovr: -2, roleDelta: -2,
            text: "你在国外的公寓里关了半年，天天跟着预备队练。窗口再开时，状态已经没了。" }; } },
        { label: "先去别处待一阵", hint: "下放到低一级联赛",
          apply: function (s) { var t = null; return { leave: true, ovr: 1,
            text: "你先去邻国联赛踢了一年半。这条路走的人不少，走通的没几个。" }; } }
      ]
    },
    /* ==================== 补充：把自己练出来 ==================== */
    {
      id: "fitness_coach", title: "自费请人", icon: "⏱️", weight: 60, repeat: 2,
      desc: "队友介绍了个体能教练，一个冬训的报价就是两个月工资。",
      options: [
        { label: "请客", hint: "75% 球技+5 / 25% 练岔了",
          apply: function (s, rng) {
            return hit(rng, .75)
              ? { money: -60, ovr: 5, text: "他把你的跑动拆成一帧一帧地看。三个月后，你觉得自己跑起来轻了。" }
              : { money: -60, ovr: -1, text: "他那一套和队里的合练撞了车，两头你都没跟上，开季两个月都在找状态。" };
          } },
        { label: "跟着队里练", hint: "省钱，一切照旧",
          apply: function () { return { text: "你老老实实跟队练完了冬训。省下的那笔钱还躺在卡里。" }; } }
      ]
    },
    {
      id: "video_room", title: "四十分钟的片子", icon: "🎞️", weight: 58, repeat: 2,
      desc: "分析师把你半年的比赛剪成四十分钟，问你要不要每周留下来看一回。",
      options: [
        { label: "留下看看", hint: "球技+3，饭局都推了",
          apply: function () { return { ovr: 3, guanxi: -6,
            text: "你这才发现自己每次接球前都不回头看一眼。改掉这个毛病花了半年。" }; } },
        { label: "回老家", hint: "一切照旧",
          apply: function () { return { text: "你说踢球全凭感觉。分析师再没问过第二遍。" }; } }
      ]
    },
    {
      id: "weak_foot", title: "弱侧那只脚", icon: "🦶", weight: 55, stage: "youth",
      desc: "教练说你那只脚除了站着没别的用。要改，就得从最基础的动作重新学。",
      options: [
        { label: "从零开始练", hint: "60% 球技+6 / 40% 别扭一整年",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { ovr: 6, text: "半年后的一场训练赛，你用左脚把球推进了远角。那一脚连你自己都愣了。" }
              : { ovr: -1, roleDelta: -1, text: "整整一年你踢得像个刚入门的，教练一度把你按回了替补席。" };
          } },
        { label: "长处使足", hint: "一切照旧",
          apply: function () { return { text: "你把右脚练得更精。对手也很快摸清了该从哪边逼你。" }; } }
      ]
    },
    {
      id: "growth_spurt", title: "一个夏天", icon: "📏", weight: 52, stage: "youth",
      desc: "一个夏天拔高了七公分。裤子短了一截，球也不怎么听使唤了。",
      options: [
        { label: "补练协调", hint: "70% 球技+5 / 30% 拉伤",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 5, text: "身体重新回到自己手里，而且更高、更快。" }
              : { ovr: -2, text: "长得太急，膝盖先撑不住。队医让你歇了两个月。" };
          } },
        { label: "让身体自己适应", hint: "球技+1",
          apply: function () { return { ovr: 1, text: "你等了整年。它倒是自己养好了，可这一年等于白扔。" }; } }
      ]
    },
    {
      id: "street_ball", title: "水泥地", icon: "🏙️", weight: 50, stage: "youth", repeat: 2,
      desc: "周末有人叫你去公园的水泥场打五人制，队里明令不许。",
      options: [
        { label: "去一趟", hint: "70% 球技+3 / 30% 崴了脚",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, fame: 4, text: "小场逼得你一秒内就得拿主意。回队里再踢十一人制，节奏慢得像在放带子。" }
              : { ovr: -2, roleDelta: -1, text: "脚在水泥地上崴了。队里追问怎么伤的，你张不开嘴。" };
          } },
        { label: "安分待着", hint: "一切照旧",
          apply: function () { return { text: "你在宿舍躺了整天。群里那帮人后来再没喊过你。" }; } }
      ]
    },
    {
      id: "foreign_star", title: "那个欧冠来的", icon: "🌍", weight: 55,
      when: function (s) { return s.inChina && s.clubRep >= 2; },
      desc: "新来的外援拿过欧冠。他每天早到四十分钟，一个人在场上练。",
      options: [
        { label: "跟着他学", hint: "70% 球技+5 / 30% 人家没搭理你",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 5, text: "他中文说得磕巴，索性直接把动作做给你看。一个赛季下来，你偷偷学了不少。" }
              : { ovr: 1, text: "他大概是嫌你拖后腿。练了三回之后，他改了到场的钟点。" };
          } },
        { label: "按时上下班", hint: "一切照旧",
          apply: function () { return { text: "你照点来，照点走。他后来转去了日本，走的时候没人去送。" }; } }
      ]
    },
    {
      id: "summer_camp", title: "自己掏钱出去练", icon: "✈️", weight: 48,
      when: function (s) { return s.inChina && s.age <= 27; },
      desc: "有中介能把你塞进欧洲一支次级别球队跟训两个月，钱自己出。",
      options: [
        { label: "去试试", hint: "75% 球技+7 / 25% 水土不服",
          apply: function (s, rng) {
            return hit(rng, .75)
              ? { money: -130, ovr: 7, fame: 6,
                  text: "对抗根本不在一个层次。回国再踢，你觉得自己手上全是时间。" }
              : { money: -130, ovr: -1,
                  text: "话听不懂、饭吃不惯、一场正式比赛也没轮上。两个月换回来的只有几段录像。" };
          } },
        { label: "不去试", hint: "一切照旧",
          apply: function () { return { text: "你算了笔账，把票退了。那个夏天你在老家的球场一圈圈跑。" }; } }
      ]
    },
    {
      id: "analyst", title: "一张热图", icon: "📊", weight: 48, stage: "prime",
      // 「在对方禁区里的触球」只有前场和中场说得通：门将在自己禁区触球最多，
      // 中卫压根不该常去那儿。结果文案里的「那个赛季进了十二个」同理。
      when: function (s) { return s.posGroup === "att" || s.posGroup === "mid"; },
      desc: "分析师举着一张热图堵住你：今年你在禁区里的触球比去年少了四成。",
      options: [
        { label: "按他说的改", hint: "球技+3，踢得别扭",
          apply: function () { return { ovr: 3, fame: -4,
            text: "你照着图上的位置跑，开头别扭得要命。数据一点点好起来，看台上的人却说你踢得木了。" }; } },
        { label: "靠感觉踢", hint: "50% 球技+2 / 50% 球技-2",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 6, text: "你说球是踢给球迷看的，不是喂表格的。那个赛季你进了十二个。" }
              : { ovr: -2, roleDelta: -1, text: "第二年那张热图更没法看。教练把你挪去了他觉得保险的位置。" };
          } }
      ]
    },
    {
      id: "psych", title: "睡不着", icon: "🧠", weight: 45, stage: "prime",
      when: function (s) { return s.roleRank <= 2; },
      desc: "连续几场失球都绕不开你。赛前一晚，你开始睁着眼数天花板。",
      options: [
        { label: "去聊一聊", hint: "花钱，球技+3",
          apply: function () { return { money: -25, ovr: 3,
            text: "她让你把每个失误都写下来，写满一页就撕。三个月后，你终于能一觉到天亮。" }; } },
        { label: "自己担", hint: "50% 挺过来了 / 50% 越陷越深",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 1, text: "某天早上睁开眼，忽然就过去了。到底怎么好的，你自己也讲不明白。" }
              : { ovr: -3, roleDelta: -1, text: "你越想踢好，脚下越乱。那一年的比赛录像，你一次都不敢点开。" };
          } }
      ]
    },
    {
      id: "body_maintain", title: "三十岁往后", icon: "🩺", weight: 55, stage: "vet",
      desc: "队医摆出两条路：要么当机器一样保养着踢，要么干脆当没这回事。",
      options: [
        { label: "按方案养", hint: "少踢一些，球技+3",
          apply: function () { return { money: -40, ovr: 3, roleDelta: -1,
            text: "冰疗、按摩、忌口，一样不落。你少踢了七八场，可四十岁那年人还站在场上。" }; } },
        { label: "当没发生", hint: "60% 硬挺下来 / 40% 伤找上门",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 8, text: "你依旧场场首发。解说称你是这支队伍最后一个老派球员。" }
              : { ovr: -4, text: "跟腱出了毛病。医生说这不算意外，是迟早要还的账。" };
          } }
      ]
    },
    {
      id: "vet_dropback", title: "往后挪一条线", icon: "🔙", weight: 50, stage: "vet",
      // 「跑不动前场了，后撤一条线」只对前场球员成立：后卫身后就是门将，
      // 门将身后什么都没有。老门将和老后卫各有自己那条（gk_old_keeper / def_pace）。
      when: function (s) { return s.posGroup === "att" || s.posGroup === "mid"; },
      desc: "教练说你前场跑不动了，脑子却还清楚。他想让你往后挪一条线。",
      options: [
        { label: "收", hint: "球技+3，位置回升",
          apply: function () { return { ovr: 3, roleDelta: 1,
            text: "你从抢点的那个人，变成了喂球的那个人。数据不好看了，赢球场次多了。" }; } },
        { label: "我还能跑", hint: "50% 又踢两年 / 50% 彻底被甩开",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 1, fame: 6, text: "两个赛季下来，你证明自己还撑得住。看台上有球迷举着「别退」的牌子。" }
              : { ovr: -4, roleDelta: -2, text: "你跟二十四岁的后生抢位置，抢了半年，输得一点脾气没有。" };
          } }
      ]
    },
    {
      id: "gk_penalty", title: "十二码", icon: "🧤", weight: 55,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "杯赛半决赛拖到了点球。门将教练塞给你一张小纸条，写着对面五个人惯常的方向。",
      options: [
        { label: "按纸条扑", hint: "55% 连扑两个 / 45% 全被晃过",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { ovr: 3, fame: 25, mult: { cup: 3 },
                  text: "你连扑两记，第二下扑的方向连纸条上都没写。教练说那一手是你自己的。" }
              : { fame: -10, text: "对面五个人里有四个临时改了主意。那张纸条你后来一直塞在包里，没舍得丢。" };
          } },
        { label: "靠感觉", hint: "45% 神勇扑救 / 55% 原地没动",
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { ovr: 2, fame: 22, mult: { cup: 2.5 }, text: "你只认一个方向，连中三次。整座球场像炸开了一样。" }
              : { fame: -8, ovr: -1, text: "五个球，你一次方向都没猜中。慢镜头里的你像根木桩子。" };
          } }
      ]
    },
    {
      id: "hat_trick", title: "第三个球", icon: "🎩", weight: 50, stage: "prime",
      when: function (s) { return s.posGroup === "att" && s.roleRank >= 2; },
      desc: "上半场你就进了俩，第三个看起来只是早晚的事。",
      options: [
        /* 上半场已经进两个，第三个进不进跟能力和队内地位都有关系：
           核心才会被队友继续找，替补上来的那个人得自己抢。 */
        { label: "继续抢点",
          p: function (s) { return odds(.6, [[s.ovr, 68, .007], [s.roleRank, 3, .05]], .35, .85); },
          hint: function (s, p) { return pctHint(p, "帽子戏法", "越位越到心气散"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 2, fame: 20, text: "第七十八分钟，第三个到手。队友把球捞起来塞进你怀里，让你签个名。" }
              : { fame: -5, text: "下半场你越位六回。解说直言你眼里只剩下那个数了。" };
          } },
        { label: "球让出去", hint: "队内关系+，声望-",
          apply: function () { return { roleDelta: 1, guanxi: 8, fame: -4,
            text: "那个点球你让给了状态正差的队长。更衣室里一片沉默，可从那天起，再没人说你自私。" }; } }
      ]
    },
    {
      id: "derby_late", title: "补时第四分钟", icon: "🔥", weight: 52, stage: "prime",
      // 补时压上到对方禁区弧顶带球过三个人 —— 后卫赶上角球混战还说得通，门将不行。
      when: function (s) { return s.posGroup !== "gk"; },
      desc: "同城德比一比一，补时第四分钟，你在弧顶接球，面前站着三个人。",
      options: [
        // 补时弧顶过三个人，这是纯能力活
        { label: "自己动手",
          p: function (s) { return odds(.55, [[s.ovr, 68, .009]], .3, .84); },
          hint: function (s, p) { return pctHint(p, "压哨绝杀", "一脚打飞成了表情包"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 2, fame: 28, mult: { league: 1.4 },
                  text: "球从三道缝里钻了进去。你冲向角旗的那段画面，成了这座城市的表情包。" }
              : { fame: -14, text: "球直接飞出了场外。第二天，全网都在传你张着嘴的那张截图。" };
          } },
        // 出球是稳的那一支，能力的边际收益小得多
        { label: "交到边路",
          p: function (s) { return odds(.78, [[s.ovr, 68, .004]], .62, .92); },
          hint: function (s, p) { return pctHint(p, "送出助攻", "传球被断打了反击"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { fame: 12, guanxi: 6, mult: { league: 1.3 },
                  text: "边路那记传中砸在后卫脑袋上弹进了门。庆祝时没人头一个抱你，你也不在乎。" }
              : { fame: -8, roleDelta: -1, text: "球被断了。对面一脚长传，打穿了压上去的防线。哨响时你还愣在中圈。" };
          } }
      ]
    },
    {
      id: "cn_bianzhi", title: "一个编制", icon: "🧾", weight: 48, cn: true, stage: "youth",
      desc: "省队递来一个带编制的位置：钱不多，胜在稳当一辈子，代价是从此不能随便转会。",
      options: [
        { label: "要个编制", hint: "钱稳，球技涨得慢",
          apply: function () { return { money: 60, ovr: -2, guanxi: 12, bianzhi: true,
            text: "你爸松了口气，说这下稳了。你在同一块场地练了好几年，没人催你往上走。" }; } },
        { label: "算了", hint: "球技+3，家里不理解",
          apply: function () { return { ovr: 3, guanxi: -6,
            text: "你说自己想去踢真正的比赛。那年春节，亲戚问「编制拿到了吗」，你说没有。" }; } }
      ]
    },
    {
      id: "cn_shiye", title: "欠薪也要往上冲", icon: "🎢", weight: 46, cn: true,
      when: function (s) { return s.clubRep <= 2; },
      desc: "老板说只要冲上去，什么都能谈。全队三个月没见着工资，照样加练。",
      options: [
        { label: "跟着一起拼", hint: "70% 冲上去了 / 30% 一年白忙",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, fame: 12, money: 90, mult: { league: 2.2 },
                  text: "末轮客场绝杀，全队在更衣室里哭成一片。工资后来补了，只补七成。" }
              : { ovr: -1, money: -60, roleDelta: -1,
                  text: "就差两分。老板当晚飞出了国，队里的人第二天才听说。" };
          } },
        { label: "先保自己", hint: "球技+1，被当成刺头",
          apply: function () { return { ovr: 1, guanxi: -10, roleDelta: -1,
            text: "你把材料递到了劳动仲裁。队友说你不讲情面，你回他：讲情面的那位上个月就走了。" }; } }
      ]
    },
    /* ==================== 门将 ==================== */
    {
      id: "gk_sweeper", title: "出还是不出", icon: "🧤", weight: 55,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "新教练要把防线推到中圈，你身后空出三十米。",
      options: [
        { label: "补出击", hint: "65% 球技+4 / 35% 被吊射",
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { ovr: 4, fame: 8, text: "你硬把自己练成了半个后卫。解围次数比某些中卫还多。" }
              : { ovr: -2, fame: -10, text: "有人在自家半场就抬脚了。那球在你头顶飞了足足两秒。" };
          } },
        { label: "守住门线", hint: "稳，位置小降",
          apply: function () { return { roleDelta: -1, ovr: 1,
            text: "你没出。防线因此往后缩了十米，训练课上教练没点你的名，也没夸你一句。" }; } }
      ]
    },
    {
      id: "gk_howler", title: "从手里滑走", icon: "🧴", weight: 50,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "一记软趴趴的远射，从你手中滑进了门。三万人的看台先是一静，接着笑开了。",
      options: [
        { label: "赛后发布会认下来", hint: "声望-，队内关系+",
          apply: function () { return { fame: -12, guanxi: 10, roleDelta: 1,
            text: "发布会你一个人坐了十分钟。队长后来说，这事到这儿为止。" }; } },
        { label: "一句话不说", hint: "50% 下轮补回来 / 50% 心态垮了",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 6, text: "下一场你扑出两记必进球。上一场的事，没人再提。" }
              : { ovr: -3, roleDelta: -2, text: "往后六场你连出球都不敢用脚。替补门将已经开始在场边活动了。" };
          } }
      ]
    },
    {
      id: "gk_distribution", title: "用脚传球", icon: "🦵", weight: 52,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "教练把训练里的开球全改成短传。你这岁数重新练脚下，队里不少人等着看笑话。",
      options: [
        { label: "从零学", hint: "70% 球技+5 / 30% 送礼",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, text: "半年后，你的传球成功率挤进联赛前三。有人开始叫你「第十一个人」。" }
              : { ovr: -2, fame: -8, text: "一脚横传，直接送到对方前锋脚下。这球到现在还在各种集锦里循环。" };
          } },
        { label: "大脚解围", hint: "一切照旧",
          apply: function () { return { text: "你还是照旧一脚开到中线。教练摇了头，但没把你换下。" }; } }
      ]
    },
    {
      id: "gk_number1", title: "谁是首发", icon: "1️⃣", weight: 55,
      when: function (s) { return s.posGroup === "gk" && s.roleRank <= 2; },
      desc: "俱乐部签了个跟你同岁的门将，教练只丢下一句「你们自己踢出来」。",
      options: [
        { label: "抢下来", hint: "55% 抢下首发 / 45% 彻底没戏",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { roleDelta: 2, ovr: 3, text: "热身赛你连着三场零封。名单公布那天，他先伸手跟你握了握。" }
              : { roleDelta: -2, ovr: -1, text: "他每一样都比你强那么一点。整整一年，你只捞到杯赛的出场。" };
          } },
        { label: "申请租借", hint: "去小队打首发",
          apply: function () { return { leave: true, ovr: 2,
            text: "你转去一支保级队，场场首发。零封没几场，但至少你在踢球。" }; } }
      ]
    },
    {
      id: "gk_line", title: "差了半个球", icon: "📏", weight: 45,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "关键战最后一刻，你把球从门线上掏了出来，边裁却举旗示意进球。这联赛没有门线技术。",
      options: [
        { label: "冲上去质问", hint: "挨罚，球迷叫好",
          apply: function () { return { banGames: 2, fame: 16, guanxi: -12,
            text: "你追着边裁跑了三十米。红牌，停赛两场。球迷把你那张吼叫的照片换成了头像。" }; } },
        { label: "认下来", hint: "交情+，心里堵着",
          apply: function () { return { guanxi: 8, ovr: -1,
            text: "你一句话没说。后来慢镜头证明那球确实没进，可没有人向你道歉。" }; } }
      ]
    },
    {
      id: "gk_coach_gone", title: "带了你六年的人走了", icon: "🚶", weight: 48,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "教了你六年的门将教练随主帅一起被撤。新来的那位只会抓体能。",
      options: [
        { label: "自己出钱请他带", hint: "花钱，球技+4",
          apply: function () { return { money: -70, ovr: 4,
            text: "一周两次，在城郊租来的场地上。他不肯收全价，说算他一半。" }; } },
        { label: "跟新教练练", hint: "50% 也还不错 / 50% 手感全没了",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 1, text: "新法子你居然也吃得消。身子确实比过去结实。" }
              : { ovr: -3, text: "一整年没人给你传高球。半年后，你连落点都判断不准了。" };
          } }
      ]
    },
    {
      id: "gk_shootout_pen", title: "第十一轮", icon: "🎯", weight: 40,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "点球踢到第十一轮，轮到了门将。整座球场都在等你迈出那一步。",
      options: [
        { label: "自己来罚", hint: "60% 一罚封神 / 40% 罚丢挨骂",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 26, ovr: 2, text: "你踢了个正中间，对面门将却扑向了角落。这一幕上了当年所有的年度盘点。" }
              : { fame: -18, roleDelta: -1, text: "球被抱住了。你往回走的那三十米，镜头一秒都没挪开。" };
          } },
        { label: "让出去", hint: "一切照旧",
          apply: function () { return { text: "你摆摆手，让门将教练去跟主帅讲。第十一个上的是队里的后腰。" }; } }
      ]
    },
    {
      id: "gk_old_keeper", title: "三十六岁", icon: "⏳", weight: 50, stage: "vet",
      when: function (s) { return s.posGroup === "gk"; },
      desc: "门将比别的位置熬得久，这话你听了十年。今年你头一回觉得球比从前飞得快。",
      options: [
        { label: "再磨两年", hint: "花钱保养，球技+3",
          apply: function () { return { money: -50, ovr: 3,
            text: "反应是练不回来了，可你把站位算得更细。有些球，你压根不用扑。" }; } },
        { label: "带那个年轻的", hint: "位置降，队内关系大涨",
          apply: function () { return { roleDelta: -1, guanxi: 18, fame: 6,
            text: "你把二十年攒下的家底全交给了他。他首发那天，替补席上谁都没你紧张。" }; } }
      ]
    },

    /* ---- 门将（后补的一组）----

       原来门将专属只有九条，条数上跟别的位置持平，但玩家的实感还是「出戏」——
       问题不在门将事件太少，在一百多条通用事件里的那个「你」默认是个踢球的人：
       从中卫挪到边路、在角旗区前面助攻、欧冠两回合一球一助。那一半已经用
       byPos() 拆开了（见文件上面那个函数的注释），这一组补的是另一半 ——
       门将真会碰上、别的位置一辈子碰不上的事。

       挑题的口径是「只有戴手套的人要做这个决定」：压上去顶最后一个角球、
       出击时那零点几秒用不用手、连续不失球的纪录要不要追、VAR 说点球重罚、
       角球被中锋撞倒判进球有效（这条卡 cn，说的是国内联赛的判罚尺度）。
       不写「门将版的加练」这种把通用事件换身皮的东西 —— 那只是把池子灌水。

       权重按通用档给（44-52），一条都不抬。加完是十八条专属，
       实测（node tools/gk-stats.js 1200）：

         位置   专属条数  平均撞上  占全部事件  至少撞上一条
         gk       18       2.39      17.3%       85.0%
         def       9       1.33       9.7%       71.4%
         mid       9       1.48      10.7%       74.9%
         att      10       1.54      11.2%       75.0%

       比别的位置高出六七个百分点是有意的：门将本来就是场上唯一一个规则不同的人，
       而这次要修的正是「门将读到的全是别人的事」。但也就到这儿为止 ——
       再抬权重会变成「一辈子只有门将这一件事」，那跟串位是同一种不真实。 */
    {
      id: "gk_corner_up", title: "补时那个角球", icon: "🙌", weight: 46,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "补时第三分钟，还差一个球，最后一个角球。队友摆球之前回头朝你这边招了招手，" +
        "三万人跟着一起吼。",
      options: [
        /* 门将上去顶角球，现实里成功率极低 —— 一个门将一辈子进一个球就够吹一辈子。
           所以基准只有 14%，能力堆满也就三成；输的那一支要写清代价：
           你不在的那个球门是空的。 */
        { label: "扑上去",
          p: function (s) { return odds(.14, [[s.ovr, 78, .004]], .06, .3); },
          hint: function (s, p) { return pctHint(p, "甩头破门", "对手推射空门"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 2, fame: 40, mult: { league: 1.2, cup: 2 },
                  text: "你把球顶进去了。你这辈子也就进这么一个球，而这个球在之后每年的这一天" +
                        "都被人翻出来再发一遍。" }
              : { ovr: -1, fame: -6,
                  text: "第一点被解围，对面一脚长传打向你身后的空门。你转身狂奔四十米，" +
                        "跑到一半戛然而止。" };
          } },
        { label: "守在自己半场", hint: "一切照旧，也没人怪你",
          apply: function () { return { guanxi: 4,
            text: "你站在中线看完了那个角球。哨响时全队都挤在禁区，只有你一个人留在那头，" +
                  "也只有你什么都不必解释。" }; } }
      ]
    },
    {
      id: "gk_last_man", title: "最后一个", icon: "🟥", weight: 50,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "一记直塞穿透整条防线，你人已经冲出禁区，球比你估的快了半步。" +
        "你只剩零点几秒，得决定用身体哪一块去挡。",
      options: [
        { label: "用手把球按住", hint: "吃红牌停一轮，这分守住了",
          apply: function () { return { banGames: 1, guanxi: 10, fame: 6,
            text: "红牌。换人名额早已用光，队里那个后腰套上你的手套，顶了最后二十分钟。" +
                  "那场 0-0，你站在通道口听完了整场。" }; } },
        { label: "收手，赌他踢飞",
          p: function (s) { return odds(.42, [[s.ovr, 76, .01]], .15, .72); },
          hint: function (s, p) { return pctHint(p, "他射失了", "空门被补进"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 14,
                  text: "他选择了挑射，球擦着横梁出了底线。你躺在地上笑出了声，队友一个接一个过来揉你的头。" }
              : { ovr: -2, fame: -8,
                  text: "他从你缩回去的那只手旁边推进了空门。慢镜头里，所有人都在问同一句：" +
                        "怎么就不犯规呢。" };
          } }
      ]
    },
    {
      id: "gk_clean_run", title: "零封纪录", icon: "🔒", weight: 48,
      when: function (s) { return s.posGroup === "gk" && s.roleRank >= 3; },
      desc: "你已经七百多分钟没失球，队史纪录停在九百零三。下一轮对手是垫底那支，" +
        "教练问你要不要借这场歇口气。",
      options: [
        { label: "冲这个纪录",
          p: function (s) { return odds(.5, [[s.ovr, 78, .01]], .2, .8); },
          hint: function (s, p) { return pctHint(p, "纪录破了", "第八百分钟丢了一球"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 2, fame: 22,
                  text: "第九百零四分钟，一记软趴趴的传中落进你怀里，整片看台都站了起来。" +
                        "后来那个数字和你的名字一起刷上了球场内墙。" }
              : { ovr: -1, fame: -6,
                  text: "第八百一十分钟，一次折射。你趴在地上没爬起来。广播念了比分，" +
                        "那个数字他一个字没提。" };
          } },
        { label: "听教练安排", hint: "球技+1，关系+，纪录停在这儿",
          apply: function () { return { ovr: 1, guanxi: 12,
            text: "你坐在替补席上看完了那场，二号门将同样零封。纪录停在七百多分钟，" +
                  "往后谁都不提了，你也不提。" }; } }
      ]
    },
    {
      id: "gk_captain", title: "袖标交给你", icon: "🗣️", weight: 44,
      when: function (s) { return s.posGroup === "gk" && s.roleRank >= 3 && s.seasonsAtClub >= 3; },
      desc: "老队长转会离队，教练把袖标摆到你面前。更衣室里有个人低声说了句什么，" +
        "门将隔得太远，喊破嗓子也没人应。",
      options: [
        { label: "戴袖标", hint: "关系+，声望+，锅也归你",
          apply: function () { return { guanxi: 14, fame: 10, roleDelta: 1, ovr: -1,
            text: "你成了队史上第二个戴袖标的门将。那个赛季每一场输球后的发布会，都是你出面，" +
                  "球技一分没长，可更衣室从此归你。" }; } },
        { label: "交给后腰", hint: "球技+2，你只管门里那块",
          apply: function () { return { ovr: 2, guanxi: 6,
            text: "你说站在门线后喊，比站在人前讲管用。那一年你少开了二十场发布会，" +
                  "整整多练了二十堂课。" }; } }
      ]
    },
    {
      id: "gk_var_retake", title: "VAR 介入", icon: "📺", weight: 46,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "你把那记点球扑了出去，全场都在喊你的名字。VAR 看了两分钟：" +
        "你起步早了半个身位，重罚。",
      options: [
        { label: "继续扑同一边",
          p: function (s) { return odds(.34, [[s.ovr, 78, .009]], .12, .6); },
          hint: function (s, p) { return pctHint(p, "又一次扑了出来", "他换了方向"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 30, mult: { cup: 2 },
                  text: "同一个方向，同一个人，你又把它挡了出去。这一回没有 VAR 可看了。" +
                        "解说喊得嗓子都劈了。" }
              : { ovr: -1, fame: -6,
                  text: "他换了边，球从你身后滚了进去。你在草皮上跪了很久，" +
                        "爬起来时手套上全是白线的粉。" };
          } },
        { label: "先跟主裁磨一会儿", hint: "50% 他先急了 / 50% 你先吃黄牌",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 1, fame: 16, guanxi: -8,
                  text: "你拽着主裁说了两分钟，又回去把那块点球点的草皮踩实了一遍。" +
                        "他一脚踢飞了。有人骂你下作，你说这就是我的活。" }
              : { fame: -4, guanxi: -10,
                  text: "黄牌。等你回到线上，他才不紧不慢地把球打进死角。" +
                        "隔天专栏的标题写着「小动作没救得了他」。" };
          } }
      ]
    },
    {
      id: "gk_charge", title: "撞的不是球", icon: "💥", weight: 48, cn: true,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "角球，对面那个高中锋助跑过来，整个人撞进你怀里。你倒在了门线上，" +
        "主裁手指中圈——进球算数。",
      options: [
        { label: "站起来接着踢", hint: "球技+2，关系+，这笔账自己记着",
          apply: function () { return { ovr: 2, guanxi: 8,
            text: "你什么也没讲。那个赛季类似的撞击你挨了九次，判给你们的只有一次。" +
                  "打那以后你判断落点总比别人快半步——你得先算准人会从哪儿冲过来。" }; } },
        { label: "追着主裁要说法", hint: "被停赛，球迷却记住你",
          apply: function () { return { banGames: 2, fame: 16, guanxi: -14,
            text: "黄牌，你没停。接着红牌。赛后你把倒地那张照片发了出去，一个字没写，" +
                  "转发破了十万。" }; } }
      ]
    },
    {
      id: "gk_nt_number1", title: "三号门将", icon: "🇨🇳", weight: 52,
      when: function (s) { return s.posGroup === "gk" && s.caps >= 5; },
      desc: "国家队三个门将里，你既不是最小的那个，也不是最贵的那个。" +
        "世预赛前一周，主帅把你们三个叫到一块，说这个位置我只放心一个。",
      options: [
        { label: "找他谈",
          p: function (s) { return odds(.45, [[s.guanxi, 55, .006], [s.ovr, 76, .01]], .15, .8); },
          hint: function (s, p) { return pctHint(p, "三场都派了你", "三场都坐板凳"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { caps: 6, fame: 18, ovr: 1,
                  text: "三场你都首发。第三场那记扑救被放进片头，用了整整一个周期。" }
              : { fame: -6, guanxi: -8,
                  text: "名单上你排第二。三场你在替补席坐满九十分钟，赛后跟着全队一起去谢场，" +
                        "手套一次也没轮到。" };
          } },
        { label: "话咽回去", hint: "球技+3，声望-，慢慢等",
          apply: function () { return { ovr: 3, caps: 1, fame: -4,
            text: "你每天比另外两人早到一小时。轮换那场你得了机会，然后就再没被换下来——" +
                  "可等真到那天，两年已经过去了。" }; } }
      ]
    },
    {
      id: "gk_fingers", title: "两根手指", icon: "🩹", weight: 46,
      when: function (s) { return s.posGroup === "gk"; },
      desc: "训练里一个球砸在指尖，你听见一声响。片子出来，两根手指的韧带坏了，" +
        "医生摆出两个选择。",
      options: [
        { label: "动手术，休三个月", hint: "花钱，球技小降，手是好的",
          apply: function () { return { money: -60, ovr: -1, roleDelta: -1,
            text: "三个月你只能用左手吃饭。回来第一堂课的第一个动作，你徒手接了个高球，" +
                  "稳稳接住。" }; } },
        { label: "胶布一缠接着踢", hint: "50% 硬撑完赛季 / 50% 两根手指废了",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 10, guanxi: 8,
                  text: "整个赛季那两根手指都绑在一块。队医每场赛前重新缠一次，" +
                        "缠到后来，他都不用问是哪两根。" }
              : { ovr: -4,
                  text: "后来那两根手指再没完全伸直。一到阴天下雨，你自己心里有数，" +
                        "旁人看不出来。" };
          } }
      ]
    },

    /* ==================== 后卫 ==================== */
    {
      id: "def_offside", title: "压着那条线", icon: "🚩", weight: 55,
      when: function (s) { return s.posGroup === "def"; },
      desc: "教练要打高位防线，整条线的默契只能一遍遍磨，错一次就是单刀。",
      options: [
        { label: "带头加练", hint: "70% 球技+4 / 30% 被打穿",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, roleDelta: 1, text: "一个赛季下来造了四十多次越位。对面前锋赛后说，跟你们踢像在解谜。" }
              : { ovr: -2, fame: -8, text: "有一场你慢了半步，全队被打了三次单刀。赛后看录像，暂停键就停在你身上。" };
          } },
        { label: "各管各的", hint: "一切照旧",
          apply: function () { return { text: "你照老办法回追。防线没被打穿，也没人夸这条线好。" }; } }
      ]
    },
    {
      id: "def_aerial", title: "争顶", icon: "🪖", weight: 52,
      when: function (s) { return s.posGroup === "def"; },
      desc: "对手下半场全起高球，专往你这边砸。要加练争顶，得拿脖子和脑袋去换。",
      options: [
        { label: "去加练", hint: "75% 球技+4 / 25% 脑震荡",
          apply: function (s, rng) {
            return hit(rng, .75)
              ? { ovr: 4, text: "定位球防守，大半个禁区都归你管。角球进攻时，你也开始往前压了。" }
              : { ovr: -3, text: "一次争顶后，你在场上站了十秒才想起自己在哪儿。队医不许你再上场。" };
          } },
        { label: "让门将出来拿", hint: "位置小降",
          apply: function () { return { roleDelta: -1,
            text: "门将替你摘了一整年高球。他后来在采访里说，中卫要是能顶，他能少跑一半路。" }; } }
      ]
    },
    {
      id: "def_build", title: "从禁区里带出来", icon: "🧱", weight: 52,
      when: function (s) { return s.posGroup === "def"; },
      desc: "新体系要求中卫自己把球带出禁区。对面前锋就在三米外等着你。",
      options: [
        { label: "按体系走", hint: "65% 球技+5 / 35% 送大礼",
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { ovr: 3, fame: 6, text: "你成了全队第一个出球点。有解说称你踢得像后腰。" }
              : { ovr: -2, fame: -12, roleDelta: -1, text: "在禁区里被断了两次。这两次都直接变成了失球。" };
          } },
        { label: "大脚开出", hint: "稳住了，教练不痛快",
          apply: function () { return { roleDelta: -1,
            text: "你把球统统踢上看台。图个安全，可战术板上的箭头到你这儿就断了。" }; } }
      ]
    },
    {
      id: "def_tactical_foul", title: "拉住他", icon: "🟨", weight: 50,
      when: function (s) { return s.posGroup === "def"; },
      desc: "对面反击起来了，你身前一片空旷。教练在场边比了个「拽住他」的手势。",
      options: [
        { label: "拉住他", hint: "停两轮，教练点头",
          apply: function () { return { banGames: 2, roleDelta: 1, guanxi: 6, fame: -4,
            text: "你伸手一拉，黄牌。累计停赛两场，可那次反击死在了中圈。教练拍了拍你的后脑。" }; } },
        { label: "追回去", hint: "60% 追了回来 / 40% 被进球",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { ovr: 2, fame: 8, text: "你从三十米外追上去，在禁区前沿把球捅走。这个镜头被反复播了一整晚。" }
              : { fame: -6, roleDelta: -1, text: "你差了半步。球进了，赛后所有人都在议论那个手势。" };
          } }
      ]
    },
    {
      id: "def_pace", title: "另一种速度", icon: "🐢", weight: 50, stage: "vet",
      when: function (s) { return s.posGroup === "def"; },
      desc: "上一场对面边锋从你身边抹过去时，你头一回觉得那是一种陌生的速度。",
      options: [
        { label: "改打拖后中卫", hint: "球技+3，靠脑子吃饭",
          apply: function () { return { ovr: 3,
            text: "你把站位往后收了五米，靠预判弥补速度。那个赛季你的抢断反倒创了生涯新高。" }; } },
        { label: "硬顶速度", hint: "45% 顶住了 / 55% 被突成筛子",
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { fame: 8, ovr: 1, text: "靠经验和手上那些小动作，你又撑了两个赛季。裁判没怎么抓到你。" }
              : { ovr: -4, roleDelta: -2, text: "对手开始专挑你这一侧打。有一场，你一个人被过了七回。" };
          } }
      ]
    },
    {
      id: "def_marshal", title: "谁来喊", icon: "📣", weight: 48,
      when: function (s) { return s.posGroup === "def" && s.roleRank >= 3; },
      desc: "整条后防线没人开口。教练问你，愿不愿意当那个从头喊到尾的人。",
      options: [
        { label: "喊出来", hint: "球技+3，得罪人",
          apply: function () { return { ovr: 3, roleDelta: 1, guanxi: -8,
            text: "你从开场喊到终场，嗓子哑了半个赛季。有两个人被你喊出了火气，从此再没跟你同桌吃过饭。" }; } },
        { label: "各管自己那片", hint: "一切照旧",
          apply: function () { return { text: "防线还是各管各的。丢球之后大家互相看看，谁都不吭声。" }; } }
      ]
    },
    {
      id: "def_own_box", title: "球打在手上了", icon: "✋", weight: 45,
      when: function (s) { return s.posGroup === "def"; },
      desc: "角球混战里球砸在你手臂上，主裁没看见，这联赛的 VAR 还时灵时不灵。",
      options: [
        { label: "什么都不提", hint: "50% 混过去 / 50% 回放给点球",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { clean: -6, text: "主裁摆摆手让比赛继续。你往回跑的时候，没敢回头看那块大屏。" }
              : { clean: -6, fame: -10, text: "VAR 把比赛叫停。点球，外加一张黄牌。那晚输球的理由，写成了你的名字。" };
          } },
        { label: "自己举手认", hint: "名声+，球迷骂",
          apply: function () { return { clean: 8, fame: -8, guanxi: -6,
            text: "你举了手。对面球员愣了一下。那场你们还是输了，球迷群里刷的全是你的名字。" }; } }
      ]
    },
    {
      id: "def_fullback_push", title: "两边跑", icon: "↗️", weight: 48,
      when: function (s) { return s.posGroup === "def"; },
      desc: "如今的边后卫得跑满整场。教练说：你尽管往上压，身后那块地他来补。",
      options: [
        { label: "往上压", hint: "70% 球技+4 / 30% 身后被打穿",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 4, fame: 10, text: "一个赛季你送出九次助攻。有人开始拿你和欧洲那些边卫相提并论。" }
              : { ovr: -2, roleDelta: -1, text: "你身后那块地被打了整整一年。最后教练把你挪到了另一边。" };
          } },
        { label: "守住本职", hint: "稳，球技+1",
          apply: function () { return { ovr: 1,
            text: "你老实守着自己那条边线。数据不算好看，丢球也确实少。" }; } }
      ]
    },

    /* ==================== 中场 ==================== */
    {
      id: "mid_engine", title: "墙上的那张图", icon: "📈", weight: 55,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "体能教练把全队的跑动图贴上了墙。你那条线排在中游偏下。",
      options: [
        { label: "跑在最前", hint: "70% 球技+4 / 30% 跑废了",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, roleDelta: 1, text: "你连着十场跑满十二公里。教练说，这队有你在，中场就断不了。" }
              : { ovr: -3, text: "第二十七轮，你在没有对抗的情况下拉伤了大腿。墙上那张图后来被撤了。" };
          } },
        { label: "省点脚力", hint: "球技+1，教练不满",
          apply: function () { return { ovr: 1, roleDelta: -1,
            text: "你把体力留给了拿球的那几步。跑动数据难看，可你那几脚传球很要命。" }; } }
      ]
    },
    {
      id: "mid_deep", title: "改踢后腰", icon: "🔻", weight: 52,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "队里前腰挤成一锅粥，教练问你肯不肯改踢后腰。",
      options: [
        { label: "改过来", hint: "球技+4，进球没了",
          apply: function () { return { ovr: 3, roleDelta: 1, fame: -6,
            text: "你从进球的那个人，变成了让别人进球的那个人。数据难看了，上场时间翻了倍。" }; } },
        { label: "保持原样", hint: "50% 抢到首发 / 50% 坐替补",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 8, text: "两个赛季下来，你证明了那个位置本该属于你。" }
              : { roleDelta: -2, text: "教练用了那个花大价钱买来的前腰。你在替补席上坐了一整年。" };
          } }
      ]
    },
    {
      id: "mid_setpiece", title: "谁来踢定位球", icon: "🎯", weight: 50,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "队里的任意球一直是队长在踢。这赛季他状态下滑，训练课上你罚得比他还准。",
      options: [
        { label: "开口去要", hint: "65% 到手 / 35% 结怨",
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { ovr: 3, fame: 12, text: "头一脚任意球就兜进了死角。此后角球、任意球都归你管。" }
              : { guanxi: -12, roleDelta: -1, text: "队长当着所有人的面甩了一句「先把传球练明白」。这句话你记了好些年。" };
          } },
        { label: "等他自己让出来", hint: "一切照旧",
          apply: function () { return { text: "你等了两年。他退役那天，角旗区那个位置交给了别人。" }; } }
      ]
    },
    {
      id: "mid_tempo", title: "调弦的人", icon: "🎼", weight: 48,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "外教说这边中场的通病是不分快慢：该慢的偏要抢，该快的偏要磨。",
      options: [
        { label: "重新学节奏", hint: "球技+4，头半年难看",
          apply: function () { return { ovr: 4, fame: -5,
            text: "他只让你每场做一件事：抬头。半年后你的传球次数少了，可每一脚都朝前。" }; } },
        { label: "照自己的来", hint: "50% 也踢明白了 / 50% 越踢越糟",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 6, text: "你这套节奏在国内够使。真去国外踢，才发现差着一截。" }
              : { ovr: -2, roleDelta: -1, text: "你在中场丢球太多。外教把你推到了边路。" };
          } }
      ]
    },
    {
      id: "mid_tackle", title: "铲还是站", icon: "🦿", weight: 48,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "抢断你排联赛第二，犯规你排联赛第一。分析师说这俩其实是一回事。",
      options: [
        { label: "改走站位", hint: "球技+3，观赏性没了",
          apply: function () { return { ovr: 3, fame: -6,
            text: "你收起了飞铲，改成提前站住位置。集锦里再也找不到你，球队丢球少了六个。" }; } },
        { label: "接着飞", hint: "60% 熬成硬角色 / 40% 黄牌攒满",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 14, ovr: 1, text: "对面那个前腰赛前会专门研究你。这本身就是一种价值。" }
              : { banGames: 3, ovr: -1, text: "一个赛季十二张黄牌、两张红牌。有三场关键战，名单上都没有你。" };
          } }
      ]
    },
    {
      id: "mid_longball", title: "那脚长传", icon: "🏹", weight: 45,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "你长传是把好手，可教练那套讲究短传推进，长传被算作「躲对抗」。",
      options: [
        { label: "躲起来", hint: "球技+2，符合体系",
          apply: function () { return { ovr: 2, roleDelta: 1,
            text: "你把长传收了起来，一个赛季只用七回，七回都化成了机会。" }; } },
        { label: "到点就传", hint: "50% 得到认可 / 50% 被提前换下",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 12, text: "有一脚六十米的转移直接变成了进球。教练什么也没讲，此后也没再拦你。" }
              : { roleDelta: -2, text: "第三脚长传出界，你被换了下来。第四脚，没机会了。" };
          } }
      ]
    },
    {
      id: "mid_box_to_box", title: "两头都要跑", icon: "↕️", weight: 45,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "教练要你既往前插又得回防。这活儿在{league}，能撑满一个赛季的没几个。",
      options: [
        { label: "接过来", hint: "75% 球技+5 / 25% 半程报销",
          apply: function (s, rng) {
            return hit(rng, .75)
              ? { ovr: 3, fame: 12, text: "那个赛季你进了九个，抢断也进前十。所有人都在打听你怎么练的。" }
              : { ovr: -3, text: "第十九轮你趴在中圈，起不来了。诊断是疲劳性骨裂。" };
          } },
        { label: "只管一头", hint: "球技+2",
          apply: function () { return { ovr: 2,
            text: "你只管防守那一半。教练在那个位置又买了一个人，专门管另一半。" }; } }
      ]
    },
    {
      id: "mid_creative_leash", title: "横传", icon: "🔗", weight: 45,
      when: function (s) { return s.posGroup === "mid"; },
      desc: "录像会上教练按下暂停：「这球，横着出。」可你记得那脚直塞差点把防线撕开。",
      options: [
        { label: "按他说的", hint: "位置+，球技-1",
          apply: function () { return { roleDelta: 1, ovr: -1, guanxi: 6,
            text: "你的传球成功率成了中场第一。也成了场上最没存在感的那个。" }; } },
        { label: "接着塞", hint: "55% 成了全队大脑 / 45% 坐上替补席",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { ovr: 4, fame: 14, text: "一个赛季十一次助攻。教练后来在发布会上说，有些球只有你敢传。" }
              : { roleDelta: -2, fame: -6, text: "丢球太多。坐在替补席上你想通了一件事：这不是技术的事。" };
          } }
      ]
    },

    /* ==================== 前锋 ==================== */
    {
      id: "att_offball", title: "球没来的时候", icon: "👟", weight: 55,
      when: function (s) { return s.posGroup === "att"; },
      desc: "外教说球在脚下你什么都会，球不在脚下你什么都不干。",
      options: [
        { label: "重新练跑位", hint: "球技+5，前半年不进球",
          apply: function () { return { ovr: 3, fame: -6,
            text: "他只让你每场做一件事：球到之前人先到。半个赛季没进球，之后进了十一个。" }; } },
        { label: "等着球来", hint: "50% 照旧没起色 / 50% 被挪了位置",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { fame: 5, text: "你还是那种有球才踢的前锋。在国内够使，出了国就不够看。" }
              : { roleDelta: -2, ovr: -1, text: "教练把你挪到边路，说那边要跑的距离短些。" };
          } }
      ]
    },
    {
      id: "att_drought", title: "第十一场", icon: "🥀", weight: 55,
      when: function (s) { return s.posGroup === "att"; },
      desc: "十场过去了。你每回一拿球，看台上就有人叹气。",
      options: [
        { label: "补练射门", hint: "70% 终于开张 / 30% 练得更死",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, fame: 12, text: "第十一场，你打进一个并不好看的球，然后跪在草皮上很久没起身。" }
              : { ovr: -3, roleDelta: -1, text: "训练里你能进一百个，正式比赛一个都进不去。教练动了首发名单。" };
          } },
        { label: "改干别的", hint: "球技+2，进球更少",
          apply: function () { return { ovr: 2, fame: -6,
            text: "你开始往回撤拿球、替别人做球。助攻多了三次，进球还是零。" }; } }
      ]
    },
    {
      id: "att_dive", title: "空中的半秒", icon: "🎭", weight: 50,
      when: function (s) { return s.posGroup === "att"; },
      desc: "后卫的手确实搭到了你，但不至于把你放倒。空中有半秒，够你做决定。",
      options: [
        { label: "回倒", hint: "60% 判了点球 / 40% 判假摔挨罚",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { clean: -8, fame: 8, mult: { league: 1.2 },
                  text: "点球。球进了。慢镜头一放，对方球迷给你起了个绰号。" }
              : { clean: -8, fame: -14, banGames: 1, text: "主裁掏牌，判你假摔。这张牌让你错过了关键战。" };
          } },
        { label: "站着别动", hint: "名声+，机会没了",
          apply: function () { return { clean: 6, fame: 4,
            text: "你晃了两下没倒，球也丢了。解说只说了句「这球要倒了就是点球」。" }; } }
      ]
    },
    {
      id: "att_penalty_taker", title: "谁来罚", icon: "⚪", weight: 48,
      when: function (s) { return s.posGroup === "att"; },
      desc: "队里的点球一向归队长。这赛季他罚丢两个，更衣室里有人开始嘀咕。",
      options: [
        { label: "去要球", hint: "60% 罚球权归你 / 40% 他跟你翻脸",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 12, ovr: 2, text: "接下来五个点球你全罚进了。射手榜上你头一回挤进前三。" }
              : { guanxi: -10, roleDelta: -1, text: "他当着全队把球从你手里夺了过去。那场之后，你们再没说过话。" };
          } },
        { label: "不去争", hint: "交情+",
          apply: function () { return { guanxi: 10,
            text: "你说谁罚都成，进就行。更衣室里没人跟你红过脸。" }; } }
      ]
    },
    {
      id: "att_number9", title: "那件九号", icon: "9️⃣", weight: 45,
      when: function (s) { return s.posGroup === "att"; },
      desc: "队里的九号退役了。这件衣服在这家俱乐部意味着什么，大家都懂。",
      options: [
        { label: "穿十号", hint: "声望大涨，压力也大", odds: ["挺住了", "垮了"],
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 22, ovr: 2, text: "穿着它你进了二十个。有小孩开始在球衣背后印你的名字。" }
              : { fame: -12, ovr: -2, roleDelta: -1, text: "半个赛季七个球。看台上已经有人喊「把九号还回来」。" };
          } },
        { label: "保住自己的号", hint: "一切照旧",
          apply: function () { return { text: "你说号码不算什么。那件九号在队里空挂了三年，没人敢接。" }; } }
      ]
    },
    {
      id: "att_dropdeep", title: "退回来接", icon: "🔄", weight: 45,
      when: function (s) { return s.posGroup === "att"; },
      desc: "球队进攻推不上去，教练想让你退到中场接球，再自己带球往前冲。",
      options: [
        { label: "回撤", hint: "球技+4，进球少一半",
          apply: function () { return { ovr: 4, fame: -8,
            text: "你成了全队的出球点，也成了一个不进球的中锋。教练满意，记者不满意。" }; } },
        { label: "守在禁区", hint: "50% 熬到机会 / 50% 整场摸不到球",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { fame: 10, ovr: 1, text: "一场你只碰了九次球，进了两个。有人把这叫效率。" }
              : { ovr: -1, roleDelta: -1, text: "整场你触球十一次，其中六次是中圈开球。" };
          } }
      ]
    },
    {
      id: "att_header_target", title: "背身", icon: "🗼", weight: 45,
      when: function (s) { return s.posGroup === "att"; },
      desc: "教练想把你磨成支点：背身拿球、头顶做球，把你自己的机会让出去。",
      options: [
        { label: "接下这脏活", hint: "球技+4，队友受益",
          apply: function () { return { ovr: 4, guanxi: 10, fame: -5,
            text: "一个赛季你头球做球四十次，进球只有六个。边锋捧走了金靴，赛后头一个谢的就是你。" }; } },
        { label: "我就想进球", hint: "55% 进球更多 / 45% 被弃",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { fame: 14, ovr: 2, text: "你进了十五个。教练也认了：那套支点打法不适合你。" }
              : { roleDelta: -2, text: "你既没做成球，也没进球。教练索性买了个真正的支点。" };
          } }
      ]
    },
    {
      id: "att_big_game", title: "决赛", icon: "🎪", weight: 48,
      when: function (s) { return s.posGroup === "att" && s.roleRank >= 2; },
      desc: "有个说法跟了你几年：小仗你样样都行，大仗就找不着人。这回是决赛。",
      options: [
        { label: "自己扛着", hint: "55% 一举扬名 / 45% 落人口实",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { ovr: 3, fame: 30, mult: { cup: 3, league: 1.5 },
                  text: "你进了两个。赛后有人提起那个说法，你说自己不记得了。" }
              : { fame: -18, ovr: -2, text: "第六十三分钟你被换下。那个说法从此成了定论。" };
          } },
        { label: "踢得简单点", hint: "声望小涨，稳",
          apply: function () { return { fame: 6, guanxi: 6,
            text: "你没冒险，也没出错。球队赢了，庆祝合影里你站在最边上。" }; } }
      ]
    },
    /* ==================== 青训期（12-15 岁）====================

       开局年龄提前到 12 岁之后多出来的一段。stage 是 "kid"，跟 "youth"
       （16-20 岁、已经在职业队里）分开：那一组写的是第一份职业合同、
       外租中乙、海外试训，落到十三岁的孩子头上说不通，好几条还要读球队。
       青训期只有 kid 事件进池子（见 sim.js 的 pickEvent）。

       这一组的分寸：这个年纪的事都不是「职业选择」，是家里、学校、教练、
       身体这四样在替你做决定。所以选项大多没有明显的优劣，只有取舍 ——
       多练就少读书，长个子就得赌，讨好教练就得低头。
       能力的加减都压在 ±4 以内：青训四年总共才长二十分上下，
       一个事件给六分会把整段压平。 */
    {
      /* kid_height 和 kid_hurt 是这一组里仅有的两条不标 cn 的：长个子和生长痛
         在哪儿都一样。原来这条的说法是「教练当着你妈的面说」，对一个十二岁
         就一个人出国的孩子不成立，所以改成不预设家里人在场的说法。 */
      id: "kid_height", title: "身高那一栏", icon: "📏", weight: 60, stage: "kid",
      desc: "选材表上你的身高预测被划了一道。教练话很直：这个位置，你以后难办。",
      options: [
        /* 门将不走「改练别的位置」这条 —— 位置是开局定的，整个模拟里没人改得了
           （见 position_change 那条的注释）。所以给门将的说法是「被挪出去踢了半年
           又回来了」，位置没变，落到手里的是那半年的脚下活。 */
        { label: "改练别的位", hint: "球技+2，认这个现实",
          apply: function (s) { return { ovr: 2,
            text: byPos(s, {
              gk: "你被拉去踢了半年后卫，别扭得厉害，最后还是站回了球门前。" +
                  "那半年磨出来的脚法，后来成了你的看家本事。",
              other: "你从中卫被挪到边路。头半年很不自在，后来才发觉自己跑起来谁都比不上。"
            }) }; } },
        { label: "就不信这个邪", hint: "50% 后来蹿起来了 / 50% 是真不长",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 4, text: "十五岁那年，一个夏天拔高了十一公分。那张选材表再没人提过。" }
              : { ovr: -2, text: "到十六岁还是那么高。有些位置的门，从那时起就关上了。" };
          } }
      ]
    },
    {
      id: "kid_parents", title: "藏起来的训练包", icon: "🏠", weight: 58, stage: "kid",
      cn: true,
      desc: "你妈把训练包藏了起来。她说这条路一万人里出一个，你书又念得不差。",
      options: [
        { label: "听家里的，先顾学业", hint: "球技-3，家里安心",
          apply: function () { return { ovr: -3, clean: 5, money: 6,
            text: "你停了两个月。回去时，同组的孩子已经在练新东西了。" }; } },
        { label: "跟家里争一场", hint: "球技+3，关系-",
          apply: function () { return { ovr: 3, guanxi: -6,
            text: "那天你把门摔了。你爸后来什么也没说，只是每周六照旧送你去训练场。" }; } }
      ]
    },
    {
      id: "kid_fee", title: "一年两万八", icon: "💴", weight: 55, stage: "kid",
      cn: true,
      desc: "青训营涨了价。一年两万八，还不含比赛差旅。家里算了一整晚的账。",
      options: [
        { label: "咬牙交上", hint: "掏钱，才练得下去",
          apply: function () { return { money: -28, ovr: 2,
            text: "你妈递卡的时候手很稳。后来你一次都没敢问家里还剩多少。" }; } },
        { label: "换便宜的地方练", hint: "省了钱，条件差一级",
          apply: function () { return { ovr: -2, guanxi: -4,
            text: "新地方是煤渣场，一个教练带四十个孩子。可再没人提过钱的事。" }; } }
      ]
    },
    {
      id: "kid_bone", title: "拍片子", icon: "🦴", weight: 52, stage: "kid",
      cn: true,
      desc: "赛前统一测骨龄。有个队友前一晚被家长接走，再没回来。",
      options: [
        { label: "老实去查", hint: "名声+，稳",
          apply: function () { return { clean: 8,
            text: "你的片子没问题。那个被接走的孩子，第二年出现在了低一个年龄段的名单里。" }; } },
        { label: "让家里去打点", hint: "关系+，名声-",
          apply: function () { return { guanxi: 10, clean: -12, ageFraud: true,
            text: "户口本上那个年份改小了两岁。这事跟你一辈子，虽然再没人查过。" }; } }
      ]
    },
    {
      id: "kid_tryout", title: "场边那两个本子", icon: "🔍", weight: 56, stage: "kid",
      cn: true,
      desc: "省队来了两个人，在场边站了一下午，本子始终没合上。",
      options: [
        { label: "拼命表现", hint: "50% 被人记住名字 / 50% 使过了劲",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 3, fame: 5, guanxi: 6, text: "散场时他们叫住你，问了名字和出生年月。回家路上你一个字没说。" }
              : { ovr: -1, text: "那天你什么都想表现，结果一样也没做成。本子上没写你。" };
          } },
        { label: "平常怎么踢就怎么踢", hint: "球技+1，稳",
          apply: function () { return { ovr: 1, clean: 3,
            text: "你就照平常踢了一场。他们没找你，也没找别人——那天他们冲的是另一个孩子。" }; } }
      ]
    },
    {
      id: "kid_yellow", title: "节礼", icon: "🍶", weight: 50, stage: "kid",
      cn: true,
      desc: "有家长张罗着给梯队教练送年礼，问你家凑不凑。不凑，名单上就你家空着。",
      options: [
        { label: "凑钱", hint: "关系+，名声-，花钱",
          apply: function () { return { guanxi: 12, clean: -8, money: -12,
            text: "你爸转钱时只说了句「随大流」。下一场你进了首发。" }; } },
        { label: "不凑钱", hint: "名声+，上场时间少",
          apply: function () { return { clean: 8, ovr: -2,
            text: "那半个赛季你大多待在边上。教练没给你难堪，可也没想起你。" }; } }
      ]
    },
    {
      id: "kid_move", title: "全家搬", icon: "🚚", weight: 46, stage: "kid",
      cn: true,
      desc: "你爸调去了外地。要么一家人跟着走，要么你一个人留下来住宿舍。",
      options: [
        { label: "自己留下", hint: "球技+3，早熟",
          apply: function () { return { ovr: 3, guanxi: -5, clean: 4,
            text: "十三岁起就自己洗球袜。想家就多跑两圈，跑着跑着成了习惯。" }; } },
        { label: "跟家里回去", hint: "换个地方从头练",
          apply: function () { return { ovr: -2, money: 10,
            text: "新城市的队里没人认识你，一切都得从头排。好在家人都在，饭是热的。" }; } }
      ]
    },
    {
      id: "kid_match", title: "决赛圈", icon: "🏅", weight: 54, stage: "kid",
      cn: true,
      desc: "你们打进了全国青少年赛的决赛圈。对面那支队，年年都赢。",
      options: [
        { label: "这次自己扛", hint: "50% 一战扬名 / 50% 被研究透",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 4, fame: 8, text: byPos(s, {
                    gk: "你把那个单刀封在脚边，起身时半张脸都是鼻血。" +
                        "那段被拍下来传到网上，底下有人问这孩子哪儿来的。",
                    other: "你连过三人打进的那球被录下来放到网上。底下有人问这孩子哪儿来的。"
                  }) }
              : { ovr: -1, fame: 2, text: byPos(s, {
                    gk: "对面那个中锋高出你一头。三个角球，三球全是他顶进。",
                    other: "对面那个后卫高出你一头。九十分钟里你被顶了九十分钟。"
                  }) };
          } },
        { label: "按战术来", hint: "球技+2，稳",
          apply: function () { return { ovr: 2, guanxi: 5,
            text: "一比二输了，可你踢满了全场。更衣室里教练点了你的名，说的是好话。" }; } }
      ]
    },
    {
      id: "kid_hurt", title: "生长痛", icon: "🩹", weight: 48, stage: "kid",
      desc: "长个子那阵膝盖一直疼。队医说这是生长痛，忍一忍就过去了。",
      options: [
        { label: "忍着跟练", hint: "球技+2，但可能落下病根",
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { ovr: -4, text: "后来查出是胫骨结节骨骺炎。停了整整一个赛季，回来时那批孩子已经跑到前头去了。" }
              : { ovr: 2, text: "疼了大半年，后来自己好了。这算不算运气，你到现在也说不清。" };
          } },
        { label: "停下来养伤", hint: "少练了两个月",
          apply: function () { return { ovr: -1, clean: 3,
            text: "停了两个月，老老实实做康复。回去时什么都没落下，只少了那两个月。" }; } }
      ]
    },
    {
      id: "kid_foreign", title: "西班牙人", icon: "🗣️", weight: 44, stage: "kid",
      cn: true,
      desc: "青训营请来个西班牙教练。他不看你跑多快，只看你接球前回不回头。",
      options: [
        { label: "照他说的改", hint: "球技+3，先变难看",
          apply: function () { return { ovr: 3,
            text: "头三个月你踢得比谁都别扭。第四个月起，你在场上总比别人早看见一步。" }; } },
        { label: "还按老办法", hint: "稳当，不赌",
          apply: function () { return { ovr: 1, guanxi: 4,
            text: "你守住了原来那一套。他走时说，这儿的孩子都很听话。" }; } }
      ]
    },
    {
      id: "kid_poach", title: "另一家来找你", icon: "📨", weight: 42, stage: "kid",
      cn: true,
      desc: "另一家俱乐部的人找上门，说那边条件更好，让你现在就过去。",
      options: [
        { label: "走人", hint: "球技+3，落个「不讲义气」",
          apply: function () { return { ovr: 3, guanxi: -8,
            text: "新地方场地确实好。老教练在电话里只说了句「以后好好踢」，就挂了。" }; } },
        { label: "留下来", hint: "交情+，条件差一级",
          apply: function () { return { guanxi: 10, ovr: -1,
            text: "你留了下来。两年后那家俱乐部解散，来找你的那个人再没露过面。" }; } }
      ]
    },

    /* ==================== 青训期 · 送出国的那条路（12-15 岁）====================

       用户报的一条：「我选了外国青训开始，怎么还有国内事件」。

       原因是上面那一组从头到尾写的都是中国青训的事 —— 骨龄、省队来人、
       一年两万八的训练费、全国比赛决赛圈 —— 但只有「教练家的酒」一条标了
       cn: true。于是一个十二岁就在拉玛西亚的孩子，照样会被通知「省里来人挑苗子」。
       现在把那一组按内容该标的都标上了（只剩长个子和生长痛两条不标：
       那两件事在哪儿都一样），剩下的问题就是**标完之后海外那条路上没事可发生**，
       所以有了这一组。

       写的是一个中国孩子在欧洲青训营真会遇上的事：听不懂、寄宿家庭、
       注册手续（未成年人跨国转会要家人一起搬，FIFA 那条规矩是真的）、
       夏天名单一贴就有人回不来、圣诞节回不了家、国内的人来劝你回去。
       口径跟上面那一组对齐：能力加减压在 ±4 以内，选项之间是取舍不是优劣 ——
       这个年纪的事都不是「职业选择」，是别人在替你做决定。

       全组 when: !s.inChina。青训期的 inChina() 读的是青训营所在的联赛
       （见 sim.js），所以送出国的孩子进这一组、留在国内的碰不到。
       权重跟国内那一组同档（42-60），一年一件事的密度不变，换的只是内容。 */
    {
      id: "kid_abr_language", title: "战术课", icon: "🗣️", weight: 58, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "战术课讲了四十分钟，你一句没听懂。散会时所有人往一个方向跑，你跟着跑，" +
        "跑到一半才发觉，跑错的只有你一个。",
      options: [
        { label: "每晚补两小时语言", hint: "球技+3，花钱",
          apply: function () { return { ovr: 3, money: -18, clean: 4,
            text: "半年后你能听懂教练在骂谁了。第一次听明白骂的是自己那天，你反倒松了口气。" }; } },
        { label: "先看先模仿", hint: "球技+1，慢一点，但省钱",
          apply: function () { return { ovr: 1,
            text: "你把每个人的跑位全记在脑子里。语言要到两年后才通，" +
                  "可你比谁都早学会看别人的脚尖朝哪儿。" }; } }
      ]
    },
    {
      id: "kid_abr_host", title: "住在那家人家里", icon: "🏡", weight: 55, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "俱乐部安排的那户人家很客气，只是他们家的饭你一口也吃不惯，" +
        "再说他们每晚七点就断电。",
      options: [
        { label: "忍着跟他们过", hint: "关系+，球技+1",
          apply: function () { return { guanxi: 10, ovr: 1, clean: 4,
            text: "半年后你能用他们的语言开玩笑了。那位女主人后来每个主场都来，" +
                  "一直坐同一个座。" }; } },
        { label: "申请住校", hint: "球技+2，一个人",
          apply: function () { return { ovr: 2, guanxi: -6,
            text: "宿舍里全是十三四岁、同样离家很远的孩子。谁也不问谁想不想家。" }; } }
      ]
    },
    {
      id: "kid_abr_paperwork", title: "材料差一样", icon: "📄", weight: 52, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "十八岁以下不许跨国转会，除非全家搬过来。俱乐部律师说材料还差一份，" +
        "而同样的事在国内得耗三个月。",
      options: [
        { label: "家里去凑材料", hint: "掏钱，才能踢正式比赛",
          apply: function () { return { money: -35, ovr: 2, guanxi: 6,
            text: "你爸辞了工作过来待了半年。材料批下来那天他就飞回去了，" +
                  "你第一场正式比赛时，他才在看台上坐过那么一次。" }; } },
        { label: "先跟练不注册", hint: "球技-1，等",
          apply: function () { return { ovr: -1, clean: 5,
            text: "整整一年你只能跟队训练，比赛日就在场边帮着捡球。" +
                  "那一年你把每个对手的路数都摸透了，可数据表上你一场都没记。" }; } }
      ]
    },
    {
      id: "kid_abr_release", title: "公告栏", icon: "📋", weight: 56, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "赛季一结束，公告栏上贴出了下赛季的梯队名单。同屋那个法国孩子看完就回房收拾行李，" +
        "一个字没说。",
      options: [
        { label: "去问教练还算不算数", hint: "50% 讨到一句准话 / 50% 被说沉不住气",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, guanxi: 8,
                  text: "他把你叫进办公室，说今年留下了，明年不好说。" +
                        "「所以你现在就得练明年的东西。」" }
              : { guanxi: -8, ovr: -1,
                  text: "他说名单就贴在外面。你出门时听见他跟助教低声说了句什么，" +
                        "说得不重，可你那天夜里睁眼到天亮。" };
          } },
        { label: "自己跑去看个明白", hint: "名声+，心里没底",
          apply: function () { return { clean: 6,
            text: "你的名字排在倒数第三行。那年剩下的每一堂训练，你都跑在最前头。" }; } }
      ]
    },
    {
      id: "kid_abr_christmas", title: "春节没回去", icon: "🧧", weight: 50, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "国内正放假，这边赛程却排得最密。视频一接通，一屋子人全挤到镜头前，" +
        "翻来覆去就一句：饭吃饱没有。",
      options: [
        { label: "请个假回去", hint: "掏钱，训练落下了",
          apply: function () { return { money: -25, ovr: -2, guanxi: 8,
            text: "你在家待了九天。回去时体测掉了一档，教练什么都没说，" +
                  "只是把你那组调到了后面。" }; } },
        { label: "不回去", hint: "球技+2，心里那块空着",
          apply: function () { return { ovr: 2, guanxi: -4,
            text: "那几天基地几乎没人。你一个人加练，把空场的灯开了又关。" +
                  "很多年后你才认，那是你最难挨的一星期。" }; } }
      ]
    },
    {
      id: "kid_abr_ageup", title: "打大两岁那批", icon: "⬆️", weight: 54, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "U15 缺人，教练问你敢不敢跟大两岁那批打一场。对面那些人身高比你高一头。",
      options: [
        { label: "去一趟",
          p: function (s) { return odds(.5, [[s.ovr, 45, .02]], .2, .8); },
          hint: function (s, p) { return pctHint(p, "站住了脚", "挨了九十分钟的撞"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 4, guanxi: 6,
                  text: byPos(s, {
                    gk: "你出击四回，有一回是扎进人堆把球摘了出来。下场时对面中锋拍了拍你的脑袋。",
                    other: "你踢了六十分钟，丢了不少球，也赢了三次对抗。下场时那个中卫拍了拍你的脑袋。"
                  }) + "打那以后你一直跟着大一岁的队伍练。" }
              : { ovr: -2,
                  text: "你被撞得爬不起来，第二次落地时手腕先着地。" +
                        "养了六周伤，回来还分在原来那组。" };
          } },
        { label: "还是跟同龄人练", hint: "球技+1，稳",
          apply: function () { return { ovr: 1, clean: 3,
            text: "在同龄那批里你是最好的几个之一。这件事让你安稳了一整年，" +
                  "也让你整整晚了一年才看清差距在哪。" }; } }
      ]
    },
    {
      id: "kid_abr_callhome", title: "老家的电话", icon: "📞", weight: 48, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "国内一家俱乐部的青训主管几经周折找到你家，说回来就重点培养，" +
        "「在那边你连名都报不上」。",
      options: [
        { label: "留下来", hint: "球技+2，家里担着",
          apply: function () { return { ovr: 2, money: -15, guanxi: -5,
            text: "你说再给我两年。那头静了一会儿，说行，就两年。" }; } },
        { label: "答应回去一趟", hint: "交情+，钱+，这条路转了向",
          apply: function () { return { guanxi: 12, money: 20, ovr: -2,
            text: "你回去待了一个夏天，训练强度只有那边的一半，人人都认识你。" +
                  "飞回欧洲的航班上你反复琢磨，刚过去的夏天算不算白过。" }; } }
      ]
    },
    {
      id: "kid_abr_nickname", title: "学你说话", icon: "😐", weight: 46, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "更衣室里有人开始学你说话的腔调，笑得特别响。带头的是队里最好的前锋。",
      options: [
        { label: "当场怼回去", hint: "50% 被当成自己人 / 50% 众人躲着",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { guanxi: 12, ovr: 1,
                  text: "你用刚学会的几句脏话回敬了一轮，满屋子都笑了，" +
                        "那个前锋头一个过来跟你碰拳。从那天起饭桌上有你的位置。" }
              : { guanxi: -10, ovr: -1,
                  text: "屋里静了几秒。后来没人再学你说话，也没人再跟你搭话。" };
          } },
        { label: "场上还回去", hint: "球技+3，慢一点，但是硬的",
          apply: function (s) { return { ovr: 3, guanxi: 4,
            text: "此后三个月的分组对抗，你每次都要求分到他对面。" +
                  byPos(s, {
                    gk: "第七回把他的射门按在地上时，他没笑。",
                    other: "第七回从他脚下把球捅走时，他没笑。"
                  }) }; } }
      ]
    },
    {
      id: "kid_abr_money", title: "一笔不小的数", icon: "💸", weight: 50, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "学费、住宿、往返机票，一年下来是笔不小的数目。家里从来不提，" +
        "可转账记录上那几个零你看得见。",
      options: [
        { label: "找俱乐部要份青训协议", hint: "50% 免掉大半 / 50% 白问一趟",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { money: 45, guanxi: 6, ovr: 1,
                  text: "他们免了学费和住宿，条件是未来五年的优先签约权。" +
                        "签字那会儿你并不知道那一条日后值多少。" }
              : { guanxi: -4,
                  text: "对方很客气地说，这个年龄段他们那儿有三十几个孩子。" +
                        "你把这话原封不动转给家里，家里说知道了，钱照交。" };
          } },
        { label: "自己省着花", hint: "多了一点钱，其余照旧",
          apply: function () { return { money: 8, clean: 5,
            text: "你把每周的零花钱砍了一半，球鞋一直穿到鞋钉磨平。" +
                  "这事对家里那笔账几乎不痛不痒，可你总得自己做点什么。" }; } }
      ]
    },
    {
      id: "kid_abr_loanback", title: "租去小球会", icon: "🚌", weight: 44, stage: "kid",
      when: function (s) { return !s.inChina; },
      desc: "俱乐部说，同年龄段前头排着五个人，建议你去合作的小球队踢一年真刀真枪的比赛。",
      options: [
        { label: "去，先踢上比赛", hint: "球技+3，离一线队远一点",
          apply: function () { return { ovr: 3, guanxi: -4,
            text: "那一年你踢满三十场，场地是土的，看台一次都没坐满。" +
                  "但那也是你头一回每周都在比赛，而不是每周都在训练。" }; } },
        { label: "留下，跟这五个抢", hint: "球技+1，赌一个位置",
          apply: function () { return { ovr: 1, guanxi: 6,
            text: "你留了下来。整整一年你在替补席上看那五个人踢，" +
                  "训练课你每回都拼到收工。第二年走了三个人。" }; } }
      ]
    },

    /* ==================== 补充：青年期 ==================== */
    {
      id: "youth_dorm", title: "熄灯之后", icon: "🛏️", weight: 55, stage: "youth", repeat: 2,
      when: function (s) { return s.inAcademy; },   // 梯队宿舍和早操
      desc: "同屋几个每晚打游戏到两点。你六点半还得出早操。",
      options: [
        { label: "自己搬去走廊睡", hint: "球技+3，被叫怪人",
          apply: function () { return { ovr: 3, guanxi: -8,
            text: "你抱着被子在走廊尽头睡了三个月。他们管你叫「圣人」，口气不太好。" }; } },
        { label: "一起熬", hint: "50% 混进圈子 / 50% 早操荒了",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { guanxi: 8, fame: 3, text: "这几个人后来成了你这行里最铁的朋友。有两个第二年就回了家。" }
              : { ovr: -2, roleDelta: -1, text: "连着两个月早操排倒数。教练说你眼里没光。" };
          } }
      ]
    },
    {
      id: "youth_exam", title: "普高", icon: "📚", weight: 52, stage: "youth",
      cn: true,                       // 在曼城学院熬着的孩子不参加中考
      when: function (s) { return s.inAcademy; },
      desc: "文化课老师说你还有希望上普高。教练说这个节骨眼请假，等于放弃。",
      options: [
        { label: "回去考试", hint: "球技-2，多一条路",
          apply: function () { return { ovr: -2, degree: true, clean: 4,
            text: "你请了六周假。考上了，也确实丢了整整一个夏天的训练。" }; } },
        { label: "算了不考", hint: "球技+3，没有退路",
          apply: function () { return { ovr: 3,
            text: "那个夏天你在训练场练完了。班主任后来发过一条短信，你没回。" }; } }
      ]
    },
    {
      id: "youth_coach_fav", title: "教练更疼谁", icon: "🫶", weight: 50, stage: "youth",
      when: function (s) { return s.inAcademy; },   // desc 里写死了「梯队教练」
      desc: "梯队教练明显更疼另一个孩子：什么位置都先让他试，输了球从不批他。",
      options: [
        { label: "找教练聊", hint: "50% 被人看见 / 50% 被人记恨",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: 2, ovr: 2, text: "他愣了一下，说没想到你会来提这个。下一场你进了首发。" }
              : { roleDelta: -2, guanxi: -10, text: "他说年轻人得沉住气。此后你连替补名单都进得少了。" };
          } },
        { label: "球场上说话", hint: "球技+3，慢",
          apply: function () { return { ovr: 3,
            text: "整整两年你都把训练赛当正赛踢。教练动名单那天，你的名字排在头一个。" }; } }
      ]
    },
    {
      id: "youth_first_contract", title: "桌上那份合同", icon: "✒️", weight: 58, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 手里已经有一份合同的人不会再签「第一份」
      desc: "俱乐部把合同摆上桌：五年，工资很低，违约金写得很高。",
      options: [
        { label: "签了", hint: "钱少拿，位置稳",
          apply: function () { return { money: 30, roleDelta: 1,
            text: "你爸妈在旁边不停点头。那个违约金到底意味着什么，你后来才明白。" }; } },
        { label: "让家里找个人看", hint: "60% 改妥了 / 40% 俱乐部翻脸",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 60, clean: 4, text: "违约金砍掉一半，年限缩到三年。经理签字时脸色很难看。" }
              : { roleDelta: -2, guanxi: -10, text: "俱乐部说不签就先下二队。你在二队待了一年半。" };
          } }
      ]
    },
    {
      id: "youth_agent", title: "训练场外的人", icon: "🤝", weight: 52, stage: "youth",
      when: function (s) { return s.inChina; },   // 人已经在国外踢了，就没有「送你出国」这回事
      desc: "有人在训练场外等你，说能把你送出国，条件是先签五年独家。",
      options: [
        { label: "签字", hint: "50% 真找着门路 / 50% 被套住",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 8, text: "他确实带你去了两回海外试训。虽然都没成，但你知道了差距在哪儿。" }
              : { money: -40, roleDelta: -1, text: "这五年他只干了一件事：把别人递过来的机会全挡了回去。" };
          } },
        { label: "不签了", hint: "一切照旧",
          apply: function () { return { text: "你说得先问问家里。他留了张名片，之后再没出现。" }; } }
      ]
    },
    {
      id: "youth_loan_lower", title: "租去中乙", icon: "🚌", weight: 50, stage: "youth",
      when: function (s) { return s.inChina; },   // 标题里写死了中乙，只能在国内出
      desc: "俱乐部想把你租去中乙踢一年。那边条件很苦，但能踢满整个赛季。",
      options: [
        { label: "过去", hint: "球技+5，苦",
          apply: function () { return { ovr: 3, money: -10, fame: 4,
            text: "客场要坐十小时大巴，看台是水泥台阶。你踢了二十八场，也摸清了成年比赛的节奏。" }; } },
        { label: "留在梯队里", hint: "50% 熬出了头 / 50% 白熬一场",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, roleDelta: 1, text: "预备队联赛你打满一整年，年底被提到了一线队。" }
              : { ovr: -1, roleDelta: -1, text: "预备队一年打不了十场。二十岁那年，你一场正式比赛还没踢过。" };
          } }
      ]
    },
    {
      id: "youth_trial_abroad", title: "两周试训", icon: "🎫", weight: 48, stage: "youth",
      // 已经在欧洲踢球的人不用「砸锅卖铁去试训」；有队踢的人也不用自费去试
      when: function (s) { return s.inChina && s.inAcademy; },
      desc: "有个机会去欧洲一家中游俱乐部试训两周，机票食宿自理。",
      options: [
        { label: "砸锅卖铁也去", hint: "60% 见了世面 / 40% 白跑一趟",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: -50, ovr: 4, fame: 6,
                  text: "两周下来没拿到合同，可你头一回知道同龄人能跑成什么样。回来后你练得像换了个人。" }
              : { money: -50, ovr: -1, text: "两周里你只参加了三次分组对抗，其余时间都泡在健身房。回程的飞机上你一句话没说。" };
          } },
        { label: "这次不去", hint: "一切照旧",
          apply: function () { return { text: "家里凑不出这笔钱。那趟去的另一个孩子，后来去了荷兰。" }; } }
      ]
    },
    {
      id: "youth_height", title: "预测不达标", icon: "📐", weight: 45, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 「选材表」是青训营的东西
      desc: "选材表上你的名字被划了一道：预测身高不达标。有人提议打生长激素。",
      options: [
        { label: "动手", hint: "50% 长起来了 / 50% 出了岔子",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 4, clean: -10, money: -40,
                  text: "两年后你长到一米八三。那两年打的针，每一针的疼你都记得。" }
              : { ovr: -3, clean: -14, money: -40,
                  text: "个子没怎么长，体检反倒查出别的问题。那盒药后来是你自己扔的。" };
          } },
        { label: "不动手", hint: "球技+2，靠别的吃饭",
          apply: function () { return { ovr: 2, clean: 4,
            text: "你把重心、启动和脑子都练到了头。教练说你是队里最不像小个子的小个子。" }; } }
      ]
    },

    /* ==================== 还在梯队熬着（16 岁往上，没签成年队合同）====================

       「再在梯队练一年」这个选项让这一段可以从 16 岁一直待到 20 岁。
       实测心仪曼城、12 岁进曼城学院的孩子，平均要多熬 2.3 年才等到一线队报价
       （最终 19.6% 等到，29% 中途被刷掉）—— 也就是说这几年是整段生涯里
       最长的一段「什么都没发生」的日子，而它以前借的是通用事件池：
       一个还没有球队的孩子会收到「争议红牌」「有人来抢位置」「球队掉队了」。

       用户的原话：「这期间还有事件吗，要多一点忍耐事件吧」。要的就是这一组。

       写的是等一份合同的那几年真正在消耗人的东西：预备队打的是没人看的比赛、
       同批人一个个签走或者被放走、教练组换了一茬没人认识你、力量房里的两年、
       被下放回低一档、家里在电话里问什么时候能签。所以整组的分寸跟别处不一样 ——
       多数选项**不给能力**，给的是「熬住了」或者「熬不住」，能力的加减压在 ±3 以内。
       这几年本来就不是靠一个决定改命的，是靠没走。

       全组卡 when: s.inAcademy（见 sim.js 的 snap）：已经签了职业队的同龄人
       是另一种人生，这些事一件都轮不到他们。国内海外各有几条单独的口径，
       通用的那几条两边都出，保证两条路上的池子都不至于翻来覆去发同一条。 */
    {
      id: "aca_reserve", title: "周二下午", icon: "🪑", weight: 58, stage: "youth", repeat: 2,
      when: function (s) { return s.inAcademy; },
      desc: "预备队的球都排在周二下午，看台上坐着二十来个人，一半是球探，" +
        "另一半是队友的家属。你踢得不错，却连一段集锦都没有。",
      options: [
        { label: "每场都当决赛踢", hint: "球技+3，没人看见",
          apply: function (s) { return { ovr: 3, clean: 4,
            text: "那个赛季你一场没落，" + byPos(s, {
              gk: "十一场没丢球", def: "整条防线一共只丢九个", other: "打进十四个"
            }) + "。年底俱乐部官网做了个总结，预备队一个字没提。" }; } },
        { label: "力气留给训练课", hint: "球技+1，一线队教练那边看得见",
          apply: function () { return { ovr: 1, guanxi: 8,
            text: "合练那天你拼得最狠。一线队助教在场边多站了十分钟，" +
                  "回过头问了你一句多大。" }; } }
      ]
    },
    {
      id: "aca_signed", title: "同一个屋的签了", icon: "✒️", weight: 56, stage: "youth", repeat: 2,
      when: function (s) { return s.inAcademy; },
      desc: "跟你同一年进来的那个孩子今天签了职业合同，更衣室里一片起哄声。" +
        "你比他早两年入队。",
      options: [
        { label: "去道声恭喜", hint: "交情+，心里的坎自己迈",
          apply: function () { return { guanxi: 10, clean: 5,
            text: "头一个上去抱他的是你。当晚你一个人在健身房待到很晚，" +
                  "谁也没搭理。" }; } },
        { label: "去问教练自己算什么", hint: "50% 听到一句实话 / 50% 被说沉不住气",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, guanxi: 6,
                  text: "他把评估表推给你看：三项你强于他，两项不如他，差的那两项后面写着「可练」。" +
                        "「所以你还留在这儿。」" }
              : { guanxi: -10,
                  text: "他说这事不该你问。此后半年，合练名单上再没有你。" };
          } }
      ]
    },
    {
      id: "aca_newcoach", title: "换了一批人", icon: "🔁", weight: 54, stage: "youth", repeat: 2,
      when: function (s) { return s.inAcademy; },
      desc: "带了你三年的青训教练走了。新来的第一堂课就把所有人打散重新分组，" +
        "他根本不知道你是谁。",
      options: [
        { label: "再证明一次", hint: "球技+2，累",
          apply: function () { return { ovr: 2, guanxi: -4,
            text: "你把三年前干过的事又干了一遍。两个月后，他在训练课上头一回叫出你的名字，" +
                  "把你的姓念错了。" }; } },
        { label: "托老教练说句话", hint: "关系+，球技-1",
          apply: function () { return { guanxi: 12, ovr: -1, clean: -4,
            text: "老教练真的打了那个电话。新教练客气地把你放进了第一组，" +
                  "之后整个赛季没再正眼瞧过你。" }; } }
      ]
    },
    {
      id: "aca_gym", title: "增重计划", icon: "🏋️", weight: 52, stage: "youth",
      when: function (s) { return s.inAcademy; },
      desc: "体测报告下来了：技术过关，对抗不过关。体能教练给你排了两年增重，" +
        "「练到位了，你才踢得上成年队」。",
      options: [
        { label: "按这个练两年",
          p: function (s) { return odds(.62, [[s.ovr, 48, .012]], .3, .85); },
          hint: function (s, p) { return pctHint(p, "身板立起来了", "只长肉不长劲"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, text: "两年后你重了九公斤，短距离反倒更快了。" +
                    "头一回跟成年队合练，你一次没被撞开。" }
              : { ovr: -1, text: "重了七公斤，转身慢了半拍。为了找回那半拍，你花了半年。" };
          } },
        { label: "先把灵活保住", hint: "球技+1，成年队那关往后拖",
          apply: function () { return { ovr: 1,
            text: "你照自己的节奏来。技术教练站你这边，体能教练在报告上又写了一遍「对抗不合格」。" }; } }
      ]
    },
    {
      id: "aca_demote", title: "退回下一档", icon: "⬇️", weight: 50, stage: "youth",
      when: function (s) { return s.inAcademy; },
      desc: "U21 名单贴出来，上面没有你，你被退回低一个年龄段。同组的孩子比你小两岁，" +
        "待你客气得像个外人。",
      options: [
        { label: "在那儿做最好的", hint: "球技+2，位置低",
          apply: function (s) { return { ovr: 2, fame: 4,
            text: byPos(s, {
              gk: "半个赛季你只丢三个球。人人都说这不算数，" +
                  "可把你调回 U21 的那份名单上，写的就是这个三。",
              def: "半个赛季那条防线只丢三个球。人人都说这不算数，" +
                   "可把你调回 U21 的那份名单上，写的就是这个三。",
              other: "半个赛季你打进十九球。人人都说这不算数，" +
                     "可把你调回 U21 的那份名单上，写的就是这十九个。"
            }) }; } },
        { label: "申请跟一线队训练", hint: "50% 被留下来 / 50% 被说不懂事",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 3, guanxi: 6,
                  text: "他们让你去陪练了三周。三周里你几乎没碰到球，" +
                        "可你总算见识了那种速度。" }
              : { guanxi: -8, ovr: -1,
                  text: "答复只有一句「先把该踢的踢好」。这句话在你脑子里贴了两年。" };
          } }
      ]
    },
    {
      id: "aca_bench_firstteam", title: "替补席末位", icon: "📝", weight: 48, stage: "youth",
      when: function (s) { return s.inAcademy; },
      desc: "杯赛轮换，一线队缺人，你被写进了替补名单。整场坐到第九十一分钟，" +
        "热身背心脱了又穿，来回三趟。",
      options: [
        { label: "赛后找主帅要个说法", hint: "50% 他记住了你 / 50% 毫无动静",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { guanxi: 12, ovr: 2,
                  text: "他只说了句「下次」。这两个字你回味了一整个夏天，第二年真的应验了。" }
              : { guanxi: -4,
                  text: "他被记者围着，从你身边走过时点了下头。" +
                        "你拿不准那是不是在看你。" };
          } },
        { label: "一个字不说，回去练", hint: "球技+2",
          apply: function () { return { ovr: 2, clean: 4,
            text: "第二天你比谁都早到基地。这事没有人看见，" +
                  "可那一年你的体测成绩全梯队第一。" }; } }
      ]
    },
    {
      id: "aca_family_call", title: "今年有信儿吗", icon: "📱", weight: 46, stage: "youth",
      when: function (s) { return s.inAcademy; },
      desc: "又过了一年，家里在电话里不直说，只问一句「今年有信儿吗」。" +
        "你说快了。挂断后在楼道里站了很久。",
      options: [
        { label: "再给自己一年时间", hint: "球技+2，家里那头先扛着",
          apply: function () { return { ovr: 2, money: -12,
            text: "你没提自己已经是队里最老的那一档。第二年，每一堂课你都当成最后一堂来上。" }; } },
        { label: "开始找别的出路", hint: "交情+，人心散了些",
          apply: function () { return { guanxi: 10, ovr: -1,
            text: "你托人问了几家低级别球队。回音还没到，那几个星期你训练总走神。" }; } }
      ]
    },
    {
      id: "aca_abr_alone", title: "只剩两个人", icon: "🌃", weight: 52, stage: "youth", repeat: 2,
      when: function (s) { return s.inAcademy && !s.inChina; },
      desc: "赛季间歇，本地的孩子全回家了。整栋青训公寓只剩下你和一个尼日利亚人，" +
        "食堂只留一个窗口。",
      options: [
        { label: "俩人一起加练", hint: "球技+3，关系+",
          apply: function () { return { ovr: 3, guanxi: 6,
            text: "你们自己把训练场的灯打开，一直练到管理员来赶。" +
                  "多年后他去了别的联赛，还是常给你发消息。" }; } },
        { label: "这几天全用来休息", hint: "球技+1，身体缓过来",
          apply: function () { return { ovr: 1, clean: 4,
            text: "你睡了三天，然后独自坐火车去了趟海边。回来那天，你觉得自己还能再撑一年。" }; } }
      ]
    },
    {
      id: "aca_abr_visa", title: "十八岁这道坎", icon: "🛂", weight: 50, stage: "youth",
      when: function (s) { return s.inAcademy && !s.inChina; },
      desc: "满十八岁要重新办工作许可，其中一条看国家队出场数——而你一场都没有。" +
        "俱乐部法务说只能走特殊人才那条道，材料堆得老高。",
      options: [
        { label: "让俱乐部替你申请", hint: "交情+，欠下一份人情",
          apply: function () { return { guanxi: 10, ovr: 1, clean: -4,
            text: "他们真给你办成了，代价是合同又往后延了两年。" +
                  "签字的时候没有律师在场。" }; } },
        { label: "先去邻国那家合作球会", hint: "球技+2，绕了一圈",
          apply: function () { return { ovr: 2, guanxi: -4,
            text: "你转去了邻国的二级联赛，那边不卡这一条。一年后你从那儿回来，" +
                  "身份的事办妥了，你也又长了一岁。" }; } }
      ]
    },
    {
      id: "aca_cn_stuck", title: "梯队里的老人", icon: "🧊", weight: 52, stage: "youth", repeat: 2,
      when: function (s) { return s.inAcademy && s.inChina; },
      cn: true,
      desc: "梯队里比你小三岁的孩子已经被叫去跟一线队合练，你还留在原地。" +
        "队里喊你「老家伙」，那不是夸人。",
      options: [
        { label: "找人打听能不能走", hint: "交情+，也许能办成",
          apply: function () { return { guanxi: 12, ovr: -1, money: -15,
            text: "托的人说会替你留意。半年里来了两回消息，一回是中乙，一回就没了下文。" }; } },
        { label: "埋头再练一年", hint: "球技+3",
          apply: function () { return { ovr: 3, clean: 5,
            text: "你把「老人」这两个字当成了每天起床的理由。那一年你的数据是梯队里最好的，" +
                  "名单里依然没有你的名字。" }; } }
      ]
    },
    {
      id: "aca_cn_school", title: "还赶得上念书", icon: "🎓", weight: 48, stage: "youth",
      when: function (s) { return s.inAcademy && s.inChina; },
      cn: true,
      desc: "同批被刷下来的几个都回了学校，其中一个还考上了体育院校。" +
        "家里把那条消息转给你，末尾加了一句「你自己琢磨」。",
      options: [
        { label: "白天训练，晚上补课", hint: "球技+1，多一条退路",
          apply: function () { return { ovr: 1, degree: true, money: -20,
            text: "你两头都沾着，两头都不够好。可多年以后，你庆幸自己留了那条路。" }; } },
        { label: "只认这一条路", hint: "球技+3，没有别的可想",
          apply: function () { return { ovr: 3, clean: 4,
            text: "你把课本收进箱子，塞到床底。从那以后，训练场上再没人比你到得早。" }; } }
      ]
    },
    {
      id: "cn_youth_fix", title: "踢平就出线", icon: "🤫", weight: 48, cn: true, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 青年赛，用户点名的那两条之一
      desc: "末轮，两队都明白，踢平就能一起出线。赛前领队把双方队长叫到了一块儿。",
      options: [
        { label: "跟着去", hint: "名声重创，一起出线",
          apply: function () { return { clean: -18, roleDelta: 1, fixed: true,
            text: "九十分钟没有一脚射门。看台上有个家长站起来骂了一句，被保安请了出去。" }; } },
        { label: "踢好自己的", hint: "60% 被记住 / 40% 众人躲着",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { clean: 8, ovr: 3, fame: 8,
                  text: "第八十分钟，你当着两边所有人的面拼了一回全力。那场之后，有支职业队的球探把你的名字记了下来。" }
              : { clean: 8, guanxi: -16, roleDelta: -2,
                  text: "球没进，队伍出局。回程的车上，没人跟你坐一排。" };
          } }
      ]
    },
    {
      id: "cn_hukou", title: "注册这事", icon: "🗂️", weight: 45, cn: true, stage: "youth",
      when: function (s) { return s.inAcademy; },   // 青少年注册赛才卡户口
      desc: "外省来的孩子在这边不能打注册赛。有人说可以「操作一下」。",
      options: [
        { label: "办手续", hint: "掏钱，才有球踢",
          apply: function () { return { money: -70, clean: -10, guanxi: 10, ovr: 3,
            text: "手续走了半年，材料上写的出生地不是你出生的地方。好歹你能上场了。" }; } },
        { label: "等政策松动", hint: "50% 终于等到 / 50% 白等两年",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 1, clean: 4, text: "第二年注册办法变了，你赶上了最后一班。" }
              : { ovr: -3, roleDelta: -1, text: "你在场边看了两年球。等到能报名那天，同届的都已经上了一线队。" };
          } }
      ]
    },

    /* ==================== 补充：当打之年 ==================== */
    {
      id: "buyout_clause", title: "那串数字", icon: "📝", weight: 52, stage: "prime",
      desc: "续约稿里有解约金这一条。经纪人说数字写低些，将来好走。",
      options: [
        { label: "往低里写", hint: "薪水少点，以后好走",
          apply: function () { return { money: -60, lockAbroad: 0, ovr: 1,
            text: "俱乐部答应了，条件是工资打折。两年后，真有人照着那个数字把你买走。" }; } },
        { label: "要高薪", hint: "60% 划算 / 40% 被死死卡住",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 200, text: "你拿到了队里第二高的工资，安安稳稳踢了三年。" }
              : { money: 200, roleDelta: -1, lockAbroad: 2,
                  text: "工资是高，可那笔高得离谱的解约金，让所有来问价的球队都扭头走了。" };
          } }
      ]
    },
    {
      id: "media_training", title: "怎么面对镜头", icon: "🎙️", weight: 48, stage: "prime",
      desc: "俱乐部请人教球员应付镜头：少说话、说套话、别接情绪。",
      options: [
        { label: "踏踏实实学", hint: "声望稳，人变闷",
          apply: function () { return { fame: -4, guanxi: 10, clean: 4,
            text: "此后你的采访没有一句能被拿去当标题。俱乐部满意，记者看见你就绕开。" }; } },
        { label: "有话就直说", hint: "55% 圈了一批粉 / 45% 惹上麻烦",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { fame: 20, text: "你那句「我们踢成这样就别拿钱」冲上了热搜第七。球迷说这队总算有个讲人话的。" }
              : { fame: 8, guanxi: -14, money: -30, text: "俱乐部内部通报批评，罚三十万。领队说你不懂事。" };
          } }
      ]
    },
    {
      id: "boot_deal", title: "两家品牌", icon: "👞", weight: 50, stage: "prime",
      desc: "两家品牌来谈：一家钱给得多，鞋却不合脚；一家钱少，可按你的脚做。",
      options: [
        { label: "张口要钱", hint: "钱+，60% 平安 / 40% 伤到脚", odds: ["脚不碍事", "脚废掉了"],
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 180, fame: 8, text: "你穿着不太跟脚的鞋踢了三年，钱倒是进了账。" }
              : { money: 180, ovr: -3, text: "跖骨疲劳性骨折。医生开口第一句是问你穿多大的鞋。" };
          } },
        { label: "要定做", hint: "钱少，球技+2",
          apply: function () { return { money: 40, ovr: 2,
            text: "他们给你做了六双楦型不同的鞋。那两年你一次脚伤都没出。" }; } }
      ]
    },
    {
      id: "play_injured", title: "打一针", icon: "💉", weight: 55, stage: "prime", repeat: 2,
      desc: "关键战前一天，队医说打一针能上，可这个赛季也许就交代了。",
      options: [
        { label: "打针硬上", hint: "60% 当英雄 / 40% 赛季报销",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 20, roleDelta: 1, mult: { league: 1.4 },
                  text: "你踢满了九十分钟，赛后是被架着出更衣室的。那场赢了。" }
              : { ovr: -5, roleDelta: -1, text: "第二十六分钟，你自己倒了下去。半月板，赛季到此为止。" };
          } },
        { label: "不上了", hint: "交情-，身体无恙",
          apply: function () { return { guanxi: -10, roleDelta: -1, ovr: 1,
            text: "你坐在看台上看完了那场。队里输了，群里有人冒出一句「有些人就是惜身」。" }; } }
      ]
    },
    {
      id: "system_change", title: "换了套踢法", icon: "♟️", weight: 52, stage: "prime", repeat: 2,
      desc: "新帅带来一整套陌生的踢法，你原本那些长处在这套东西里一样也用不上。",
      options: [
        /* 二十三岁把自己拆了重装是一回事，三十三岁再拆是另一回事。
           年龄是这条的主项，能力只帮一点忙。 */
        { label: "从自己改起",
          p: function (s) { return odds(.7, [[s.age, 27, -.035], [s.ovr, 70, .004]], .3, .88); },
          hint: function (s, p) { return pctHint(p, "球技+4", "成了四不像"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, roleDelta: 1, text: "你花了半年多把自己拆开重装。回头看，那半年不亏。" }
              : { ovr: -3, roleDelta: -1, text: "新的没学成，老的丢了个干净。你成了那种「以前挺行」的球员。" };
          } },
        { label: "等他走人", hint: "50% 把对方熬走 / 50% 你先被熬走",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: 1, text: "他干了半年就走。下一任的打法跟你严丝合缝。" }
              : { roleDelta: -2, leave: true, text: "他干了三年。你在第二年冬天就被挂上了转会名单。" };
          } }
      ]
    },
    {
      id: "family_move", title: "两千公里外", icon: "📦", weight: 48,
      /* 「孩子刚上小学」意味着这孩子六七岁，而这一条原来只挂 stage: "prime"（21-32），
         于是二十一二岁刚留洋的人就会收到「孩子转学」的选择题 —— 那孩子得是他
         十四五岁生的。改成看年龄：28 岁往上（二十一二岁当爹，现在孩子刚够入学），
         34 岁封顶，让它排在「孩子想踢球」（vet，33+，那时孩子十来岁）前面，
         两条事件连起来读还是同一个孩子在长大。
         stage 一并去掉：卡了年龄下限之后再限阶段，33、34 岁那两年反而漏掉了。 */
      when: function (s) { return s.age >= 28 && s.age <= 34; },
      desc: "你转去了两千公里外。孩子刚上小学，老人不愿意挪窝。",
      options: [
        { label: "全接过来", hint: "花点钱，心里安稳",
          apply: function () { return { money: -150, ovr: 2, guanxi: 6,
            text: "租房、转学、找医院，你忙了一整个夏天。可每天回家，屋里都有人。" }; } },
        { label: "一个人去", hint: "55% 安心踢球 / 45% 扛不住",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { ovr: 3, money: 40, text: "你一个人住队里的公寓，除了训练没别的事。那两年你的数据是生涯最好的一段。" }
              : { ovr: -2, fame: -4, text: "视频里孩子管你叫「叔叔」。那个赛季你一直魂不守舍。" };
          } }
      ]
    },
    {
      /* 巅峰期的重伤。加这一条是因为「天妒英才」那条结局本来够不着：
         29 岁之前退役在这套流程里只有「无人问津」一条路（挂靴选项要 30 岁才给），
         而能力 78+ 的人不会无人问津 —— 实测 6000 局里满足 21 次、命中 0 次，
         21 次全是被「足坛蛀虫」抢走的。现在给它一条真正属于自己的路。
         权重压得很低（22），一段生涯里撞上它是件稀罕事，撞上了也确实该是件大事。 */
      id: "career_injury", title: "第三次手术", icon: "🦴", weight: 22, stage: "prime",
      when: function (s) { return s.age >= 24 && s.ovr >= 70; },
      desc: "第三次手术之后，医生把片子转过来对着你：这个关节走路没问题，但球不能再踢了。",
      options: [
        { label: "再试一次回来",
          // 能力越高底子越好，但这一条谁也保不住 —— 上限压在六成
          p: function (s) { return odds(.42, [[s.ovr, 74, .006], [s.age, 27, -.02]], .18, .6); },
          hint: function (s, p) { return pctHint(p, "撑下来了", "彻底毁了"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: -4, fame: 12, roleDelta: -1,
                  text: "你回来了，慢了半步，但人还站在场上。看台上有人举着「欢迎回家」。" }
              : { retire: true, money: -80,
                  text: "复出第七场，同一个地方又响了一声。这回你自己走下场，没等担架。" };
          } },
        { label: "就到这儿吧", hint: "就此退役，把身体留给自己",
          apply: function () { return { retire: true, money: 40, clean: 4,
            text: "更衣室里你把球鞋塞进包，没跟任何人说这是最后一回。" }; } }
      ]
    },
    {
      id: "teammate_scandal", title: "他被带走了", icon: "🚨", weight: 50, stage: "prime",
      desc: "跟你最要好的队友被带走调查。记者堵在基地门口，见人就问。",
      options: [
        { label: "公开替他说话", hint: "声望+，名声受牵连",
          apply: function () { return { fame: 16, clean: -8, guanxi: -6,
            text: "你说「我认识的他不是那种人」。半年后判决出来，这句话被翻出来嘲了很久。" }; } },
        { label: "一个字不说", hint: "干净了，却被人说冷血",
          apply: function () { return { clean: 4, fame: -6,
            text: "自始至终你没接受采访。他出来之后给你发过一条消息，你只回了两个字：保重。" }; } }
      ]
    },
    {
      id: "loan_out", title: "租出去半年", icon: "📤", weight: 52, stage: "prime",
      desc: "俱乐部不想用你，也不肯放你走，方案是把你租给一支保级队半年。",
      options: [
        { label: "过去", hint: "球技+3，落差大",
          apply: function () { return { ovr: 3, fame: -6, roleDelta: 1,
            text: "那支队的更衣室连空调都没有。你场场首发，半年踢了十九场。" }; } },
        // 耗得起耗不起，看你在队里还剩多少分量，以及能力压不压得住同位置那几个
        { label: "拒绝，留下耗着",
          p: function (s) { return odds(.45, [[s.roleRank, 2, .12], [s.ovr, 70, .008]], .2, .82); },
          hint: function (s, p) { return pctHint(p, "等来机会", "荒了一年"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { roleDelta: 1, ovr: 1, text: "冬窗队里走了两个人，机会自己找上门来。" }
              : { ovr: -3, roleDelta: -2, text: "一整年你只踢了四场，每场都是替补登场十分钟。" };
          } }
      ]
    },
    {
      id: "transfer_rumor", title: "冬窗那些话", icon: "📰", weight: 48, stage: "prime", repeat: 2,
      desc: "整个冬窗都在传你要走。训练里已经有人开始不跟你做配合了。",
      options: [
        { label: "公开说留下", hint: "交情+，往后不好走",
          apply: function () { return { guanxi: 14, fame: 10, lockAbroad: 2, roleDelta: 1,
            text: "你在采访里说「我哪儿也不去」。这句话被印上了围巾，也把你钉在了这里。" }; } },
        /* 转会成不成，看的是有没有人真想要你：能力和名气都算数，
           经纪人再能说，市场认的还是这两样。 */
        { label: "态度不明说",
          p: function (s) { return odds(.45, [[s.ovr, 70, .012], [s.fame, 45, .003]], .18, .85); },
          hint: function (s, p) { return pctHint(p, "办成了", "两头都空"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { leave: true, fame: 8, text: "窗口关闭前四个小时，你在体检室把字签了。" }
              : { roleDelta: -2, guanxi: -12, text: "转会黄了，队里也不再拿你当自己人。那半个赛季格外漫长。" };
          } }
      ]
    },
    {
      id: "win_bonus", title: "纸箱里的钱", icon: "💴", weight: 50, stage: "prime", cn: true,
      // 「保级关键战」得是真有保级压力的队才成立
      when: function (s) { return s.clubRep <= 2; },
      desc: "保级生死战前，老板说赢了每人五十万，给现金。队委会问要不要签个字作数。",
      options: [
        { label: "签字认下", hint: "钱拿到了，也留了把柄",
          apply: function () { return { money: 50, clean: -6,
            text: "钱确实给了，装在纸箱里。那张字条后来出现在了别处。" }; } },
        { label: "不签，照样踢", hint: "60% 照发不误 / 40% 一分不给",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 50, clean: 4, text: "球赢了，钱也照发。你没在任何一张纸上留过名字。" }
              : { clean: 4, guanxi: -8, text: "球赢了，奖金拖到第二年，最后不了了之。有人说你活该。" };
          } }
      ]
    },
    {
      id: "fan_club", title: "用你的名字", icon: "🧣", weight: 45, stage: "prime",
      desc: "一群自发组织的球迷想用你的名字注册，说不图钱，只想有个地方聚一聚。",
      options: [
        { label: "应下来", hint: "声望+，惹麻烦", odds: ["一直是桩好事", "被人拿去当买卖"],
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 18, guanxi: 6, text: "每个客场都有一小撮人举着写你名字的牌子。你自掏腰包给他们订过两回车票。" }
              : { fame: 10, money: -40, clean: -6, text: "有人借着这个名义卖假球衣。你花钱请了律师，才把这事了结。" };
          } },
        { label: "婉言推掉", hint: "一切照旧",
          apply: function () { return { text: "你说等自己踢出点名堂再讲。那群人后来去支持别人了。" }; } }
      ]
    },
    {
      id: "second_team", title: "黄背心", icon: "🪜", weight: 48, stage: "prime",
      /* 只对上不了场的年轻人成立。原来没有这道门，于是巴萨的 86 分主力
         也会在训练课上被分到黄背风那一组 —— 用户报的正是这一条。
         roleRank <= 1 就是「替补 / 饮水机」（见 data.js 的 ROLES）；
         再卡 24 岁以内，二队本来就是给年轻人的，三十岁的人被闲置那叫冷藏。 */
      when: function (s) { return s.roleRank <= 1 && s.age <= 24; },
      desc: "训练课上教练把你分进了黄背心那组——这队里谁都明白那是什么意思。",
      options: [
        { label: "在二队踢出名堂", hint: "65% 打赢了官司 / 35% 从此没了音信",
          apply: function (s, rng) {
            if (!hit(rng, .65)) {
              return { ovr: -3, roleDelta: -1, text: "二队训练场在市郊，一线队的教练组压根没露过面。" };
            }
            // 在二队踢出来靠的是什么，门将、后卫和前场不是一回事 ——
            // 写死「进了十一个」会让门将也去顶着这句话。
            var how = s.posGroup === "gk" ? "十一轮只丢四球"
                    : s.posGroup === "def" ? "整条后防挑不出一点毛病"
                    : "打进十一球";
            return { ovr: 3, roleDelta: 2,
              text: "预备队联赛里你几乎每轮都从首发名单上出现，" + how + "。三个月后你被叫回一队。" };
          } },
        { label: "托人说情", hint: "50% 回到一队 / 50% 更难堪",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: 1, guanxi: -8, text: "上面来了个电话，你被叫回一队。教练用你的时候，脸始终是冷的。" }
              : { roleDelta: -2, guanxi: -14, clean: -6, text: "教练当着全队说了句「有些人路数挺野」。此后没人敢跟你搭话。" };
          } }
      ]
    },

    /* ==================== 补充：老将期 ==================== */
    {
      id: "vet_last_contract", title: "只剩一年", icon: "🖊️", weight: 55, stage: "vet",
      desc: "俱乐部只肯签一年，工资砍掉六成，条件是要你带年轻人。",
      options: [
        { label: "签下", hint: "钱少点，踢得久",
          apply: function () { return { money: 30, guanxi: 12, roleDelta: -1,
            text: "你成了更衣室里最有分量的人，也成了工资单上排在最后的几个。" }; } },
        { label: "去别处争主力", hint: "50% 找着下家 / 50% 无人接手",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { leave: true, ovr: 1, fame: 6, text: "一家低级别球队递来两年合同，还附了件十号球衣。你就在那里一直踢到三十九岁。" }
              : { roleDelta: -2, money: -40, text: "整个冬窗一个电话都没有。直到三月，才有一支队愿意让你去试训。" };
          } }
      ]
    },
    {
      id: "vet_bench_year", title: "四次出场", icon: "🪑", weight: 52, stage: "vet",
      desc: "一整个赛季你只上了四回，每回都在补时。",
      options: [
        { label: "留下带队伍", hint: "关系+，球技继续掉",
          apply: function () { return { guanxi: 16, ovr: -2, fame: 4,
            text: "你成了队里的第二个教练。年轻人有事都来找你，主帅有事从不找你。" }; } },
        { label: "降一级去踢主力", hint: "球技+2，声望-",
          apply: function () { return { leave: true, ovr: 2, fame: -8,
            text: "你降了一级，穿上十号。看台上不少人是专门为你来的。" }; } }
      ]
    },
    {
      id: "vet_coach_offer", title: "教练席", icon: "📋", weight: 48, stage: "vet",
      desc: "俱乐部想让你退了以后进教练组，前提是这个赛季打完就退役。",
      options: [
        { label: "应下", hint: "早早退役，后路有了",
          apply: function () { return { retire: true, money: 60, coachCert: true, guanxi: 16,
            text: "主场最后一次出场，全场起立。第二个星期，你穿着队服站到了教练席后头。" }; } },
        { label: "我还能踢球", hint: "50% 又踢三年 / 50% 位置也丢了",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 1, fame: 8, text: "你又踢了三年。那个位置一直给你空着。" }
              : { roleDelta: -2, guanxi: -10, text: "到了第二年，腿已经跟不上心思，教练组也整个换了批人。你两头都没能接住。" };
          } }
      ]
    },
    /* ==================== 退役以后去哪儿 ====================
       原来这一段只有「考教练证」一条路（coachCert → 少帅），于是所有想留在
       足球圈里的人最后都变成了同一个人。下面这几条给的是另外两条真实存在的路：
       留队当助教（跟着一线队，位置在教练席最边上）和去当球探（一个人开车，
       在雨里看十六岁的孩子踢球）。它们各自有自己的结局，跟「少帅」不是一回事。 */
    {
      id: "vet_assistant", title: "留下来", icon: "🧤", weight: 46, stage: "vet",
      // 得在这家队待够久：别人请你留下，凭的是你熟悉这里的每一个人
      when: function (s) { return s.seasonsAtClub >= 3; },
      desc: "青训总监找你喝茶：踢不动就留下，一线队助教的位置给你留着，带那批十八九岁的孩子。",
      options: [
        { label: "应下来", hint: "退役后留在队里，进账平平",
          apply: function () { return { money: -20, guanxi: 18, assistant: true,
            text: "你说了声好。那天下午你照旧训练，只是看那些年轻人的眼神变了。" }; } },
        { label: "先不提这个", hint: "专心踢球，球技+2",
          apply: function () { return { ovr: 2,
            text: "你说等踢不动了再谈。他笑了笑：这话谁都讲过。" }; } }
      ]
    },
    {
      id: "vet_scout", title: "跑三万公里", icon: "🔎", weight: 44, stage: "vet",
      when: function (s) { return s.age >= 34; },
      desc: "一家俱乐部想请你退了以后当球探：一年跑三万公里，看的全是没人看的比赛。",
      options: [
        { label: "接过来", hint: "退役后有活干，进账一般",
          apply: function () { return { money: 30, guanxi: 10, scout: true,
            text: "你翻了翻行程表，满纸都是县城和雨天。你说这活儿我干得了。" }; } },
        { label: "推掉", hint: "声望+，退路少一条",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { fame: 10, money: 40, text: "你去跑商业活动，穿得光鲜，说的话没人记得。" }
              : { fame: -4, text: "谁的电话你都没回。那一年过得特别慢。" };
          } }
      ]
    },
    {
      id: "vet_testimonial", title: "最后一场", icon: "🎆", weight: 45, stage: "vet",
      when: function (s) { return s.seasonsAtClub >= 4; },
      desc: "俱乐部想给你办一场告别赛，票房归你。也有人劝你别办，说太像做戏。",
      options: [
        { label: "去办", hint: "钱+声望+",
          apply: function () { return { money: 220, fame: 24, guanxi: 10,
            text: "来了两万人。上半场你踢了二十分钟，下半场坐在替补席上看年轻人踢。" }; } },
        { label: "算了不办", hint: "名声+，安静退场",
          apply: function () { return { clean: 6, fame: -4,
            text: "最后一场结束，你自己走到中圈鞠了一躬，然后回了更衣室。没有仪式。" }; } }
      ]
    },
    {
      id: "vet_drop_league", title: "降一级", icon: "⬇️", weight: 50, stage: "vet",
      desc: "{league}已经没人要你了，低一级的联赛倒有两支愿意给主力位置。",
      options: [
        { label: "往低处走", hint: "球技+2，联赛降级",
          apply: function () { return { leave: true, ovr: 2, money: -20,
            text: "客场大巴、水泥看台、拖欠的奖金，全回来了。可你每周都能踢满九十分钟。" }; } },
        { label: "熬到没人要", hint: "50% 有人捡走 / 50% 直接退役",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { roleDelta: -1, text: "三月里有支保级队伤了人，把你签了过去。你踢了十一场。" }
              : { retire: true, text: "你等到了六月。手机始终没响。" };
          } }
      ]
    },
    {
      id: "vet_medical_fail", title: "报告上那一行", icon: "🩻", weight: 45, stage: "vet",
      desc: "转会都谈妥了，体检报告出来那天，对方俱乐部打来电话说很遗憾。",
      options: [
        { label: "换家医院再查", hint: "55% 翻了案 / 45% 被坐实",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { money: -20, ovr: 1, text: "另一家医院给出的结论完全相反。合同最后还是签了，只是晚了十天。" }
              : { money: -20, ovr: -3, roleDelta: -1, text: "三家医院口径一致。你这才知道那块软骨已经磨了很多年。" };
          } },
        { label: "认了，找支不体检的队", hint: "球技-，有球踢",
          apply: function () { return { leave: true, ovr: -2, money: -30,
            text: "一支低一级的球队没做体检就签了你。他们后来知道了，也没说什么。" }; } }
      ]
    },
    {
      id: "vet_commentary", title: "嘉宾解说", icon: "🎧", weight: 45, stage: "vet",
      desc: "电视台想找现役球员当嘉宾解说，一场两万，代价是要点评同行。",
      options: [
        { label: "去说一声", hint: "钱+声望+，得罪人",
          apply: function () { return { money: 60, fame: 18, guanxi: -12,
            text: "你说了句「这球换我绝不会那么处理」。第二天，那个球员退出了群。" }; } },
        { label: "不去说", hint: "一切照旧",
          apply: function () { return { text: "你说自己还在踢，不合适。电视台转头找了个刚退役的。" }; } }
      ]
    },
    {
      /* 「他们管你叫教练」那条结局的第二条路。原来它只认 cn_farewell 里
         「投钱做青训」那一支，而那条是 cn 事件 —— 一个三十三岁还在欧洲踢的人
         一辈子碰不上，结局的凭据全压在国内这一条路上（实测 4000 局只有 4 个人
         够到）。这条不标 cn，留洋的人也走得到。 */
      id: "vet_academy", title: "一起开个班", icon: "🏟️", weight: 44, stage: "vet",
      // 掏得起才谈得上合伙。门槛低了，会变成「欠着债的人也在开青训营」
      when: function (s) { return s.money >= 300; },
      desc: "一个退役两年的老队友找上门来：场地他租好了，执照他去跑，训练他来带，就差一个愿意把名字印在大门口的人。",
      options: [
        { label: "钱出，名字也挂", hint: "55% 招得满员 / 45% 烂在手里",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { money: -60, fame: 8, academy: true,
                  text: "头一期招到三十来个孩子，家长多半是看见门头那块牌子才报的名。你一周去两回，往场边一站，从不开口。" }
              : { money: -260, fame: -6,
                  text: "最后只报上来九个人。退场地那天你过去帮着抬球门，老队友说下回再叫你，你点了点头。" };
          } },
        { label: "只挂名字不出钱", hint: "50% 各自安好 / 50% 出事你担",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { money: 90, text: "授权书上你签了字，每年收一笔钱。至于那些班教成什么样，你从来没打听。" }
              : { money: 90, fame: -20, clean: -8,
                  text: "一位家长把缴费单晒到了网上，单子最上面印着你的名字。你这才晓得一年要收两万四。" };
          } },
        { label: "这事不碰", hint: "一切照旧",
          apply: function () { return { text: "你说生意上的事你一窍不通。他表示理解，临走把半包烟撂在桌上。" }; } }
      ]
    },

    /* 这儿原来有一条 vet_kid「孩子想踢球」，2026-08-14 删掉了：
       它没有任何 when，一个没结过婚、没有孩子的三十三岁球员会平白收到
       「儿子说也想当球员」。感情线做完之后，同一个情节已经由
       love_kid_ball「他也想踢球」接住了（`s.kids >= 1 && s.age >= 33`，
       连选项都是「送他去 / 让他先把书念完」这同两条），留着只会让
       真有孩子的人在一世里看到两遍几乎一样的事。 */

    /* ==================== 补充：国内特色 ==================== */
    {
      id: "cn_new_stadium", title: "换新球场了", icon: "🏟️", weight: 48, cn: true,
      desc: "市里新修了一座能坐六万人的球场，球队搬了进去，票钱涨了一倍，来的人少了一半。",
      options: [
        { label: "公开讲老球场的好", hint: "球迷买账，上头不高兴",
          apply: function () { return { fame: 16, guanxi: -14,
            text: "你说老球场离看台近，离人近。这话上了本地新闻，很快又被剪了下去。" }; } },
        { label: "配合着宣传", hint: "交情+，钱+",
          apply: function () { return { guanxi: 12, money: 40, fame: -6,
            text: "你在新球场中圈拍了一套宣传照，笑得挑不出毛病。揭幕战来了一万二。" }; } }
      ]
    },
    {
      id: "cn_fan_clash", title: "看台外的那场架", icon: "🚧", weight: 45, cn: true,
      desc: "德比打完，两队球迷在停车场打了起来。你的车恰好卡在人群正中。",
      options: [
        { label: "下车去劝", hint: "60% 被人记住 / 40% 挨了一下",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 20, guanxi: 8, text: "你挤到两拨人中间喊了三分钟。视频流出去后，不少人说这才像个职业球员。" }
              : { fame: 10, ovr: -2, text: "后脑勺挨了一只飞来的瓶子。缝了四针，两轮比赛没赶上。" };
          } },
        { label: "锁车门等警察", hint: "一切照旧",
          apply: function () { return { text: "你在车里坐了四十分钟才发动。第二天谁都没提，俱乐部也当没发生。" }; } }
      ]
    },
    {
      id: "cn_agent_cut", title: "中间人拿走的那一份", icon: "✂️", weight: 48, cn: true, stage: "prime",
      desc: "转会敲定你才弄明白，经纪人还从俱乐部那边收了一份，数目比你的签字费更大。",
      options: [
        { label: "撕到底", hint: "60% 追了回来 / 40% 转会泡汤",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { money: 150, guanxi: -12, clean: 6, text: "你把经纪人换了，那笔钱也追了回来。圈里从此多了句评价：这人不省事。" }
              : { money: -60, roleDelta: -1, text: "转会卡在最后一步没成。对方给的理由是「这年轻人太麻烦」。" };
          } },
        { label: "忍下", hint: "钱少拿，路好走",
          apply: function () { return { money: -80, guanxi: 10,
            text: "你一个字没吭。他后来又替你牵过两回线，每回抽得都干干净净。" }; } }
      ]
    },
    {
      id: "cn_team_doctor", title: "队里那位医生", icon: "🧑‍⚕️", weight: 48, cn: true,
      desc: "那位队医是老板的亲戚，治伤就两手：敷冰块，外加一句「接着练」。",
      options: [
        { label: "自己花钱找外面", hint: "花钱，球技+3",
          apply: function () { return { money: -70, ovr: 3, guanxi: -6,
            text: "你自己找了家运动医学机构。俱乐部说你这是不信队医，你回话说你信自己的腿。" }; } },
        { label: "忍着不说", hint: "50% 熬过去了 / 50% 拖成重伤",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { text: "那道伤后来自己消了。到现在你也没弄清当初伤在哪儿。" }
              : { ovr: -4, text: "一点小毛病拖成了老伤。三年后片子出来，医生问你当年是怎么对付的。" };
          } }
      ]
    },
    {
      id: "cn_foreign_coach", title: "洋教练上任", icon: "🗣️", weight: 50, cn: true,
      desc: "俱乐部请来一位欧洲教头，头一堂课就让大家做他那边十四岁小孩的传接球。",
      options: [
        { label: "老实练基本功", hint: "70% 球技+5 / 30% 白练",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { ovr: 3, text: "练了三个月，全队的失误少了一半。你才发现有几个毛病跟了自己十年。" }
              : { ovr: -1, guanxi: -6, text: "半个赛季他就被拿下了，接任的把那套路数全废了。两头的好处你都没赶上。" };
          } },
        { label: "跟老队员一起抵触", hint: "关系+，球技-",
          apply: function () { return { guanxi: 12, ovr: -2,
            text: "更衣室里没人真跟他配合。他离开那天，只跟翻译握了下手。" }; } }
      ]
    },

    /* ==================== 补充：国内特色（第二批） ====================
       原来 45 条国内事件里青训期占了 9 条，其余大多不限阶段，而「限薪令、
       全运会、冬训、亚冠西亚客场」这些只可能落在一个成年职业球员身上的事
       一条都没有。这一组补的就是那一段。 */
    {
      id: "cn_salary_cap", title: "限薪文件", icon: "📉", weight: 50, cn: true, stage: "prime",
      // 得先挣到过钱：限薪对一个月薪八千的替补不构成情节
      when: function (s) { return s.ovr >= 68 && s.roleRank >= 2; },
      desc: "足协下了文件，最高薪水削到原来的三分之一，签过的合同也「参照执行」。俱乐部把你叫去重新签字。",
      options: [
        { label: "签了字", hint: "进账大减，队里记你一个人情",
          apply: function () { return { money: -260, guanxi: 16, clean: 6,
            text: "你一句条件都没提。后来闹到仲裁的那几个人，最后到手也没比你多。" }; } },
        { label: "让经纪人去打点", hint: "55% 钱守住了 / 45% 谈崩了",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { money: 180, clean: -14, yinyang: true,
                  text: "少掉的那部分从另一家公司的「形象代言」走账。合同备了两份，能拿出去的那份很干净。" }
              : { money: -120, guanxi: -14, roleDelta: -1,
                  text: "没谈拢。你在替补席上耗了半个赛季，那份合同再没人提起。" };
          } }
      ]
    },
    {
      id: "cn_quanyun", title: "全运会名单", icon: "🏟", weight: 48, cn: true,
      when: function (s) { return s.age >= 18 && s.age <= 23; },
      desc: "省里直接点了你的名，让你回去打全运会。那几轮正好撞上联赛，俱乐部脸色很难看。",
      options: [
        { label: "回去参赛", hint: "50% 吃牌两头讨好 / 50% 位置被顶",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { guanxi: 20, fame: 10, text: "你带着队伍拿了块牌。省里记下了你的功劳，俱乐部也没把话说绝。" }
              : { guanxi: 14, roleDelta: -2, text: "回来发现位置已经有人占了。倒是省里那边，一直说你的好话。" };
          } },
        { label: "留在队里", hint: "位置守住，得罪省里",
          apply: function () { return { guanxi: -18, roleDelta: 1, ovr: 1,
            text: "你说白纸黑字在这儿。那几年凡是要省里过目的名单，你都不在上面。" }; } }
      ]
    },
    {
      id: "cn_winter_camp", title: "高原冬训", icon: "🏔", weight: 52, cn: true, repeat: 2,
      desc: "昆明海埂，海拔一千九，每天两练，连练三个月。队医说在这儿练下来，回平原能多跑十公里。",
      options: [
        { label: "硬顶着练",
          // 高原双练是拿年龄换体能，年纪越大越顶不住，这条必须跟着面板走
          p: function (s) { return odds(.68, [[s.age, 26, -.028], [s.ovr, 70, .003]], .3, .88); },
          hint: function (s, p) { return pctHint(p, "体能焕然一新", "练垮了"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 4, text: "联赛头三轮，你的跑动量全队最高。解说讲你像变了个人。" }
              : { ovr: -3, text: "到第七周膝盖开始积水。冬训剩下的日子，你只能在健身房里看别人跑圈。" };
          } },
        { label: "按自己的节奏", hint: "球技+1，被说不合群",
          apply: function () { return { ovr: 1, guanxi: -8,
            text: "你把自己排的计划交给教练组。他们同意了，可那年评「最刻苦」时没有你的名字。" }; } }
      ]
    },
    {
      id: "cn_acl_away", title: "亚冠西征", icon: "🛫", weight: 46, cn: true,
      when: function (s) { return s.clubRep >= 2 && s.roleRank >= 2; },
      desc: "十一个小时飞到客场，下了飞机就训练，第三天又要踢联赛。领队来问你打不打。",
      options: [
        { label: "一趟不落", hint: "55% 踢满全场 / 45% 体力透支",
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { roleDelta: 1, fame: 8, mult: { cont: 1.6 },
                  text: "四万人的客场你踢满九十分钟。回程飞机上，一个说话的人都没有。" }
              : { ovr: -2, roleDelta: 1,
                  text: "半个月三场，第三场下半场你抽筋被抬下去。教练记住的只有一句：他上了。" };
          } },
        { label: "留下备联赛", hint: "状态保住了，被骂不顾大局",
          apply: function () { return { ovr: 2, guanxi: -8,
            text: "客场输了三个球。赛后发布会上有人说「有的人心思不在亚冠上」。" }; } }
      ]
    },
    {
      id: "cn_amateur_cup", title: "足协杯碰业余队", icon: "🥅", weight: 46, cn: true,
      when: function (s) { return s.roleRank >= 2; },
      desc: "足协杯第一轮的对手是支业余球队，比赛放在县城的土场上，看台挤了两千人，全是冲你来的。",
      options: [
        { label: "好好踢", hint: "70% 声望+ / 30% 在土坑里崴脚",
          apply: function (s, rng) {
            return hit(rng, .7)
              ? { fame: 12, guanxi: 6, mult: { cup: 1.4 },
                  text: "四球拿下。散场后你在场边签了四十分钟，有个小孩把作业本塞到你手里。" }
              : { ovr: -3, fame: 4, text: "第 26 分钟你一脚踩进坑里，脚踝当时就肿了。对面那小伙子慌得一直在道歉。" };
          } },
        { label: "留一手", hint: "身体保住了，球迷失望",
          apply: function (s) { return { fame: -8,
            text: "半场结束你就被换了下来。第二天本地论坛的标题是" + byPos(s, {
              gk: "「他连一次扑救都不肯做给我们看」", other: "「他连一脚射门都吝着不给我们」"
            }) + "。" }; } }
      ]
    },
    {
      id: "cn_bus_seized", title: "球队大巴贴了封条", icon: "🚌", weight: 44, cn: true,
      when: function (s) { return s.clubRep <= 2; },
      desc: "工资拖了半年，法院来给球队大巴贴了封条。下个客场，全队只能各自想法子赶过去。",
      options: [
        { label: "带头去讨薪", hint: "声望大涨，圈子里挂号",
          apply: function () { return { fame: 22, guanxi: -20, money: 60, clean: 6,
            text: "你领着队友在基地门口站了整整一上午。工资补发了六成，你的名字也上了另一份名单。" }; } },
        { label: "自己垫钱把球踢完", hint: "钱-，队友念你一辈子",
          apply: function () { return { money: -90, guanxi: 18,
            text: "你租了两辆中巴。钱的事后来没人再提，队友却记了很多年。" }; } }
      ]
    },
    {
      id: "cn_reg_deadline", title: "关窗前四小时", icon: "⏳", weight: 46, cn: true,
      desc: "窗口最后一天，你的注册材料只缺俱乐部一个章。办公室的人说领导出差了。",
      options: [
        { label: "自己开车去堵人签字", hint: "钱-，事办妥了",
          apply: function () { return { money: -25, guanxi: 8,
            text: "你在高速上开了三百公里，在一家饭店门口等到十一点半。章最后盖上了，赶上了。" }; } },
        { label: "等他们去办", hint: "50% 赶上了 / 50% 半个赛季白转",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { text: "系统关掉前二十分钟提交成功。中间怎么弄成了，没人跟你讲。" }
              : { roleDelta: -2, ovr: -2, guanxi: -6,
                  text: "材料堵在系统里没动。上半赛季你只能跟着练，一场正式比赛都没捞到。" };
          } }
      ]
    },
    {
      id: "cn_leader_visit", title: "上级来视察", icon: "🎗", weight: 48, cn: true,
      desc: "地方上领导带队来调研，赛前合影，赛后座谈。队里传下话来：这场球性质不同。",
      options: [
        { label: "十二分精神", hint: "60% 被当众表扬 / 40% 使过了劲",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { guanxi: 16, mult: { league: 1.3 },
                  text: byPos(s, {
                    gk: "你没让对手进球，还挡下一个点球。", other: "你攻入一球。"
                  }) + "座谈会上领导念了你的名字，说这样的球员该多培养。" }
              : { guanxi: 6, ovr: -1, text: byPos(s, {
                    gk: "你太想露一手，几回没必要的出击差点送分。座谈会上谁也没提你。",
                    other: "你太想露一手，全场丢了十一次球权。座谈会上谁也没提你。"
                  }) };
          } },
        { label: "当普通一场来踢", hint: "一切照旧，也没人怪你",
          apply: function () { return { ovr: 1,
            text: "赛前你照旧热身，赛后照旧拉伸。拍合影时你站在最后一排最边上。" }; } }
      ]
    },
    {
      id: "cn_media_line", title: "说法要一致", icon: "🗒", weight: 48, cn: true,
      when: function (s) { return s.fame >= 25; },
      desc: "媒体开放日之前，俱乐部发下来一张纸，写着「能说的三句」和「不能碰的四件」。",
      options: [
        { label: "照纸念", hint: "交情+，球迷觉得你装",
          apply: function (s) { return { guanxi: 12, fame: -8,
            text: "你照着纸一字不差念完。那段采访被剪成鬼畜，播放量比你" + byPos(s, {
              gk: "每一次扑救", other: "每一个进球"
            }) + "都要高。" }; } },
        { label: "说了句实话", hint: "声望大涨，俱乐部记账",
          apply: function () { return { fame: 20, guanxi: -16, clean: 6,
            text: "你说「工资的事大伙儿心里都清楚」。第二天球队发公告，说你的「言论不代表俱乐部」。" }; } }
      ]
    },
    {
      id: "cn_banner", title: "南看台的布条", icon: "🧣", weight: 46, cn: true,
      when: function (s) { return s.clubRep <= 3; },
      desc: "南看台扯出一条三十米长的横幅，四个字：还我球队。保安上去收，球迷不让动。",
      options: [
        { label: "赛后过去鞠躬", hint: "球迷认你，上头不痛快",
          apply: function () { return { fame: 18, guanxi: -12,
            text: "你独自走到南看台底下，鞠了一个很长的躬。那张照片至今还挂在球迷会的墙上。" }; } },
        { label: "跟大部队回更衣室", hint: "一切照旧",
          apply: function () { return { fame: -5,
            text: "进通道前你回头望了一眼。横幅还挂着，人却散了一半。" }; } }
      ]
    },

    /* ==================== 补充：留洋在外 ====================
       出国之后整组 cn 事件被排除（见 pickEvent），而原来专写海外的只有
       语言、签证、想家、夏令营那么几条 —— 一段留洋生涯读下来，跟在中超踢
       没什么两样。这一组全部卡 !inChina，其中几条还卡了国别和欧战资格，
       写的是「一个中国球员在那边真会碰上的事」。

       权重比别处高一档（62-68，别处 44-52）：出国以后 55 条 cn 事件整组不进池子，
       剩下一百二十来条里只有这 10 条是海外专属的，按常规权重实测一段留洋生涯
       平均只撞上 1.02 次 —— 那等于没写。抬完在 1.5 次上下，
       「在国外」这件事才在事件流里留得下痕迹。 */
    {
      id: "abr_boxing_day", title: "圣诞连轴转", icon: "🎄", weight: 68,
      when: function (s) { return !s.inChina && s.country === "EN"; },
      desc: "十天四场，平安夜在大巴上，二十六号还有客场。队里的英国人管这叫一年里最带劲的几天。",
      options: [
        { label: "全都踢",
          p: function (s) { return odds(.62, [[s.ovr, 72, .006], [s.age, 27, -.022]], .3, .85); },
          hint: function (s, p) { return pctHint(p, "硬扛下来了", "累趴了"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 2, fame: 14, roleDelta: 1,
                  text: "四场全部首发，进了两球。本地报纸说这个中国人「长了副英国肺」。" }
              : { ovr: -3, roleDelta: -1, text: "第三场下半场大腿后侧一声闷响。整个一月你都在做康复。" };
          } },
        { label: "跟教练提轮休", hint: "身体保住，位置悬了",
          apply: function () { return { ovr: 1, roleDelta: -1, guanxi: -6,
            text: "他点头了，只是从那以后，「关键战」这个词里就不太带上你。" }; } }
      ]
    },
    {
      id: "abr_translator", title: "翻译走了", icon: "🗣", weight: 66,
      when: function (s) { return !s.inChina && s.seasonsAbroad >= 1; },
      desc: "俱乐部压缩开销，你那位翻译的合同没再续。战术会上教练讲了二十分钟，你听明白六成。",
      options: [
        { label: "自己啃外语", hint: "65% 从此不求人 / 35% 猜了半年",
          apply: function (s, rng) {
            return hit(rng, .65)
              ? { ovr: 3, guanxi: 12,
                  text: "三个月后你在更衣室头一回讲了个黄段子，满屋子都笑。那天你才算真正进了这个队。" }
              : { ovr: -1, guanxi: 4,
                  text: "单词你背了半年，战术板上的内容照样靠猜。教练念你名字的语速倒是快了起来。" };
          } },
        { label: "自己花钱请一个", hint: "钱-，训练没落下",
          apply: function () { return { money: -110, ovr: 1,
            text: "你按月给一个留学生付钱。后来他成了你在这座城市里最熟的人。" }; } }
      ]
    },
    {
      id: "abr_market", title: "季前亚洲巡回", icon: "✈️", weight: 68,
      when: function (s) { return !s.inChina && s.fame >= 30; },
      desc: "季前赛排了一趟亚洲行程，商务那边把话挑明了：这轮海报正中必须是你。",
      options: [
        { label: "统统配合", hint: "钱和声望都涨，季前备战被吃掉",
          apply: function () { return { money: 220, fame: 22, ovr: -2,
            text: "十天跑六个城市，拍了三条广告。回来第一堂课，体脂比出发时高了两个点。" }; } },
        { label: "只去三天就走", hint: "60% 状态最好 / 40% 商务那头记账",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { ovr: 2, money: 60, text: "两场热身赛打完你就飞回了基地。联赛开打时，你的状态在全队属于最好那一档。" }
              : { guanxi: -10, money: 40, roleDelta: -1,
                  text: "赞助商往合同里添了条款。第二年谈续约，商务那一栏给你的评分很低。" };
          } }
      ]
    },
    {
      id: "abr_boo", title: "角旗区那几个声音", icon: "📢", weight: 64,
      when: function (s) { return !s.inChina && s.seasonsAbroad >= 1; },
      desc: "客场角旗那一片坐着几个人，你一拿球就学怪叫。第四官员假装没听见。",
      options: [
        { label: "当场指给主裁看", hint: "事情闹开，你成了谈资",
          apply: function () { return { fame: 24, guanxi: -8, clean: 6,
            text: "比赛中断六分钟，广播念了三遍警告。有人说你太脆，也有人在球场外等着跟你握手。" }; } },
        { label: "拿球说话", hint: "60% 当场还回去 / 40% 越踢越急",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { ovr: 3, fame: 16, text: byPos(s, {
                    gk: "你在角旗区前把一记必进球托过横梁，起身朝那几片看台张开了双臂。",
                    other: "你在角旗区前送出一记助攻，转身朝那几片看台张开了双臂。"
                  }) }
              : { ovr: 1, fame: -4, text: "那场你踢得急，什么也没做成。回酒店手机一直关到第二天早上。" };
          } }
      ]
    },
    {
      id: "abr_winter_break", title: "冬歇", icon: "❄️", weight: 68,
      when: function (s) { return !s.inChina; },
      desc: "十二月底到一月中停两周，正好撞上春节。往返机票三十多个小时。",
      options: [
        { label: "回家过春节", hint: "交情+，状态往下走",
          apply: function () { return { guanxi: 14, ovr: -2, money: -30,
            text: "在家住了九天，胖了三斤。你妈把你穿过的球衣全熨了一遍。" }; } },
        { label: "留下加练", hint: "球技+，一个人过节",
          apply: function () { return { ovr: 3, fame: 4,
            text: "除夕那天基地里只剩你和两个门将。三个人叫了外卖，凑着手机看春晚。" }; } }
      ]
    },
    {
      id: "abr_paperwork", title: "驾照与银行卡", icon: "🪪", weight: 62,
      when: function (s) { return !s.inChina && s.seasonsAbroad <= 3; },
      desc: "在这儿住了半年，驾照还没着落，卡被冻过两回。俱乐部说人手不够。",
      options: [
        { label: "一趟趟自己去跑", hint: "费了时间，往后能自理",
          apply: function () { return { ovr: -1, guanxi: 10,
            text: "你学会了预约、排队，也学会了跟人掰扯。半年后新来的巴西小子什么都来问你。" }; } },
        { label: "花钱找人代办", hint: "钱-，图个省心",
          apply: function () { return { money: -70, ovr: 1,
            text: "半个月全办完了。省出来的工夫你全扔在了训练场。" }; } }
      ]
    },
    {
      id: "abr_clique", title: "餐厅里的几张桌", icon: "🍽", weight: 66,
      when: function (s) { return !s.inChina; },
      desc: "食堂里南美人一桌、讲法语的一桌、本地人一桌。你端着餐盘站在过道中间。",
      options: [
        { label: "硬挤进去", hint: "60% 真混进去了 / 40% 白听两月",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { guanxi: 16, fame: 6, text: "三个月后他们开始喊你的中文名，虽然调子走得离谱。" }
              : { guanxi: -4, ovr: 1, text: "你听了两个月听不懂的笑话，最后还是端着盘子回到自己那张桌。" };
          } },
        { label: "自己一桌，安心吃", hint: "球技+，落个孤僻",
          apply: function () { return { ovr: 2, guanxi: -6,
            text: "你吃得比谁都快，吃完就去健身房。他们叫你「机器」，听着尊敬，也听着生分。" }; } }
      ]
    },
    {
      id: "abr_thursday", title: "周四的欧战", icon: "🌙", weight: 66,
      when: function (s) { return !s.inChina && s.hasCont && s.roleRank >= 2; },
      desc: "周四客场踢完欧战，凌晨三点才落地，周日中午又有联赛。教练来问你能不能连轴打。",
      options: [
        { label: "两场全上", hint: "58% 两场跑满 / 42% 直接见底",
          apply: function (s, rng) {
            return hit(rng, .58)
              ? { roleDelta: 1, fame: 10, mult: { cont: 1.4 },
                  text: "两场你跑了二十三公里。队长在混合区说了句「这哥们不是人」。" }
              : { ovr: -2, text: "周日下半场你的腿彻底空了。数据网站给你打了全场最低分。" };
          } },
        { label: "只踢联赛", hint: "状态稳，欧战名单排在后面",
          apply: function () { return { ovr: 1, mult: { cont: .8 },
            text: "欧战那晚你在替补席上坐了整整九十分钟。周日你拿了全场最佳。" }; } }
      ]
    },
    {
      id: "abr_nickname", title: "小报起的外号", icon: "📰", weight: 64,
      when: function (s) { return !s.inChina && s.fame >= 25; },
      desc: "本地小报给你安了个绰号，翻过来是「长城」。第二天全城都这么喊。",
      options: [
        { label: "接过来", hint: "声望+",
          apply: function () { return { fame: 16, guanxi: 4,
            text: "采访里你说挺好，长城是我们那儿的东西。印号区那个名字卖得比你号码还快。" }; } },
        { label: "公开更正", hint: "少了个笑柄，多了些尊重",
          apply: function () { return { fame: -4, clean: 6, guanxi: 6,
            text: "你说我有名字。那家小报第二天换了叫法，别家也跟着换。" }; } }
      ]
    },
    {
      id: "abr_homecoming", title: "回老东家转转", icon: "🏠", weight: 62,
      when: function (s) { return !s.inChina && s.seasonsAbroad >= 3; },
      desc: "假期路过老东家，梯队教练问你能不能给孩子们上一课。基地还是当年的样子。",
      options: [
        /* 原来这一支也写 academy: true。那个 flag 现在是「他们管你叫教练」
           那条结局的凭据（见 data.js），而回母队客串一堂课离「你办了个青训营」
           差得远 —— 一次上课换一条结局太便宜了。 */
        { label: "去讲一堂", hint: "声望+，心里有底",
          apply: function (s) { return { fame: 12, guanxi: 10,
            text: byPos(s, {
              gk: "你把队里六个小门将单独拎出来，练了一下午扑地。",
              other: "你带着四十个孩子练了一下午传接球。"
            }) + "临走有个孩子问你，出去踢球是不是很难。你说是。" }; } },
        { label: "捐批装备就走", hint: "钱-，倒也实在",
          apply: function () { return { money: -60, fame: 6, clean: 4,
            text: "两百双球鞋、十个球门。你没让挂横幅，也没让拍照。" }; } }
      ]
    },

    /* ==================== 跟真人球星同场 ====================

       用户点名要的一组：「多增加一些剧情呗，比如跟梅西等球星互动」。

       口径是留洋**且档次够**（!inChina 且 leagueRep >= 4，欧冠那条还要 hasCont，
       沙特联那条单独卡 leagueId）。理由不是保守，是这些名字只在那几个地方出现 ——
       在中甲写一条「梅西找你换球衣」，第一句就把整个模拟的可信度花光了。
       代价是够得着的人有限：实测只有 38% 的生涯踢过五大联赛，
       这一组的天花板就在那儿 —— 想让全局命中率再往上，只能松口径，不能加权重。

       名字用真的，跟结局标题那套（中国梅西 / 中国布冯 / 中国佩佩）同一个规矩：
       球队里国内那十八支是虚构的，海外的是真的，球星也一样。写的时候只写
       球场上的事 —— 谁跑得快、谁贴得紧、赛后谁跟谁换了球衣，
       不给任何真实人物编场外的私事。

       位置分开写，不合成一条通用的：门将该是扑他的点球，中卫该是贴他九十分钟，
       中场该是被他转身晃开。合成一条的话，门将也会收到「你贴了他九十分钟」——
       那正是这个库里最扎眼的那种串位（见 position_change 那条的注释）。

       权重 150，比库里最高的那档（88-90）还高一截，这不是笔误：这十条里
       有四条是位置专属（门将那条只有门将能撞上），同一时刻真正在池子里的
       通常只有四五条，而它们要跟一百多条通用事件抢一个格子。
       按海外事件那档（62-68）给，实测全局命中只有 7.1% —— 目标是 20%。

       调的依据是 tools/star-stats.js，看三个数：
         权重 34   全局 7.1%   够格者 17.4%   abr 对照 1.31
         权重 150  全局 20.4%  够格者 46.3%   abr 对照 1.29   ← 现在这版
         权重 320  全局 26.6%  够格者 61.3%   abr 对照 1.25
       abr 对照那一列是护栏：这一组和海外专属事件抢同一批格子，
       换来 20% 的代价不能是「留洋生活那一组消失了」。150 这一档它没动。
       平均每局 0.29 条 —— 碰上的人基本上就碰一次，不会变成追星流水账。 */
    {
      id: "star_marker", title: "盯人", icon: "🎯", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.posGroup === "def"; },
      desc: "赛前会上教练把战术板转过来对着你：九十分钟盯 7 号，他走到哪儿你跟到哪儿。" +
        "那个 7 号叫梅西。",
      options: [
        { label: "钉死他",
          p: function (s) { return odds(.42, [[s.ovr, 76, .011], [s.roleRank, 3, .03]], .12, .78); },
          hint: function (s, p) { return pctHint(p, "他这一场没破门", "被他过成了个人集锦"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 22, roleDelta: 1,
                  text: "九十分钟他触球四十七回，没有一回是在你背后。终场哨响，他拍了拍你的后脑勺，" +
                        "那个动作被拍了下来，如今还挂在你老家客厅墙上。" }
              : { ovr: -1, fame: 6,
                  text: "第 63 分钟他往回撤了一步，你跟上去，然后就没有然后了。" +
                        "那段视频标题写着「他把一个中国后卫钉在原地」，播放两千万。" };
          } },
        { label: "退半步，别一个人防", hint: "不算丢人，也没人记得",
          apply: function () { return { fame: 2, guanxi: 4,
            text: "你始终压在两米之内，一路把他往边线赶。他这场进了一个，是从另一边打进去的。" +
                  "教练赛后说，你至少没让他在中路接球转身。" }; } }
      ]
    },
    {
      id: "star_pen_save", title: "十二码前站着的那个人", icon: "🧤", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.posGroup === "gk"; },
      desc: "第 88 分钟，主裁的手指向点球点。C 罗把球摆正，退到弧外，长长吸了口气。",
      options: [
        { label: "赌一侧",
          p: function (s) { return odds(.22, [[s.ovr, 76, .008]], .08, .42); },
          hint: function (s, p) { return pctHint(p, "给扑出来了", "球还是进了"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 28, roleDelta: 1,
                  text: "你朝左边扑出去，指尖把球拨到了立柱之外。客场看台静了两秒，随即炸开。" +
                        "赛后他走过来，把球衣塞到你手里。" }
              : { fame: 8,
                  text: "球钻进死角，你方向判断对了，可差了一截。他没庆祝，只抬手朝你指了指，" +
                        "意思是「你起步不算晚」。" };
          } },
        { label: "站着别动，等他先出脚",
          p: function (s) { return odds(.13, [[s.ovr, 76, .006]], .04, .3); },
          hint: function (s, p) { return pctHint(p, "他推中路，你抱住了", "球进了网"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 4, fame: 34, roleDelta: 1,
                  text: "你在门线中央寸步不移，球正冲着胸口来。你把它抱住了。" +
                        "解说员连说三遍「他压根没动」。" }
              : { ovr: -1, fame: 4,
                  text: "球进了你身后的网，你连往哪边倒都没选出来。" +
                        "更衣室里门将教练一句话没说，只把录像倒回去放了七遍。" };
          } }
      ]
    },
    {
      id: "star_midfield", title: "中圈里的那几脚", icon: "🔄", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.posGroup === "mid"; },
      desc: "对面的中场是莫德里奇。上半场他在你眼前转了三次身，三次你都扑了个空。",
      options: [
        { label: "下半场提早一步上抢",
          p: function (s) { return odds(.45, [[s.ovr, 76, .01], [s.age, 27, -.008]], .15, .8); },
          hint: function (s, p) { return pctHint(p, "把他按住了", "被晃得吃了黄牌"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 18, roleDelta: 1,
                  text: "第 58 分钟，趁他还没接到球，你提前半秒把球捅了出去，直接变成一次反击。" +
                        "赛后他找到你，用英语说了句「你下半场不一样了」。" }
              : { ovr: -1, fame: 4,
                  text: "你贴上去，他外脚背一拨，球到了另一侧，你在身后拉倒了他。黄牌。" +
                        "教练在场边摊手的模样被做成了表情包。" };
          } },
        { label: "撤回守阵型", hint: "稳当，但这场跟你没关系",
          apply: function () { return { ovr: 1,
            text: "你不再一个人追着他跑，只守住自己那片区域。他这场有两次助攻，都不是从你这边打过去的。" +
                  "赛后没人提起你，这也算种夸奖。" }; } }
      ]
    },
    {
      id: "star_striker", title: "对面那个九号", icon: "⚡", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.posGroup === "att"; },
      desc: "赛前热身，你在这半场拉伸，哈兰德在那半场。摄像机全冲着那边。",
      options: [
        { label: "今晚跟他比谁进球",
          p: function (s) { return odds(.3, [[s.ovr, 78, .012], [s.roleRank, 3, .04]], .08, .7); },
          hint: function (s, p) { return pctHint(p, "你进球比他多", "他独中两元，你零射正"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 4, fame: 30, roleDelta: 1,
                  text: "你进了两个，他进一个。第二天所有标题里都写着你的名字，" +
                        "那些标题在你名字后面添了个括号：「（对手：哈兰德）」。" }
              : { ovr: -2, roleDelta: -1, fame: 6,
                  text: "他两球在手，你连一次射正都没有。赛后混合区他被围了三十分钟，" +
                        "你从他身后走过，没人回头。" };
          } },
        { label: "老实做自己的球", hint: "不抢功，队友也认",
          apply: function () { return { ovr: 1, guanxi: 8,
            text: "你大幅回撤，跑动十一公里，送出一次助攻。他一个人进了三个。" +
                  "队长赛后说，今天全队就你一个人在踢。" }; } }
      ]
    },
    {
      id: "star_teammate", title: "更衣室里的那个座位", icon: "👕", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.clubRep >= 4; },
      desc: "俱乐部官宣了一笔全欧洲都在议论的签约。亮相会那天，更衣室的座位重新排了一遍，" +
        "你柜子旁空出一格，管理员说那是给他留的。",
      options: [
        { label: "每天早到一小时跟他练", hint: "球技+4，钱-20",
          apply: function () { return { ovr: 4, fame: 10, money: -20, guanxi: 6,
            text: "他六点半进基地，你六点二十就到。三个月里他只跟你说过两句完整的话，" +
                  "可你把他每次触球前那半步都看明白了。" }; } },
        { label: "位置和球权全让出去", hint: "位置-，但队里念你的好",
          apply: function () { return { roleDelta: -1, guanxi: 14, clean: 4,
            text: "你自己申请换到另一边，把最舒服的那块地儿让给他。那个赛季你少进六个球，" +
                  "球队多了一座奖杯。" }; } }
      ]
    },
    {
      id: "star_shirt", title: "赛后那件球衣", icon: "🔁", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4; },
      desc: "哨声一响你就往中圈走，想跟他换球衣。走到半路才发现，三个队友已经先到了。",
      options: [
        { label: "还是过去", hint: "声望+，被拍下来",
          apply: function () { return { fame: 12, guanxi: 4,
            text: "他一眼就认出了你，抢先把球衣递过来，说了句「从中国来的那个」。" +
                  "那张照片在国内冲到热搜第一，配文写着「他知道你」。" }; } },
        { label: "扭头回更衣室", hint: "名声+，自己心里有数",
          apply: function () { return { clean: 6, ovr: 1,
            text: "你没过去。回到更衣室把自己的球衣塞进包里，心里想着下回再见面，" +
                  "该轮到你先去找他换。" }; } }
      ]
    },
    {
      id: "star_press", title: "发布会上的那个提问", icon: "🎤", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.fame >= 25; },
      desc: "赛后发布会上，一个本地记者举手：「你觉得有一天你能踢到梅西那个层次吗？」" +
        "一屋子人都在等你开口。",
      options: [
        { label: "「我会拼」", hint: "稳当，谁也没得罪",
          apply: function () { return { fame: 4, guanxi: 6,
            text: "你给了一句挑不出错的回答。第二天那段视频没人转。" }; } },
        { label: "「凭什么不能」",
          p: function (s) { return odds(.5, [[s.fame, 45, .006], [s.ovr, 76, .008]], .2, .82); },
          hint: function (s, p) { return pctHint(p, "被看作硬气", "被当成笑柄"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { fame: 26, guanxi: 4, ovr: 1,
                  text: "你话音刚落，全场静了两秒，随后有人鼓起掌。那句话上了本地报纸的头版。" +
                        "打那以后你每场都得踢出那句话的分量。" }
              : { fame: -8, guanxi: -6,
                  text: "那十五秒被剪出来传遍世界，画面配的全是他的过人集锦。" +
                        "你用了两个赛季才让人不再提这事。" };
          } }
      ]
    },
    {
      id: "star_training", title: "训练里的一对一", icon: "🥅", weight: 150,
      when: function (s) { return !s.inChina && s.leagueRep >= 4 && s.clubRep >= 4; },
      desc: "小场对抗分完组，你才发现自己这边站着的是莱万多夫斯基。教练哨响之前说了句，" +
        "今天这片场地上，你没有队友。",
      options: [
        { label: "拼到底",
          p: function (s) { return odds(.4, [[s.ovr, 76, .01]], .12, .75); },
          hint: function (s, p) { return pctHint(p, "他记住你了", "你挂彩了"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, roleDelta: 1, guanxi: 8,
                  text: "四十分钟里他没一次能舒服地转身。收操时他把手搭在你肩上，" +
                        "跟教练说了几句话。下一场你首发。" }
              : { ovr: -3, roleDelta: -1,
                  text: "最后一回争抢你落地姿势不对，脚踝当场就肿了。" +
                        "队医说三周，实际躺了七周。" };
          } },
        { label: "按训练的量来", hint: "不伤停，也不被记住",
          apply: function () { return { ovr: 1,
            text: "教练布置的跑动你一样没落，也没多做一次没必要的拼抢。收操时他从你身边经过，" +
                  "一步没停。" }; } }
      ]
    },
    {
      id: "star_ucl", title: "欧冠淘汰赛的两回合", icon: "🌟", weight: 150,
      when: function (s) {
        return !s.inChina && s.leagueRep >= 4 && s.hasCont && s.roleRank >= 3;
      },
      desc: "抽签一出来，八分之一决赛就撞上了他所在的球队。国内转播时间是凌晨四点，" +
        "而所有人都说会守着看。",
      options: [
        { label: "把这两场当自己的决赛",
          p: function (s) { return odds(.34, [[s.ovr, 78, .011], [s.fame, 45, .003]], .1, .72); },
          hint: function (s, p) { return pctHint(p, "那两回合你成了主角", "成了别人的背景板"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 34, roleDelta: 1, mult: { cont: 1.5 },
                  text: byPos(s, {
                    gk: "两回合你扑了九次，次回合终场前那记单刀被你用腿封出，平局保住了。",
                    def: "两回合他一球未进，次回合终场前你回追解围，把平局守住。",
                    other: "两回合你一球一助，次回合终场前那次回追解围守住了平局。"
                  }) + "赛后欧足联官方账号点了你的名字，国内热搜挂了一整天。" }
              : { ovr: -2, fame: 10,
                  text: "两回合 1-6，四个球跟他有关。" + byPos(s, {
                    gk: "第六球入网时你还坐在门线上没起身，镜头对着你很久，",
                    other: "你被换下时镜头对着你很久，"
                  }) + "隔天那张脸出现在每一篇赛后总结里。" };
          } },
        { label: "照平常那么踢", hint: "不出彩，也不算难看",
          apply: function () { return { fame: 8, guanxi: 6,
            text: "你把自己那片守住了，球队总比分只输一个。回到更衣室谁也没怪谁，" +
                  "教练说下次我们还会回来。" }; } }
      ]
    },
    {
      id: "star_saudi", title: "沙漠里的老熟人", icon: "🏜", weight: 150,
      when: function (s) { return !s.inChina && s.leagueId === "spl"; },
      desc: "转会过来头一周你就发现，这个联赛里到处都是你小时候守在电视前看的人。" +
        "下一轮对手阵中有三位金球奖得主，个个比你年长。",
      options: [
        { label: "拿他们当偶像", hint: "声望+，钱+",
          apply: function () { return { fame: 18, money: 60, guanxi: 6,
            text: "赛后你跟每个人都合了影，发回了国内的社交平台。" +
                  "有人骂你没志气，更多人说这就是他们想活的日子。" }; } },
        { label: "拿他们当对手",
          p: function (s) { return odds(.46, [[s.ovr, 74, .012], [s.age, 28, -.012]], .15, .8); },
          hint: function (s, p) { return pctHint(p, "那一场你赢了", "被人上了一课"); },
          apply: function (s, rng, p) {
            return hit(rng, p)
              ? { ovr: 3, fame: 20, roleDelta: 1,
                  text: byPos(s, {
                    gk: "你把他那记必进的任意球托出横梁，没喊，只拍了拍门框。",
                    def: "你贴了他一整场，他一脚没射正，赛后你把球衣换给了他。",
                    other: "你当着他们的面打进绝杀，没庆祝，只走回中圈。"
                  }) + "隔天当地媒体打出的标题是「这中国人不给面子」。" }
              : { ovr: -1, fame: 6,
                  text: "三十九岁的他已经跑不动了，可每次接球都清楚该往哪儿送。" + byPos(s, {
                    gk: "那三球全从你没想到的角度飞来，每一球你都动了，每一球都慢了半拍。",
                    other: "你追了九十分钟，追到的都是他刚离开的位置。"
                  }) };
          } }
      ]
    },

    /* ==================== 场外日常（tone: "light"） ====================

       整个事件库的底色是重的：假球、欠薪、反腐、跟腱断裂。全是这些的话
       一段生涯读下来像一份通报，玩家也会因为「每一步都可能废掉」而不敢选。
       这一组是留白 —— 球员下了班也是个二十几岁的人，会为球衣号码较劲，
       会被队友拉去吃火锅，会在游戏里看见自己的数值被砍。

       写这一组的四条规矩（sim.js 的 pickEvent 里还有配套的出场限制）：
         1. 标 tone: "light"，一段生涯最多出 3 次 —— 再多就从调剂变成主线；
            停赛期不进池子，人正被禁赛的时候不该收到轻喜剧。
         2. 数值必须明显小于重大事件：能力不超过 ±2，钱不超过 ±40 万，
            没有 ban / retire / leave 这类能改写生涯走向的字段。
         3. 每个事件都留一个理性的低风险选项，不逼玩家为了「好玩」吃惩罚。
         4. 权重 50，配上「最多 3 次」那道闸，实测每局平均 1.31 次、
            四分之三的生涯至少碰上一次，占全部随机事件的 8.6%。
            第一版按「佐料」的想法压到 22，实测下来
            一半的生涯一次都遇不上 —— 那就不是留白，是白写。
            闸门管上限，权重管的是「基本上都能碰到一两次」。 */
    {
      id: "light_fifa", title: "游戏里的那个我", icon: "🎮", weight: 50, tone: "light",
      // 得先有点名气才会被做进游戏里
      when: function (s) { return s.fame >= 20; },
      desc: "那款足球游戏更新了新版本，你的数值被削了三点。评论区有人说「这已经算抬举他了」。",
      options: [
        { label: "发条动态笑自己", hint: "60% 声望+ / 40% 被当成玻璃心",
          apply: function (s, rng) {
            return hit(rng, .6)
              ? { fame: 8, text: "你截了图，配了一句" + byPos(s, {
                    gk: "「反应 68 我认，出击 61 是谁拍的板」", other: "「速度 68 我认，射门 61 是谁拍的板」"
                  }) + "。这条转了三万，官方账号还回了你。" }
              : { fame: -4, text: "有人把你的动态读成「输不起」。两个小时后你删了，可那时它已经被搬到另外三个平台。" };
          } },
        { label: "悄悄截了张图", hint: "一切照旧",
          apply: function () { return {
            text: "你把那页数值截了图存进相册，谁也没发。那个文件夹里已经攒了好几张。" }; } }
      ]
    },
    {
      id: "light_number", title: "那件十号", icon: "👕", weight: 50, tone: "light",
      when: function (s) { return s.roleRank >= 2 && s.seasonsAtClub >= 2; },
      desc: "队里穿十号的老队员离队了。号码空出来第二天，装备经理就来问你要不要接手。",
      options: [
        { label: "换号码", hint: "声望+，关系-",
          apply: function () { return { fame: 9, guanxi: -5,
            text: "你接了。头一场穿十号踢得格外紧，赛后有个小球迷举着印你名字的十号来找你签名。" }; } },
        { label: "留着老号码", hint: "交情+",
          apply: function () { return { guanxi: 6,
            text: "你说穿惯了。更衣室里没人再提，可从那天起，大家看你的眼神里多了点说不清的东西。" }; } }
      ]
    },
    {
      id: "light_hotpot", title: "队里那顿火锅", icon: "🍲", weight: 50, tone: "light", repeat: 2,
      desc: "队友在群里张罗吃火锅，说好 AA。下周一要体测。",
      options: [
        { label: "去，放开吃", hint: "交情+，体测吃点亏",
          apply: function () { return { guanxi: 8, ovr: -1, money: -3,
            text: "那顿吃到十一点半。体测那天你排在最后一组，教练看了你一眼，一个字没讲。" }; } },
        { label: "去，只涮菜叶", hint: "交情+，没损失",
          apply: function () { return { guanxi: 4,
            text: "你端着一盘娃娃菜坐了两个钟头。队友笑了一路，这事后来还进了队里的段子合集。" }; } },
        { label: "不去凑", hint: "一切照旧",
          apply: function () { return {
            text: "你在宿舍叫了一份鸡胸肉。那晚群里刷了两百多条，你一条没回。" }; } }
      ]
    },
    {
      id: "light_dog", title: "捡了条狗", icon: "🐕", weight: 50, tone: "light",
      desc: "基地门口趴着一条狗，跟了你三天。门卫说没人来领。",
      options: [
        { label: "带回家养", hint: "花点钱，心里舒坦",
          apply: function () { return { money: -6, ovr: 1,
            text: "你给它起名叫「越位」。之后三年，不管那天输赢，推开门都是它在那张脸上等着。" }; } },
        { label: "托人找个人家", hint: "一切照旧",
          apply: function () { return {
            text: "队医的表妹把它接走了。偶尔在朋友圈刷到，胖了一大圈。" }; } }
      ]
    },
    {
      id: "light_wedding", title: "队友好办事", icon: "💒", weight: 50, tone: "light", repeat: 2,
      desc: "同屋那位要办喜事了。队里传的随礼数目一个比一个夸张。",
      options: [
        { label: "随份大的", hint: "掏钱，交情+",
          apply: function () { return { money: -12, guanxi: 9,
            text: "你随的礼在全队排第二。后来球队最难那年他替你说过一次话，你至今不晓得。" }; } },
        { label: "照行情来", hint: "一笔小开销",
          apply: function () { return { money: -4, guanxi: 3,
            text: "你随了个不显眼的数，人却到得最早，帮着搬了一下午椅子。" }; } }
      ]
    },
    {
      id: "light_nickname", title: "那个绰号", icon: "📣", weight: 50, tone: "light",
      when: function (s) { return s.fame >= 15; },
      desc: "看台上那伙人给你安了个绰号，说不难听是假的，说多难听也不至于。横幅都做好了。",
      options: [
        { label: "就认了", hint: "声望+",
          apply: function () { return { fame: 7,
            text: "采访里你自己先把那绰号说了出来。第二周看台上冒出两百件印着它的自制 T 恤。" }; } },
        { label: "假装没看见", hint: "一切照旧",
          apply: function () { return {
            text: "你一回都没提过。它照样跟了你一辈子，退役新闻的标题里还是它。" }; } }
      ]
    },
    {
      id: "light_cook", title: "自己开火", icon: "🍳", weight: 50, tone: "light",
      // 只在海外触发：吃不惯这件事得先出得去
      when: function (s) { return !s.inChina && s.seasonsAbroad >= 1; },
      desc: "外面那家中餐馆吃了三个月，你决定自己下厨。头一回进超市买菜站了四十分钟，标签上一个字都不认识。",
      options: [
        { label: "用心学", hint: "身体那头+",
          apply: function () { return { ovr: 1, money: -4,
            text: "两个月后你做的番茄牛腩能让三个队友吃个精光。营养师看了眼配料表，只说盐可以少点。" }; } },
        { label: "点外卖对付", hint: "一切照旧",
          apply: function () { return { money: -6,
            text: "你把那家亚洲超市的号码存进了收藏。手机相册里还留着当初那张写满拼音的购物单。" }; } }
      ]
    },
    {
      id: "light_wifi", title: "更衣室的 WiFi", icon: "📶", weight: 50, tone: "light",
      when: function (s) { return s.roleRank >= 3; },
      desc: "更衣室 WiFi 换了密码，新密码是队长的生日。队长撂下话：谁想再改，先拿一场最佳。",
      options: [
        { label: "赌一下", hint: "50% 改成你的生日 / 50% 说了也白说",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { guanxi: 7, fame: 4, text: "两周后你拿了最佳。密码换成你的生日，直到你离队那天都没人动过。" }
              : { guanxi: -3, text: "那个月你一次最佳也没摸着。这话被念叨了整整一个赛季。" };
          } },
        { label: "记下就够了", hint: "一切照旧",
          apply: function () { return {
            text: "你把它记进备忘录，标题写了「别问」。三年后换了球队，你照样能背出来。" }; } }
      ]
    },

    /* ==================== 国家队 ====================

       用户报的原话：「国家队的比赛成绩出现得都很无痛，我都没感觉到自己
       有被国家队征召，希望通过弹窗或者选项让玩家有代表国家队踢球的实感。
       毕竟我拼命自律练球就是为了带国足夺得世界杯嘛」。

       原来这条线上只有两件事：nt_conflict（俱乐部不放人）和 cn_hotsearch
       （国家队输球被挂热搜），加上结算页那张写着「N 次出场」的卡片。
       中间那一段 —— 接到电话、第一次唱国歌、客场被激光笔照、
       在西亚踢到凌晨、退出国家队 —— 一个字都没有。

       这一组十四条，两条走必出队列（第一次征召、第一个国家队进球，
       见 sim.js 的 forcePush），其余按权重掷。

       **权重整体比通用池高一档（54-68 对 44-52）**，理由跟留洋组那批一样：
       这些事件自己卡着 caps 门槛，只有已经踢上国家队的那段时间才进池子，
       而那段时间同时还开着两百多条通用事件。按常规权重实测下来
       人均只撞上 1.23 条 —— 一段十年国脚生涯里国家队的戏份只有一件事，
       正是用户说的「很无痛」。

       **整组都不标 cn: true**，这一条要紧：cn 事件在出国之后整组不进池子，
       而留洋球员照样进国家队 —— 标了 cn 的话，一个在欧洲踢球的国脚
       反倒一条国家队事件都碰不上，正好是反的。 */
    {
      id: "nat_firstcall", title: "那个北京来电", icon: "📞", weight: 60,
      when: function (s) { return s.caps >= 1; },
      desc: "训练完手机上有个未接来电，区号北京。你回过去，那头说：下周一去香河报到，行李按十天收拾。",
      options: [
        { label: "先打给家里", hint: "声望+，这通电话打了四十分钟",
          apply: function () { return { fame: 12, guanxi: 5, ovr: 1,
            text: "电话那头你妈没吭声，过了好半天才问「衣服够不够」。你爸一直在旁边咳。" }; } },
        { label: "一个字没说，先去加练", hint: "球技+3",
          apply: function () { return { ovr: 3,
            text: "你怕这消息是假的，也怕传出去之后就真去不成了。名单公布那天，你正跑第四组折返跑。" }; } }
      ]
    },
    {
      id: "nat_firstgoal", title: "国家队首球", icon: "🇨🇳", weight: 60,
      when: function (s) { return s.natGoals >= 1; },
      desc: "球进的那一瞬你其实没看清。等回过神来，队友已经从半场那头冲过来了。",
      options: [
        { label: "冲向看台，冲着那面旗", hint: "声望大涨",
          apply: function () { return { fame: 18, ovr: 1,
            text: "那张照片后来印得到处都是。你留的那张是手机拍的，看台上一个举旗的人，脸全糊了。" }; } },
        { label: "把球捡回中圈，还没完", hint: "球技+3，队内威望+",
          apply: function () { return { ovr: 3, guanxi: 8,
            text: "解说只说了句「他没有庆祝」。那场最后 1 比 1，你站在中圈等开球，一直没坐下。" }; } }
      ]
    },
    {
      id: "nat_qualifier", title: "世预赛收官战", icon: "🎫", weight: 68, repeat: 2,
      when: function (s) { return s.caps >= 5; },
      desc: "收官这一轮，赢了还留着一点念想，输了就再等四年。客场，八万人的看台里坐着两千个中国球迷。",
      options: [
        { label: "全队往上压", hint: "赌这一把，国家队履历跟着走",
          apply: function (s, rng) {
            var p = odds(.42, [[s.ovr, 72, .012]], .2, .72);
            return hit(rng, p)
              ? { caps: 3, fame: 20, ovr: 2,
                  text: byPos(s, {
                    gk: "最后十分钟你扑出一记必进球。终场哨响，看台上两千人喊的是你。",
                    def: "最后十分钟你把对方前锋那脚射门挡了出去。终场哨响，看台上两千人喊的是你。",
                    other: "第 88 分钟你把球捅了进去。终场哨响，看台上两千人喊的是你。"
                  }) }
              : { fame: -10, caps: 2,
                  text: "0 比 2。回程没人开口。落地后有人在通道口喊「谢谢你们」，也有人喊的不是这个。" };
          } },
        { label: "先守住，别输得太难看", hint: "稳当，但这届也就到这了",
          apply: function () { return { caps: 2, fame: -5, guanxi: 6,
            text: "0 比 0。教练组管这叫「务实的一分」。回国之后没人再提这场。" }; } }
      ]
    },
    {
      id: "nat_anthem", title: "唱国歌", icon: "🎼", weight: 62,
      when: function (s) { return s.caps >= 8; },
      desc: "正赛头一场，站在中圈线上唱国歌。左边那位唱到一半就哭了，右边那位从头到尾没张嘴。",
      options: [
        { label: "跟着唱到底", hint: "球技+2，声望+",
          apply: function () { return { ovr: 2, fame: 8,
            text: "转播镜头恰好扫到你。第二天那个画面被做成一堆图，配的文字你后来全看过。" }; } },
        { label: "只想待会儿第一脚球", hint: "球技+3",
          apply: function () { return { ovr: 3,
            text: "你脑子里全是对方左后卫转身有多慢。开场第七分钟，你就从他那一侧过了过去。" }; } }
      ]
    },
    {
      id: "nat_newcoach", title: "国家队又换帅", icon: "📋", weight: 64, repeat: 2,
      when: function (s) { return s.caps >= 10; },
      desc: "主教练又换了，这回是个外籍教头。他头一期名单里没你，助教私下透露「他偏好能跑的」。",
      options: [
        { label: "按他要求改", hint: "球技+3，重回名单",
          apply: function () { return { ovr: 3, caps: 3,
            text: "冬训的强度你自己加了三成，跑动数据发给助教。第三期名单里你的名字列在最后，但终归在上面。" }; } },
        { label: "不改，等他走人", hint: "赌他先走一步", odds: ["他先离开", "你先老去"],
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { caps: 4, guanxi: 8,
                  text: "两年后他就下课了，留下 3 胜 9 负。接任的那位，头一期就把你招了回去。" }
              : { fame: -8, caps: 0,
                  text: "他一待四年。这四年你一场国家队比赛都没打上，等他离开时你已经三十出头。" };
          } }
      ]
    },
    {
      id: "nat_captain", title: "国家队的袖标", icon: "🎗️", weight: 58,
      when: function (s) { return s.caps >= 25 && s.ovr >= 72; },
      desc: "老队长退了。赛前教练组把袖标搁在你的柜子里，没解释，也没问你想不想戴。",
      options: [
        { label: "戴上袖标", hint: "声望+，从此每场输球都要你去说话",
          apply: function () { return { fame: 20, caps: 4, guanxi: 10, ovr: 1,
            text: "从那以后每场输球，混合区都是你站在那里。有一回站了二十六分钟，回更衣室时饭早凉了。" }; } },
        { label: "让更合适的人戴", hint: "球技+2，少一身麻烦",
          apply: function () { return { ovr: 2, guanxi: 5,
            text: "你说队里有人比你会讲话。那人戴了两年袖标，你替他挡了两年酒。" }; } }
      ]
    },
    {
      id: "nat_naturalized", title: "更衣室里的两套语言", icon: "🛬", weight: 60,
      when: function (s) { return s.caps >= 8; },
      desc: "国家队来了三个归化球员，战术会得配两个翻译。主教练讲定位球，说一句停一下。",
      options: [
        { label: "主动找他们练配合", hint: "球技+3，国家队位置+",
          apply: function () { return { ovr: 3, caps: 3, guanxi: 6,
            text: "你每天训练完多留半小时，陪他们跑那几条线路。三个月后，那套战术成了全队唯一练顺的东西。" }; } },
        { label: "各顾各踢", hint: "一切照旧，但那届大赛踢得很散",
          apply: function () { return { caps: 2, fame: -4,
            text: "场上的球总慢半拍。赛后有媒体统计，那场全队的传球成功率在小组里垫底。" }; } }
      ]
    },
    {
      id: "nat_westasia", title: "西亚的那个客场", icon: "🏜️", weight: 62, repeat: 2,
      when: function (s) { return s.caps >= 5; },
      desc: "去西亚打客场，开球时间是当地时间零点，场边有人整场拿激光笔晃你们。第 70 分钟主队球迷开始往下扔东西。",
      options: [
        { label: "把它踢完", hint: "球技+2，声望+",
          apply: function (s) { return { ovr: 2, fame: 10, caps: 2,
            text: byPos(s, {
              gk: "激光笔照了你整整四十分钟，你还是把那记远射按在地上。赛后你眼睛红得睁不开。",
              other: "激光笔照了你整整四十分钟。终场哨响，你头一个走向客场看台，鞠了一躬。"
            }) }; } },
        { label: "带头去找主裁", hint: "50% 比赛中断 / 50% 吃一张黄牌",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { fame: 12, caps: 2, text: "主裁把比赛停了八分钟。那八分钟全队站在中圈，没有一个人蹲下。" }
              : { banGames: 1, fame: 4, text: "主裁掏了张黄牌给你，理由是「异议」。下一场你停赛。" };
          } }
      ]
    },
    {
      id: "nat_derby", title: "那一场", icon: "⚔️", weight: 66, repeat: 2,
      when: function (s) { return s.caps >= 10; },
      desc: "日本也好韩国也罢，这几年早没区别了：开打前所有人都在说「起码别输太难看」。",
      options: [
        { label: "这场当决赛踢", hint: "拼这一场，赢了一辈子有人念",
          apply: function (s, rng) {
            var p = odds(.3, [[s.ovr, 74, .011]], .12, .62);
            return hit(rng, p)
              ? { fame: 25, ovr: 2, caps: 3,
                  text: byPos(s, {
                    gk: "你把那记点球扑了出去。那晚全国社交平台都在循环同一段十秒视频。",
                    def: "最后一分钟你把对方那记必进球封了下来。那晚全国社交平台都在循环同一段十秒视频。",
                    other: "你把那个球打进了。那晚全国社交平台都在循环同一段十秒视频。"
                  }) }
              : { fame: -8, caps: 2, ovr: 1,
                  text: "0 比 3。你跑了 11.8 公里，全队第一。这个数字第二天没人提起。" };
          } },
        { label: "留点体力，还有联赛", hint: "俱乐部那头受益，声望-",
          apply: function () { return { roleDelta: 1, fame: -12, caps: 1,
            text: "六十分钟你被换下。回俱乐部后连踢三场首发，国家队的事再没人问。" }; } }
      ]
    },
    {
      id: "nat_hurt", title: "伤了也去报到", icon: "🩼", weight: 60, repeat: 2,
      when: function (s) { return s.caps >= 10; },
      desc: "脚踝还肿着，队医说得再养两周。国家队那边说，这期是大赛前最后一练。",
      options: [
        { label: "打封闭过去", hint: "国家队履历+，球技有风险", odds: ["熬过去了", "旧伤添新伤"],
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { caps: 5, fame: 12, guanxi: 8,
                  text: "你打了三针封闭，两场都踢满。回俱乐部那天走路还一瘸一拐，可大赛名单上有你的名字。" }
              : { ovr: -4, caps: 2, roleDelta: -1,
                  text: "第二场三十分钟你就被抬了下来。那只脚踝后来疼了整一年，一到阴天更狠。" };
          } },
        { label: "向国家队请假", hint: "伤养好了，这期名单没你",
          apply: function () { return { ovr: 2, guanxi: -10, fame: -6,
            text: "你在俱乐部养了两周。名单公布那天，你对着电视一个个看下去，没有你。" }; } }
      ]
    },
    {
      id: "nat_camp", title: "四个月的封闭", icon: "🏕️", weight: 58,
      when: function (s) { return s.caps >= 5 && s.inChina; },
      desc: "足协定了大赛前封闭集训四个月，联赛也得让路。俱乐部教练在电话里问：「你到底是我的人，还是他们的人？」",
      options: [
        { label: "去报到", hint: "国家队履历+，队内位置不保",
          apply: function () { return { caps: 6, roleDelta: -2, fame: 8,
            text: "四个月打了十四场热身赛，对手大多你都没听过。回俱乐部那天，你的号码已经穿在别人身上。" }; } },
        { label: "编个理由留队", hint: "位置守住，国字号的门关一半",
          apply: function () { return { roleDelta: 1, guanxi: -12, fame: -8,
            text: "你交了一份体检报告。那一年的国家队名单里再没你，一直等到换帅。" }; } }
      ]
    },
    {
      id: "nat_bus", title: "机场出口那条路", icon: "🚌", weight: 56, repeat: 2,
      when: function (s) { return s.caps >= 8; },
      desc: "又输了一场不该输的。凌晨落地，出口两侧站满了人，有举着横幅的，也有什么都不做只是看着的。",
      options: [
        { label: "摘下耳机走过去", hint: "声望有涨有跌",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { fame: 12, ovr: 1,
                  text: "你走得很慢，始终没低头。一个孩子隔着栏杆递过来一张纸，上面画着一座球场。" }
              : { fame: -10,
                  text: "有人骂了一句很难听的。你停下脚步看了他两秒，那两秒后来被转了三百万次。" };
          } },
        { label: "随大巴走侧门", hint: "声望-，心里清净",
          apply: function () { return { fame: -6, ovr: 1,
            text: "俱乐部的车停在侧门。你在车上睡了四十分钟，那半个月里就这一觉最沉。" }; } }
      ]
    },
    {
      id: "nat_kid", title: "第一排的那件球衣", icon: "👕", weight: 54,
      when: function (s) { return s.caps >= 15 && s.fame >= 35; },
      desc: "热身时你看见第一排坐着个孩子，穿着国家队球衣，背后印着你的号码和名字。",
      options: [
        { label: "赛后球衣送他", hint: "声望+",
          apply: function () { return { fame: 15, ovr: 1,
            text: "他哭了。他爸妈在旁边不停地道谢。那件球衣，是那个赛季你唯一没能留下的。" }; } },
        { label: "把这事记住", hint: "球技+3",
          apply: function () { return { ovr: 3,
            text: "从那以后，你在国家队的每一场都跑到抽筋。为什么，你从没跟人讲过。" }; } }
      ]
    },
    {
      id: "nat_quit", title: "告别国家队", icon: "🕊️", weight: 60, stage: "vet",
      when: function (s) { return s.caps >= 20 && s.age >= 32; },
      desc: "新一期名单上还有你的名字，可你清楚那个节奏已经跟不上了。训练里年轻人从你身边过去，一次快过一次。",
      options: [
        { label: "踢完这届再说", hint: "国字号履历+，身体扛不住",
          apply: function () { return { caps: 6, fame: 10, ovr: -2,
            text: "你又撑了一年。最后一场客场输了，你踢满九十分钟，赛后在中圈站了很久。" }; } },
        { label: "发个声明", hint: "把位置让出去，声望+",
          apply: function () { return { fame: 14, guanxi: 6, ovr: 1,
            text: "你写了三百来字，最后一句是「这件球衣我穿了很多年，该换个人穿了」。那条微博底下十万条评论。" }; } }
      ]
    },

    /* ==================== 球场以外的那一半 ====================

       用户的原话：「阿婆主可以加入谈恋爱 结婚 孩子之类的各种内容
       （cos 梅西青梅竹马、罗哥女朋友、恩佐、哈兰德什么的），
       虽然感觉怪怪的但很有乐子」。

       所以第一条给的是三种活人都见过的开头：从小一起长大的那个、
       队里天天见面的那个、镜头那头的那个 —— 分别对着梅西、恩佐那一挂，
       和 C 罗那一挂。选哪个只决定后面文案里怎么称呼这个人（S.life.partner
       的 label），不改任何数值：这条线是用来给一段生涯添上球场以外那一半的，
       不是又一条要算收益的加成路线。

       状态机就三级：在一起 → 结婚 → 孩子，卡在 snap 的 hasPartner /
       partnerYears / married / kids 上。分手会把前两级一起清掉
       （见 sim.js applyResult 里的 res.split），所以「重新开始」这件事
       在这套数据里是天然成立的。

       钱那一头要留神：事件里的支出会按身家放大（applyResult 里那一段），
       所以离婚那条写 -300 到了三十岁真的会掏走一大笔 —— 这是有意的。 */
    {
      id: "love_first", title: "有人在等你回去", icon: "💬", weight: 55,
      when: function (s) { return !s.hasPartner; },
      desc: "训练完手机上有三条消息，来自三个不同的人。你在更衣室门口站着看了很久，没有一条跟球有关。",
      options: [
        { label: "老家从小一起踢球的那个", hint: "打小一块长大",
          apply: function () { return { partner: "打小一起长大", ovr: 1, guanxi: 4,
            text: "你们八岁就认识，那会儿她比你还敢往人堆里扎。她说这些年你的比赛她都在看，一场没落下。" }; } },
        { label: "队里那位康复师", hint: "每天都能见到的人",
          apply: function () { return { partner: "队里的理疗师", ovr: 2,
            text: "你的脚踝她处理了两年，每一处旧伤她都清楚。头一回单独吃饭，她开口第一句是「今天别喝冰的」。" }; } },
        { label: "评论区那个总在的", hint: "屏幕那一端的人",
          apply: function () { return { partner: "屏幕另一端的人", fame: 10, money: -20,
            text: "她做美食账号，粉丝比你还多。见面那天她把手机扣在桌上，说今天不拍。" }; } },
        { label: "眼下只想踢球", hint: "球技+3",
          apply: function () { return { ovr: 3,
            text: "三条消息你一条没回。那年冬训全队数你跑得最多，教练在总结会上专门提了你。" }; } }
      ]
    },
    {
      id: "love_late", title: "三十岁这年", icon: "🍵", weight: 70,
      when: function (s) { return !s.hasPartner && s.age >= 29; },
      desc: "又一个冬歇，家里给安排了一顿饭。对方是牙医，坐下头一句就问「你们踢球的膝盖是不是都不太行」。",
      options: [
        { label: "见一见", hint: "身边有人了",
          apply: function () { return { partner: "那个牙科医生", ovr: 1, money: -30,
            text: "第二次见面，她把你以前的片子翻了一遍，说这不在她科里，但她认识人。你笑了好一阵。" }; } },
        { label: "还是不必了", hint: "球技+2",
          apply: function () { return { ovr: 2,
            text: "你说这几年东奔西跑，怕耽误人家。回去路上下起雪，你一个人走了两站路。" }; } }
      ]
    },
    {
      id: "love_online", title: "那场直播", icon: "📱", weight: 70,
      when: function (s) { return !s.hasPartner && s.fame >= 45; },
      desc: "一个粉丝上百万的主播在直播里说你是她的偶像。第二天她的助理就加了你经纪人。",
      options: [
        { label: "见个面", hint: "声望大涨，也会有别的东西跟着来",
          apply: function () { return { partner: "那个做直播的", fame: 22, money: 120, ovr: -1,
            text: "你俩的合照第二天冲到热搜第七。评论里一半在祝福，一半在算她那些粉丝值多少钱。" }; } },
        { label: "让经纪人推掉", hint: "清静，声望-",
          apply: function () { return { fame: -5, ovr: 2,
            text: "经纪人说这种流量不捡白不捡。你说你要的不是这个。" }; } }
      ]
    },
    {
      id: "love_longdistance", title: "隔着的那几个小时", icon: "🕰️", weight: 52, repeat: 2,
      when: function (s) { return s.hasPartner && !s.inChina; },
      desc: "你这边是训练完的下午，她那边凌晨三点。这个月你们一共通了四次话，最长的一回十一分钟。",
      options: [
        { label: "让她搬过来", hint: "掏钱，两边都安稳",
          apply: function () { return { money: -80, ovr: 2, guanxi: 5,
            text: "她把那边的工作辞了。头半年在这座城市她一个人都不认识，每天等你训练完回来。" }; } },
        { label: "先这样，等赛季完", hint: "球技+2，感情有风险", odds: ["没散", "散了"],
          apply: function (s, rng) {
            return hit(rng, .55)
              ? { ovr: 2, text: "那个赛季你们熬过去了。她后来说，那半年你的比赛重播她一场没落。" }
              : { split: true, ovr: -2, fame: -4,
                  text: "最后一通电话里她说「不是不理解，是真的累了」。挂了之后你在阳台上站到天亮。" };
          } }
      ]
    },
    {
      /* 求婚和下面那条「第一个孩子」的权重给到 130，是照 cn_bone（骨龄检测，
         权重 400）那个道理来的：它们不是背景噪音，是上一步选择的下文。
         按常规权重实测下来，能一路走到「结了婚 + 有孩子」的只有 0.5% ——
         那等于这条线上大半的事件（二胎、夜里三点、孩子想踢球、离婚）
         都是死代码。它们的 when 卡得很死（要有伴侣、够年头、还没结婚），
         平时根本不进池子，所以抬权重不会挤掉别的事件。 */
      id: "love_propose", title: "那枚戒指", icon: "💍", weight: 130,
      // 在一起两年就够了，不是三年：一段生涯里的事件总数是有限的
      // （二十个赛季大约十几件事），门槛写三年的话，实测结婚的中位年龄
      // 落在 31 岁，后面的孩子线就没有几年可走了。
      when: function (s) { return s.hasPartner && !s.married && s.partnerYears >= 2; },
      desc: "在一起几年了，两边家里都在催。冬歇只有十九天，真要办婚礼，蜜月就得砍掉。",
      options: [
        { label: "求婚，冬歇就办", hint: "成家，花钱，心气顺",
          apply: function () { return { marry: true, money: -150, ovr: 2, fame: 12,
            text: "婚礼在老家办，摆了三十几桌。来了七个队友，教练发了条语音，说别耽误一月八号集训。" }; } },
        { label: "等退役再讲", hint: "球技+2，但这话说了好几年了",
          apply: function () { return { ovr: 2,
            text: "你说等这份合同踢完。她说好。「等这份合同踢完」这句话，你后来又说两回。" }; } }
      ]
    },
    {
      /* 结婚之后由 applyResult 直接排进必出队列（见 sim.js 的 res.marry），
         所以权重其实用不上，留着是为了「先不要」之后还能再问一次。
         repeat: 2 配上 kids === 0 这道 when：选了要孩子的人不会再被问，
         选了「先不要」的人过几年还会再碰上一次。 */
      id: "love_kid_first", title: "老大出生", icon: "🍼", weight: 130, repeat: 2,
      when: function (s) { return s.married && s.kids === 0; },
      desc: "预产期在赛季中段，正撞上三个连续客场。俱乐部说可以特批你回去。",
      options: [
        { label: "马上赶回去", hint: "少踢一场，但你在她身边",
          apply: function () { return { kid: true, roleDelta: -1, fame: 8, ovr: 1,
            text: "你落地时孩子已经出生四十分钟。护士抱过来，你两只手一直抖，不敢使力。" }; } },
        { label: "踢完再回", hint: "队内位置+，这件事会记很多年",
          apply: function () { return { kid: true, roleDelta: 1, ovr: -1, guanxi: 5,
            text: "那场你踢满九十分钟，还送了一次助攻。视频里她没生气，只是很累。这事她后来说过一次，只一次。" }; } },
        { label: "这两年先缓一缓", hint: "球技+3，这事以后再说",
          apply: function () { return { ovr: 3,
            text: "你说等这份合同结束。她把体检报告收进抽屉，那抽屉后来再没打开。" }; } }
      ]
    },
    {
      id: "love_kid_night", title: "凌晨三点", icon: "🌙", weight: 50, repeat: 2,
      when: function (s) { return s.kids >= 1; },
      desc: "孩子六个月，一晚醒三回。第二天有比赛，队医说你深度睡眠只剩两个多小时。",
      options: [
        { label: "请个阿姨", hint: "花点钱，睡得踏实",
          apply: function () { return { money: -60, ovr: 2,
            text: "那半年你每天睡够八小时。有人说你这是花钱买觉，你说这辈子没花得这么值过。" }; } },
        { label: "自己顶", hint: "球技-，但那几个月你都在",
          apply: function () { return { ovr: -3, fame: 5,
            text: "有一场你在替补席上睡着了，被队友拍醒。那个赛季是你出场以来数据最难看的一年。" }; } }
      ]
    },
    {
      id: "love_kid_second", title: "第二个", icon: "👶", weight: 46,
      when: function (s) { return s.married && s.kids >= 1 && s.age >= 28; },
      desc: "老大四岁了，家里问要不要再添一个。你合同还剩两年，下一站在哪儿没人说得准。",
      options: [
        { label: "再要一个", hint: "家里又添一个",
          apply: function () { return { kid: true, money: -50, fame: 6, ovr: 1,
            text: "老二出生那天你在客场。回家时老大趴在婴儿床边不肯挪，说这是他的。" }; } },
        { label: "等安顿好再说", hint: "球技+2",
          apply: function () { return { ovr: 2,
            text: "你说等合同定了再说。那份合同签完时，你们已经搬过两回家。" }; } }
      ]
    },
    {
      id: "love_kid_watch", title: "看台上的两个", icon: "🎟️", weight: 48,
      when: function (s) { return s.kids >= 1; },
      desc: "孩子头一回来现场看你踢球。开场十分钟就睡着了，醒来只问一句「什么时候能吃薯条」。",
      options: [
        { label: "赛后带他下去踩草皮", hint: "声望+，球技+",
          apply: function () { return { fame: 10, ovr: 2,
            text: "他在中圈跑了两圈就摔了，爬起来接着跑。那张照片一直是你手机锁屏，没换过。" }; } },
        { label: "先让他回家睡", hint: "球技+2",
          apply: function () { return { ovr: 2,
            text: "他在车上睡着了，手里还捏着那张票。那张票后来夹进了家里的相册。" }; } }
      ]
    },
    {
      id: "love_kid_ball", title: "儿子也想踢", icon: "⚽", weight: 50, stage: "vet",
      when: function (s) { return s.kids >= 1 && s.age >= 33; },
      desc: "孩子说想进梯队。那条路上有多少人走不到头，没人比你更清楚——你自己就是从那儿爬上来的。",
      options: [
        { label: "送他过去", hint: "声望+，你知道自己在做什么",
          apply: function () { return { fame: 12, ovr: 1, money: -40,
            text: "报名表是你填的，教练那一栏写的是你的名字。他在队里头一回被换下时哭了，你在车里等着，没下车。" }; } },
        { label: "先让他把书念完", hint: "球技+2",
          apply: function () { return { ovr: 2, clean: 4,
            text: "你跟他说，先把书读完，真喜欢什么时候都不晚。这话当年也有人对你讲过，你没听。" }; } }
      ]
    },
    {
      id: "love_inlaw", title: "岳父的来意", icon: "🏠", weight: 44,
      when: function (s) { return s.married; },
      desc: "过年回去吃饭，岳父绕了半天才说到正题：老家的房子得换，弟弟结婚也缺一笔。",
      options: [
        { label: "掏钱", hint: "花一大笔，交情+",
          apply: function () { return { money: -220, guanxi: 10, ovr: 1,
            text: "钱到账当天他就发了朋友圈，配图是新房钥匙。你媳妇一句没说，晚上多给你盛了碗汤。" }; } },
        { label: "把话说清楚", hint: "省了钱，家里几年不痛快",
          apply: function () { return { ovr: 2, guanxi: -10, fame: -4,
            text: "你把这些年的账一笔笔摆出来。那顿饭之后谁都没再开口，电视一直开着。" }; } }
      ]
    },
    {
      id: "love_paparazzi", title: "门口那些人", icon: "📷", weight: 46, repeat: 2,
      when: function (s) { return s.hasPartner && s.fame >= 50; },
      desc: "有人在你家小区门口蹲了三天。照片发出来时，配的文字跟画面半点关系都没有。",
      options: [
        { label: "发封律师函", hint: "花钱，声望+",
          apply: function () { return { money: -60, fame: 10, clean: 5,
            text: "对方删了帖也道了歉。三个月后另一个账号发了同样的图，你才明白这事没个头。" }; } },
        { label: "带她搬个地方", hint: "花点钱，落个清静",
          apply: function () { return { money: -180, ovr: 2,
            text: "新家搬到了城郊，路上多花四十分钟。她说这四十分钟换来的，是自己能下楼扔个垃圾。" }; } }
      ]
    },
    {
      id: "love_move", title: "她那份工作", icon: "✈️", weight: 48,
      when: function (s) { return s.hasPartner && s.partnerYears >= 2; },
      desc: "你这边在谈新合同，她那边刚升职。两座城市隔着两千公里，或者一整个海。",
      options: [
        { label: "让她一起走", hint: "你这条路顺了，她那条断了",
          apply: function () { return { ovr: 2, roleDelta: 1,
            text: "她把工作辞了，跟着你搬过来。第二年在这边从头做起，还是从助理干起。这事你们再没聊过。" }; } },
        { label: "你留下来", hint: "位置不保，家里稳",
          apply: function () { return { roleDelta: -2, ovr: 1, guanxi: 6,
            text: "你续了一份不算漂亮的合同，图的就是不走。那年出场时间少了一半，可每天都能回家吃饭。" }; } },
        { label: "各奔各的", hint: "50% 撑住了 / 50% 就这么散了",
          apply: function (s, rng) {
            return hit(rng, .5)
              ? { ovr: 2, fame: 4, text: "你们的两年是靠航班表撑过来的。她说这样也不错，谁都没停下。" }
              : { split: true, ovr: -2, money: -60,
                  text: "分开是她先开的口，说得很平淡。东西分两趟搬走，第二趟你不在家。" };
          } }
      ]
    },
    {
      id: "love_anniv", title: "纪念日撞上客场", icon: "🎂", weight: 44, repeat: 2,
      when: function (s) { return s.married; },
      desc: "结婚纪念日碰上客场。上一次撞上是三年前，那回你也不在。",
      options: [
        { label: "让队医报个轻伤", hint: "在家，队内位置不保",
          apply: function () { return { roleDelta: -1, ovr: 1, guanxi: 5,
            text: "你在家做了顿饭，还糊了。她说这是这些年过得最好的一个纪念日。" }; } },
        { label: "照常去", hint: "队内位置+，回来补",
          apply: function () { return { roleDelta: 1, ovr: 1,
            text: "你在酒店订了花，卡片是队里翻译代写的。花送到时她正在加班。" }; } }
      ]
    },
    {
      id: "love_split", title: "话说不下去了", icon: "🥀", weight: 42,
      when: function (s) { return s.hasPartner && s.partnerYears >= 4; },
      desc: "这半年你们几乎没红过脸，因为已经没什么好说的。她把话挑明那天，你正收拾东西去队里报到。",
      options: [
        { label: "试着修补一下", hint: "50% 补回来了 / 50% 拖着更难堪",
          apply: function (s, rng) {
            return hit(rng, .45)
              ? { ovr: 2, guanxi: 5,
                  text: "你们去做了几次咨询，还一起出去住了两周。回来后她说，那两周是这几年最像样的日子。" }
              : { split: true, ovr: -3, money: -300, fame: -6,
                  text: "拖了一年半，最后还是签了字。分财产那天你迟到了，因为队里加练。" };
          } },
        { label: "好聚好散", hint: "掏一笔，各走各路",
          apply: function () { return { split: true, money: -260, ovr: -1, fame: 4,
            text: "办手续前你们一起吃了顿饭。她说以后你的比赛她还会看，你说好。" }; } }
      ]
    },
    {
      id: "love_backhome", title: "退役之后做什么", icon: "🛋️", weight: 44, stage: "vet",
      when: function (s) { return s.hasPartner && s.age >= 34; },
      desc: "她头一回认真问你退役后想做什么。你才发现，从十二岁起你就没想过这事。",
      options: [
        { label: "去考个教练证", hint: "退役后有去处",
          apply: function () { return { coachCert: true, ovr: -1, money: -40,
            text: "你趁着赛季空当去上课。考试那天紧张得跟十六岁那年的选拔赛一样。" }; } },
        { label: "先把这赛季踢完", hint: "球技+3",
          apply: function () { return { ovr: 3,
            text: "你说等踢不动了自然就清楚。她没再追问。这问题后来是某个夜里你自己想起来的。" }; } }
      ]
    },
    /* ================= 球场以外 · 五条线（2026-08-20） =================

       用户要「球场以外做得更多」。原来那一栏只有伴侣、孩子、分开过几次，
       一段二十年的生涯在上面只占三格。这一批补的是另外五条：
       父母、钱的去向、一起练过的那几个、身体留下的账、退役之后。

       写法上跟 love_* 那组一条道：**不开新系统**。每条事件只是往 S.life 里
       写一句话（res.home / res.spend / res.mate / res.after），结算页读出来。
       没有好感度、没有面板、没有养成 —— 数值影响也压得很轻，
       免得「给家里盖房」变成一条必点的加成路线。

       整组**不标 cn**。理由跟 nat_* 那组一样：标了的话留洋的人一条都碰不上，
       而父母、发小、身体这几件事恰恰是出了国更要紧的。
       ================================================================= */

    /* ---------------- 父母 ---------------- */
    {
      id: "fam_pay_youth", title: "这一季的行头", icon: "👟", weight: 56, stage: "kid",
      desc: "队里统一订球鞋和护腿板，一套一千二。你妈在电话那头停了一下，说买。",
      options: [
        { label: "让家里去买", hint: "家里又多掏一笔",
          apply: function () { return { home: { out: 1.2 }, ovr: 1,
            text: "鞋是你自己去取的。回来一路把盒子抱在怀里，舍不得先在土场上穿。" }; } },
        { label: "说不用，还穿旧的", hint: "球技-1，这笔省下了",
          apply: function () { return { ovr: -1, guanxi: 2,
            text: "旧鞋的钉子已经磨平，雨天在禁区里摔过两回。这事你没跟家里说。" }; } }
      ]
    },
    {
      id: "fam_first_back", title: "头一笔工资", icon: "🧧", weight: 60,
      when: function (s) { return s.age >= 18 && s.money >= 30 && !s.homeBack; },
      desc: "第一份职业合同的工资到账了。你盯着那串数字看了很久——比你爸干一年还多。",
      options: [
        { label: "全寄回家里", hint: "家里那笔账开始还了",
          apply: function (s) { var m = Math.max(10, Math.round(s.money * .4));
            return { money: -m, home: { back: m }, fame: 4,
            text: "你妈第二天打电话来，说钱收到了，让你别乱花。后来你才晓得，那笔钱她一分没动，存成了定期。" }; } },
        { label: "自己留一半", hint: "两头都照应着",
          apply: function (s) { var m = Math.max(5, Math.round(s.money * .2));
            return { money: -m, home: { back: m },
            text: "你给自己留了一半。那年过年回家，看见电视换了新的，冰箱还是那个。" }; } },
        { label: "先自己存着", hint: "钱没动",
          apply: function () { return { money: 5,
            text: "你想等有更大一笔再说。这个「等」字，一等又是好几年。" }; } }
      ]
    },
    {
      id: "fam_house", title: "老家那栋楼", icon: "🏠", weight: 50,
      when: function (s) { return s.age >= 23 && s.money >= 300; },
      desc: "你爸妈还住着你出生时的那栋楼，六层，没电梯，你妈上下楼一趟要歇两回。",
      options: [
        { label: "在老家买套带电梯的", hint: "掏一笔，这条线上最实在的一步",
          apply: function () { return { money: -260, home: { back: 260, tag: "给爸妈换了套电梯房" },
            fame: 6, spend: { w: "给爸妈置办房子", m: 260 },
            text: "搬家那天你在客场。你妈拍了张照片发过来，人站在新阳台上，背后是你小时候踢球的那片空地。" }; } },
        { label: "把老房子重装一遍", hint: "省下一点，他们住惯了",
          apply: function () { return { money: -60, home: { back: 60, tag: "把老宅子翻新了" },
            spend: { w: "翻新老宅", m: 60 },
            text: "你妈死活不搬，说住惯了，邻居都熟。你顺手把楼道的灯也修了。" }; } },
        { label: "再缓一缓", hint: "钱没动",
          apply: function () { return {
            text: "你说下一份合同签了就办。你爸在电话那头说好，家里什么都不缺。" }; } }
      ]
    },
    {
      id: "fam_bring", title: "接到身边住", icon: "🧳", weight: 44,
      /* 原来还卡着 seasonsAtClub >= 2，实测只剩 0.4% 的生涯够得着 ——
         「在一支队待满两年」对转会勤的人是个永远够不到的门槛，
         而那种人恰恰更该被问「要不要把爸妈接过来」。去掉。 */
      when: function (s) { return s.age >= 25 && s.homeBack > 0; },
      desc: "你在这座城市算是站稳了。有天你妈说想来看看你住的地方——她还没见过。",
      options: [
        { label: "接来一起住", hint: "家里那条线办妥了",
          apply: function () { return { home: { tag: "把爸妈接到身边" }, money: -30,
            text: "他们住不惯，头三个月老念叨要回去。到第四个月，你妈跟小区里的人跳上了广场舞，就不提了。" }; } },
        { label: "让他们来住些日子", hint: "没什么变化",
          apply: function () { return { money: -8,
            text: "住了二十天。走那天你送到机场，你爸在安检口回头看了一眼，摆了摆手就进去了。" }; } }
      ]
    },
    {
      id: "fam_ill", title: "凌晨那通电话", icon: "📞", weight: 40,
      when: function (s) { return s.age >= 29; },
      desc: "凌晨两点，你姑打来电话。你爸住院了，不算大事，但得动个手术。明天有比赛。",
      options: [
        { label: "当晚赶回去", hint: "少一场，人到了",
          apply: function () { return { roleDelta: -1, money: -20, home: { back: 20 },
            text: "你赶到时手术已经结束。你爸醒来第一句问比赛怎么办，第二句是让你赶紧回去。" }; } },
        { label: "先汇钱，赛后回", hint: "队内位置不受影响",
          apply: function () { return { money: -30, home: { back: 30 }, ovr: -1,
            text: "那场你踢得魂不守舍。赛后从球场直接去了机场，球鞋还在包里没换下来。" }; } }
      ]
    },

    /* ---------------- 钱去哪儿了 ---------------- */
    {
      id: "spend_house", title: "自己买的第一套房", icon: "🔑", weight: 52,
      when: function (s) { return s.age >= 22 && s.money >= 400 && s.spentCount < 3; },
      desc: "中介带你看过三套。站在客厅当中，你头一回觉得这些年挣的钱能变成一件实实在在的东西。",
      options: [
        { label: "买在踢球那座城", hint: "掏一笔，安个家",
          apply: function () { return { money: -350, spend: { w: "名下第一套房", m: 350 },
            text: "签完字你在空房子里坐了一会儿。一件家具都没有，说话都有回音。" }; } },
        { label: "在老家买", hint: "省一半，但你不常回去",
          apply: function () { return { money: -150, spend: { w: "在老家置房", m: 150 }, home: { back: 40 },
            text: "钥匙一直放在你妈那儿。那套房你一年住不上十天，可你知道它在那儿。" }; } },
        { label: "接着租", hint: "钱没动，人也松快",
          apply: function () { return { guanxi: 2,
            text: "你说下一站在哪儿都不清楚，买了也是空着。这话你说了好多年。" }; } }
      ]
    },
    {
      id: "spend_car", title: "更衣室外面的停车场", icon: "🚗", weight: 46,
      when: function (s) { return s.age >= 21 && s.money >= 150 && s.spentCount < 4; },
      desc: "队里几个同龄人都换了车。你还开着签第一份合同时买的那辆。",
      options: [
        { label: "换辆车", hint: "掏一笔，在那间更衣室里也算件事",
          apply: function () { return { money: -120, spend: { w: "换了台车", m: 120 }, fame: 4,
            text: "提车那天队友一路起哄。你后来算过，那笔钱够你爸妈过十年。" }; } },
        { label: "接着开", hint: "钱没花",
          apply: function () { return { guanxi: -2, fame: 5,
            text: "有人拍到你开着那辆旧车进基地，评论区吵了两天。你一个字没回。" }; } }
      ]
    },
    {
      id: "spend_relative", title: "老家那边来人了", icon: "🤝", weight: 48,
      when: function (s) { return s.age >= 24 && s.money >= 200; },
      desc: "你二叔带着人来看你，坐了一下午。临走才说正事：想借一笔钱做买卖。",
      options: [
        { label: "借给他", hint: "掏一笔，多半打水漂",
          apply: function (s, rnd) {
            var back = rnd() < .3;
            return { money: -80, spend: { w: back ? "借给二叔（已还）" : "借了二叔一笔", m: 80 },
              guanxi: 6,
              text: back
                ? "两年后他真还了，还多添了一点。这事在你们那儿被念叨了很久。"
                : "那笔钱谁都没再提。过年过节他照样来，只是不再坐一下午。" }; } },
        { label: "不借，给一些", hint: "花得少，话不好听",
          apply: function () { return { money: -15, spend: { w: "应付老家亲戚", m: 15 }, guanxi: -4,
            text: "他收下了，脸上看不出什么。你妈后来打电话，替你把话圆了半天。" }; } },
        { label: "一分不出", hint: "交情-",
          apply: function () { return { guanxi: -8, money: 10,
            text: "那年春节，你们这一支的亲戚走动少了。你妈说没事，其实有事。" }; } }
      ]
    },
    {
      id: "spend_biz", title: "有人上门拉你投钱", icon: "📈", weight: 44,
      when: function (s) { return s.age >= 26 && s.money >= 500; },
      desc: "一个熟人拿着方案上门——连锁餐厅，说球员干这个最合适，牌子现成的。",
      options: [
        { label: "投钱", hint: "碰个运气",
          apply: function (s, rnd) {
            var win = rnd() < .35;
            return { money: win ? 260 : -300,
              spend: { w: win ? "开餐馆（赚了）" : "开餐馆（赔了）", m: 300 },
              fame: win ? 8 : -4,
              text: win
                ? "一路开到四家，第三年整体转手。这是你除了踢球之外唯一赚到的钱。"
                : "第二年就撑不下去。清算时你才发现，账本自己一页没翻过。" }; } },
        { label: "只挂名不出钱", hint: "赚代言的钱，不担风险",
          apply: function () { return { money: 40, fame: 6,
            text: "你只让他们用了名字和照片。店开在哪儿、生意怎么样，你一回都没去看过。" }; } },
        { label: "不沾", hint: "球技+2",
          apply: function () { return { ovr: 1,
            text: "你说你除了踢球什么都不会。那人临走说了句「可惜」，你当没听见。" }; } }
      ]
    },

    /* ---------------- 一起练过的那几个 ---------------- */
    {
      id: "mate_cut", title: "少了一个名字", icon: "🚪", weight: 58, stage: "kid",
      desc: "早训点名，教练念到一半顿住，跳过了一个名字。那张床昨晚就空了。",
      options: [
        { label: "去送一程", hint: "记住这张脸",
          apply: function (s, rnd) { return {
            mate: { n: mateName(rnd), f: "十四岁那年被淘汰了" }, ovr: -1, guanxi: 3,
            text: "他爸开着面包车来接，行李就两个编织袋。上车前他说了句「你好好踢」，后来再无音讯。" }; } },
        { label: "装作没看见", hint: "球技+1",
          apply: function (s, rnd) { return {
            mate: { n: mateName(rnd), f: "青训没熬出头" }, ovr: 1,
            text: "那天的加练你比谁都拼。你心里明白，下一个被跳过的名字可能就是自己。" }; } }
      ]
    },
    {
      id: "mate_pro", title: "同一批出来的那个", icon: "🤜", weight: 50,
      when: function (s) { return s.age >= 20 && s.mateCount >= 1 && s.mateCount < 4; },
      desc: "赛前热身，你在对面认出一张脸——当年一个宿舍的，如今踢中甲，穿 27 号。",
      options: [
        { label: "赛后一块吃个饭", hint: "记住他后来去了哪",
          apply: function (s, rnd) { return {
            mate: { n: mateName(rnd), f: "一直在中甲混" }, guanxi: 4,
            text: "他说这些年换了五支队，现在这支拖了三个月工资。他还是老样子，吃饭特别快。" }; } },
        { label: "场上点头就行", hint: "球技+1",
          apply: function (s, rnd) { return {
            mate: { n: mateName(rnd), f: "在低级别联赛踢球" }, guanxi: 2,
            text: "你们碰了下拳。九十分钟里他铲了你两回，其中一回很狠。" }; } }
      ]
    },
    {
      id: "mate_gone", title: "转行了", icon: "📦", weight: 42,
      when: function (s) { return s.age >= 25 && s.mateCount >= 1; },
      desc: "有人在社交平台上找到你，说是当年一个队的。如今他在老家开健身房，发来一张合影。",
      options: [
        { label: "回一句", hint: "把这人记下来",
          apply: function (s, rnd) { return {
            mate: { n: mateName(rnd), f: "回老家开了家健身房" }, fame: 3,
            text: "照片上那些人你只认出四个。他说其余的几个也都不踢了，各干各的。" }; } },
        { label: "看了，没回", hint: "一切照旧",
          apply: function () { return {
            text: "你把那张照片点开，放大看了很久，最后还是划了过去。" }; } }
      ]
    },

    /* ---------------- 退役之后 ---------------- */
    {
      id: "after_plan", title: "退役以后", icon: "🧭", weight: 66, stage: "vet",
      /* 31 不是 33：stage vet 从 33 岁起，但真到 33 才问，很多人已经退役了 ——
         实测 33 岁那版只有 3.1% 的生涯被问到。这条得赶在人还踢得动的时候问。 */
      when: function (s) { return s.age >= 31; },
      desc: "队里的老教练问你退役后打算做什么。他说这事得早想，等踢不动了再琢磨就来不及了。",
      options: [
        { label: "留在足球这行", hint: "教练、球探、青训，挑哪条都行",
          apply: function (s) { return {
            after: s.ovr >= 78 ? "退役后进了教练班子" : "在青训营带小孩",
            coachCert: true, money: -30,
            text: "你说除了球场你哪儿都不熟。他笑了笑，说他当年也是这么说的。" }; } },
        { label: "去解说或做媒体", hint: "声望+",
          apply: function () { return { after: "退役后转行做解说", fame: 14,
            text: "头一回坐进解说间，你紧张得手心全是汗。同事说你术语太多，观众听不明白。" }; } },
        { label: "彻底走开", hint: "钱+，从此离开球场",
          apply: function () { return { after: "退役后没再踏进球场", money: 60, ovr: -1,
            text: "你说踢了二十多年，够了。后来有人在老家的菜市场碰见你，说你看着挺松快。" }; } }
      ]
    }
  ];

  // 点球三选一共用的判定，省得写三遍。
  /* 点球罚不罚得进，跟站上去的是谁有关系。
     现实里顶级射手的点球命中率八成五上下，普通球员七成，压力大的场合更低 ——
     这里的场合是「杯赛决赛补时最后一分钟」，所以整体压低一档：
     能力 45 的人五成出头，能力 90 的人八成。 */
  function penaltyOdds(s) {
    return odds(.5, [[s.ovr, 62, .008]], .38, .82);
  }
  function penaltyResult(rng, p) {
    return hit(rng, p == null ? .5 : p)
      ? { fame: 22, ovr: 2, mult: { cup: 3.5, cont: 2 }, text: "球进了。你冲向角旗区，什么声音都听不见，只看见一片张合的嘴。" }
      : { fame: -15, ovr: -2, text: "守门员判断对了方向。你在场内站着没动，站了很久，队友过来拍肩，你半点反应都没有。" };
  }


  /* 发小的名字。一段生涯最多撞上三四个，从这张表里随机取 —— 写死一个名字的话
     每局的发小都叫同一个人，那就不是「同一批练过的那几个」了。
     用的是引擎传进来的 rnd（事件的 apply 第二个参数），所以同一颗种子
     取到的还是同一批人，复现不受影响。 */
  var MATE_NAMES = [
    "王岩", "李皓", "张宇航", "陈辰", "刘阳", "赵鹏飞", "孙浩宇", "周宁远",
    "吴彤", "郑凯文", "冯超然", "高远航", "林滔", "何伟东", "许扬", "邓佳明"
  ];
  function mateName(rnd) {
    return MATE_NAMES[Math.floor(rnd() * MATE_NAMES.length)];
  }
  window.EVENTS = EVENTS;
  /* 给 shaper-events.js 里的新事件用：骰子、位置文案、队友名字。
     线上版 events.js 也是这么导出的；本地补上这一行，避免新事件层拿不到函数。 */
  window.EV_LIB = {
    hit: hit,
    byPos: byPos,
    mateName: function (rnd) { return mateName(rnd); }
  };
})();
