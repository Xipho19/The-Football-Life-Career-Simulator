/* 足一把-生涯模拟器 —— 纯逻辑层

   这一层不认识 DOM，也不碰 localStorage：它只管一件事 —— 给定一个状态 S
   和一次选择，把 S 推到下一步。浏览器、Node、Cloudflare Worker 三处跑的
   是同一份代码，因为服务端重放校验押的就是「同样的种子 + 同样的选择序列，
   跑出同样的一生」，两边只要有一行逻辑不一样，那句话就不成立了。

   所有随机都走 rnd()，rnd() 只依赖 S.rngState。别在这个文件里调 Math.random()。

   S 的所有权在这儿。game.js 通过 SIM.newState() / SIM.attach() 拿到同一个对象的
   引用，之后双方看到的是同一份状态。存档、渲染、动画都在 game.js 那边。 */
(function () {
  "use strict";

  var D = window.DATA, EVENTS = window.EVENTS;
  /* 存档版本。game.js 是「对不上就当没有存档」，所以每次改动会让同一个
     seed + choices 重放出不同结果时，这里必须跟着涨 —— 不涨的话进行中的那局
     会用新引擎接着往下跑，而服务端 finish 拿 seed + choices 重算出来的是另一段
     人生，那局会被判成伪造。
     2：国家队改成掷骰子入选、事件支出按身家放大、财富拆出三个字段。
     3：工资线抬到现实量级（封顶年薪从 259 万到 2455 万）、加了「下一世」的
        gen / legacy 两个字段。
     4：门将失球改成由零封推导；联赛升降级（S.leagueOf、赛季记录多了 leagueId）；
        决赛和关键战拆成逐段推进（S.period 让一期可以中途暂停、S.bigQ 排队）；
        一部分事件的概率改成跟面板挂钩。这些都会让同一个种子跑出不同的一生，
        所以版本必须涨 —— 不涨的话进行中的存档会用新引擎接着跑，年表会前后矛盾。 */
  // 6：国家队产出（natStats / rec.caps）、必出事件队列（forceQ）、感情线。
  //    这三样都往存档里加了字段，而且随机序列变了，老档接着跑会对不上。

  /* ==================== START_TALENT ====================

     天赋在哪一步掷。**只有虎扑 Shaper 版打开它**，主站和 Toy 一律 false。

     关着（主站 / Toy，老行为）：天赋在 12 岁选完青训路子之后掷（见 youth_path）。
     开着（Shaper）：天赋在 newState 里就掷好，并且把那一掷的原始
       uniform 值存进 S.talentRoll —— 开局屏要拿它显示「超过百分之几的同龄人」，
       玩家看广告可以换一颗种子重掷。

     为什么非得挪：重掷要能在**开局前**就把结果给玩家看。天赋原来是等选完梯队
     才掷的，那时候人已经在局里了，再重掷就等于读档重来。

     为什么是开关不是直接改：sim.js 三边共用同一份文件（浏览器 / Node /
     主站），直接改会让 SAVE_VER 跟着涨，而 game.js 的 loadSave() 是
     `if (s.ver !== SAVE_VER) return null` —— 主站和 Toy 上所有**进行中的生涯
     会当场作废**。用户 2026-09-09 拍板：只在 Shaper 上改，那两边一局都不能废。

     shaper/build.js 复制 sim.js 时把下面这行改成 true。 */
  var START_TALENT = true;

  /* 7：天赋改在开局掷，并多存一个 talentRoll。随机消耗顺序变了，
        存档结构也变了，所以要跟 6 分开。
     版本号跟着开关走：主站和 Toy 停在 6，老存档一份不废。
     两边的存储是隔离的（Shaper 是项目级隔离），两个版本号不会串。 */
  var SAVE_VER = START_TALENT ? 7 : 6;

  /* ==================== ROLL_TILT ====================

     掷骰加成和难度扣分。**只有虎扑 Shaper 版打开它**，主站和 Toy 一律 null ——
     关着时下面每个接入点都直接跳过：rnd() 的消耗、hint 上印的数、关键战赢面
     跟以前一格不差（replay-golden 证明）。

     开着时是 { diff, step, max, hideOdds, good }：
       最终成功率 = 原成功率 − diff + step × 这一下看了几条广告（最多 max 条）
     挪的永远是「好的那一边」：反腐那条掷中是「上通报」，加成加在没掷中那边。
     好坏照作弊码的办法认（见 rollSide）。往哪边挪就只在那一头夹 5% / 95%，
     原本就在界外的（比如 97% 的稳事）不往回拉。
     hideOdds：选项上一律不印百分比（用户 2026-10-22 定：扣了难度以后再印原来的数就是假的），
     加成只说「成功率 +10%」；没开时 hint 印的是真掷的那个数。

     不涨 SAVE_VER：存档结构只多一个 pending.boost，老档接着跑只是往后的骰子换了概率。

     shaper/build.js 复制 sim.js 时把下面这行换成虎扑版的数。 */
  var ROLL_TILT = {"diff":0.1,"step":0.1,"max":3,"hideOdds":false,"good":{"abr_clique#0":1}};

  /* ==================== BIG_KICK ====================

     关键战里「你的那一下」和点球大战交给玩家自己踢（计划 2.4 / 2.5）。
     **只有虎扑 Shaper 版打开它**，主站和 Toy 一律 null —— 关着时关键战还是
     中场选完一掷定音，rnd() 的消耗跟以前一格不差（replay-golden 证明）。

     开着时中场选完不掷骰子，你那一脚定胜负（用户 2026-10-22 定：小游戏不掺概率）：
       中场选择 → 球到你脚下（约 27% 的场次是拖进点球大战、你罚的那一个）→ 停在绿区就赢，停在外面就输
     这场有多难全折进绿区多宽：原来的赢面 p 越低，绿区越窄（换算见 kickWidth）。

     { sigma, perfect, perfectFame, pens, retry, again, wMin, wMax }
       sigma    「普通玩家停光标」的位置误差（占整条的比例，正态的标准差）。
                绿区按它定宽，让这样一个人停进绿区的机会正好等于原来的赢面 p。估的，上线后看埋点校准
       perfect  深绿（完美）占绿区的比例
       perfectFame  完美多给的名气底数
       pens     拖进点球大战的场次比例（原来赢 25% / 输 30%，合起来约 27%）；哪场拖进去按种子定，不吃随机数
       retry    一脚踢丢以后最多看几次视频重来
       again    输了能不能看视频再踢一次（每场一次）
       wMin / wMax  绿区最窄 / 最宽
     玩家那一下记进选择序列："perfect" / "hit" / "miss"；"0" 只给脚本：按 sigma 那个普通玩家模拟一脚。
     四种都照样吃一次 rnd()，选择序列和随机流对得上。
     事件里「场上那一下」的选项（虎扑版事件层给选项挂了 kick）也走同一个小游戏，见「事件里的小游戏」那一节。

     手感（streak，可选）：{ step, max } —— 小游戏连着踢成，下一脚的成功率（也就是绿区）多 step × 连中次数，
     最多算 max 次；一脚没成（就这样吧之后才算）清零。连中次数记在 S.kickStreak，跟着存档走。

     shaper/build.js 复制 sim.js 时把下面这行换成虎扑版的数。 */
  var BIG_KICK = {"sigma":0.075,"perfect":0.25,"perfectFame":6,"pens":0.27,"retry":3,"again":true,"wMin":0.008,"wMax":0.7,"opts":{"hold":{"dp":0.09,"edge":0,"mood":4},"push":{"dp":0.11,"edge":0.14,"mood":0},"run":{"dp":0.09,"edge":0.07,"mood":8}},"streak":{"step":0.03,"max":3}};

  /* ==================== LOW_ADS ====================

     情绪最低点的广告位（虎扑版计划 2.10）。**只有虎扑 Shaper 版打开它**，主站和 Toy 一律 null ——
     关着时下面每个接入点都跳过：青训被刷照旧直接结算、事件结果上不多记禁赛、遗产照旧封顶，
     rnd() 的消耗一格不差（replay-golden 证明）。

     开着时是 { youthRetry, rehab, appeal, banSeasonGames, moreOffer, legacyX2 }，每样都是玩家看完视频才调的口子：
       youthRetry      青训被刷（或熬到头没转正）不直接结算，先挂一个 youth_cut：choose("end") 收场，
                       youthRetry() 再试训一次 —— 这一年算留下了（熬到头的那种多给一年），一局一次
       rehab           战报里这几季受过伤：rehab() 把伤掉的能力还回这个比例（0.5 = 伤停减半），每张战报一次
       appeal          事件判了停赛 / 禁赛：appeal() 申诉，按场的停赛减这个比例（向上取整）；
                       按赛季的禁赛每季改成 banSeasonGames 场。每个事件结果一次
       moreOffer       转会窗：moreOffer() 再等一家报价（每个窗口一次）；没人要、只剩挂靴的时候，
                       从最低一档的国内队里给一份（不然「没人要」那一刻救不回来）
       legacyX2        下一世遗产翻倍：legacyX2(l) 每项乘 2，带 x2 记号；normLegacy 认这个记号，封顶跟着翻倍
     这些口子都不是「选择」，不记进 choices —— 跟掷骰加成（boostRoll）、输了再踢（bigAgain）一样，改的是状态本身，
     存档带着走。

     shaper/build.js 复制 sim.js 时把下面这行换成虎扑版的数。 */
  var LOW_ADS = {"youthRetry":true,"rehab":0.5,"appeal":0.5,"banSeasonGames":15,"moreOffer":true,"legacyX2":true};

  var S = null;               // 当前生涯状态，由 attach() / newState() 交进来

  /* 退役年龄。

     原来是硬卡 41 岁：不管你什么状态，四十岁那季踢完就结束。用户反馈
     「我 40 岁还有七十多能力值，低级别联赛还能踢嘛」—— 说得对，现实里
     布冯踢到 45（最后两年在意乙）、三浦知良五十多还在日丙，
     郑智 41 岁才退。所以现在**不按年龄赶人**：能不能接着踢，由
     pickOffers 说了算 —— 能力随年龄往下掉，pull 跟着掉，掉到最弱的队
     都看不上你（need-5，rep0 是 43）的那一年，就是没人要了。
     一段普通生涯照样三十七八岁结束，只有真踢得动的人才拖得到四十往上。

     AGE_STOP 不是设计上的退役年龄，是防死循环的兜底：pull 随年龄单调下降，
     正常局到不了这儿。作弊码是唯一的例外 —— 它的能力钉在 99，pull 永远
     够得着，光靠自然衰减能踢到六十出头，所以单给它一条 45 岁的线。 */
  var AGE_STOP = 55;
  var CHEAT_AGE_STOP = 45;

  var MODES = {
    long:    { seasons: 1, eventChance: .85 },
    normal:  { seasons: 2, eventChance: .95 },
    express: { seasons: 3, eventChance: 1 }
  };

  // 出身省份。ovr 是起步能力加成，money 是家底（万元），guanxi 是你爸妈认识多少人。
  // 数值刻意做成有得有失：新疆身体条件最好但人脉最差，北京反过来。
  // c1 是这个出身的主色，只用来决定球衣上印字的深浅；
  // 配色和版型都在 assets/jersey/<id>.webp 那张图里，代码不再画球衣。
  var ORIGINS = [
    { id: "ln", name: "辽宁",    desc: "足球之乡，从小有正经比赛踢", ovr: 3, money: 8, guanxi: 5,  c1: "#C8102E" },
    { id: "sd", name: "山东",    desc: "体校体系完整，一层层往上送", ovr: 2, money: 12, guanxi: 12, c1: "#F26522" },
    { id: "sh", name: "上海",    desc: "青训投入大，家里也供得起",   ovr: 2, money: 40, guanxi: 18, c1: "#0B4EA2" },
    { id: "bj", name: "北京",    desc: "青训机构扎堆，圈里熟人多",   ovr: 0, money: 35, guanxi: 28, c1: "#1B7A3E" },
    { id: "gd", name: "广东",    desc: "想出去看看的念头比别处早",   ovr: 1, money: 30, guanxi: 10, c1: "#E03A3E" },
    /* 这一档原来叫「河南河北」，两个省挤在一件球衣里。河北单拆出去之后
       这条就只说河南：人口第一大省、职业队却只有一支，「人多位置少」正是它。 */
    { id: "hn", name: "河南",    desc: "人多位置少，能冒头的都狠",  ovr: 4, money: 3,  guanxi: 2,  c1: "#2E7D32" },
    // 河北：环着京津，青训苗子从小就被两边挑走 —— 家门口没有出路，
    // 但离机会最近，所以人脉不低、能力起点不差，家底一般
    { id: "heb", name: "河北",   desc: "挨着京津，好苗子早早被挑走", ovr: 3, money: 7,  guanxi: 9,  c1: "#C0392B" },
    // 湖南：霸得蛮吃得苦是写在明面上的，但足球上既没有钱也没有人 ——
    // 全省长期只有一支职业队，路得自己一步步蹚
    { id: "hun", name: "湖南",   desc: "霸得蛮吃得苦，就是没人搭手", ovr: 4, money: 9,  guanxi: 3,  c1: "#1B4F72" },
    { id: "xj", name: "新疆",    desc: "身体条件天生高一截",         ovr: 5, money: 2,  guanxi: 0,  c1: "#1A6FB4" },
    { id: "js", name: "江浙",    desc: "踢球在这儿算不务正业",       ovr: 0, money: 50, guanxi: 14, c1: "#16A085" },
    // 巴蜀：球市是全国最热的那一档，看台能给你撑腰，但那股热闹只在看台上 ——
    // 往上走的通道又窄又少，家里也没人替你打电话。定位是「爱得最凶、路最靠自己」。
    { id: "sc", name: "巴蜀",    desc: "看台上全是人，路却得自己找",  ovr: 2, money: 18, guanxi: 6,  c1: "#7D3C98" }
  ];

  /* ==================== 团队（生涯内商城）====================

     这套东西是拿来解决一个具体问题的：钱到后期没用处。
     实测退役时余额中位数三千多万，而事件里最大的一笔支出也就几百万 ——
     二十岁那会儿的五十万是半条命，三十岁的五十万连一季工资的零头都不到，
     于是整条财富线在后半段自动失去意义。

     所以卖的不是一次性的道具，是**年费制的服务**：签下来之后每个赛季都扣钱，
     付不起就自动散伙。这样钱变成了持续支出，「挣得多」才第一次真的等于
     「过得好」，而不是只在结算页上多一个数字。

     四条自我约束：
       1. 只花这一世赚的钱，不跨世累积 —— 一旦能攒着传给下一世，
          结局的稀有度就开始贬值，而那是这套设计里最值钱的东西。
       2. 每一项都得能一句话说清效果，而且效果落在**已有的那几个机制**上
          （伤病概率、年龄衰减、报价数量、留洋门槛……），不新发明规则。
       3. 全买齐一季 440 万，比实测的巅峰年薪中位数（426 万）还高一点点 ——
          所以永远得挑，挑什么本身就是一次角色扮演：是保身体还是搏留洋。
       4. 效果都是温和的乘数，不做成「买了就无敌」。

     fee 的单位是万元/赛季。 */
  /* desc 是效果，一行放得下才行（卡片窄，超过十个字就折行，三张卡高度还会不齐）；
     note 是那个人的一句注脚，也压到一句话 —— 这一步要判断的是「这笔钱值不值」，
     读三行小字不帮忙。 */
  var STAFF = [
    { id: "rehab",  name: "私人康复师", fee: 60,
      desc: "伤病少三成",     note: "他只对你一个人负责。" },
    { id: "fitness", name: "体能教练",  fee: 50,
      desc: "衰减放缓两成",   note: "他只让你练不掉下去。" },
    { id: "analyst", name: "数据分析师", fee: 40,
      desc: "多一份报价",     note: "你的热图发到了三十家。" },
    { id: "agent",  name: "大牌经纪人", fee: 90,
      desc: "留洋门槛降一档", note: "他接得通那几个电话。" },
    { id: "nutrition", name: "营养师",  fee: 45,
      desc: "出场多 5%",      note: "连腊肉都被他收走了。" },
    { id: "pr",     name: "公关团队",   fee: 70,
      desc: "名气不退、黑料减半", note: "让旧新闻沉下去。" },
    { id: "lawyer", name: "税务律师",   fee: 55,
      desc: "罚款少三成",     note: "他看合同比你看战术板快。" },
    { id: "chef",   name: "私人厨师",   fee: 30,
      desc: "成长快一点",     note: "菜不好吃，你轻了四公斤。" }
  ];

  function staffById(id) {
    for (var i = 0; i < STAFF.length; i++) if (STAFF[i].id === id) return STAFF[i];
    return null;
  }
  function hasStaff(id) { return !!(S.staff && S.staff[id]); }

  /* 真实价钱 = 标价 × 身价倍率。

     为什么不用一口价：实测一口价只吃掉三成的钱 —— 人均总年费 1042 万，
     而退役余额中位数还有 2700 万，「后期钱没用处」这件事只解决了一小半。

     倍率跟着生涯最高年薪走，封顶四倍：
       没挣过钱的年轻人      1.0 倍（全队 440 万/季，请一两个人是真的要掂量）
       巅峰年薪 426 万（p50）1.6 倍
       巅峰年薪 1082 万（p90）2.5 倍
       巅峰年薪 2455 万（封顶）4.0 倍 —— 全队 1760 万/季，抵掉七成工资

     这不是为了罚有钱人，是现实本来如此：私人医疗团队、公关公司、大牌经纪人
     的报价从来是看客户是谁开的。而且它让「挣得多」第一次真的等于「过得好」——
     钱不再只是结算页上一个越滚越大的数字。

     用 peakAnnualWage 而不是当季工资：不然受伤那年薪水一降，全队跟着降价，
     第二年再涨回来，账面上会出现莫名其妙的波动。 */
  function staffMult() {
    return clamp(1 + (S.peakAnnualWage || 0) / 700, 1, 4);
  }
  function staffPrice(x) { return Math.round(x.fee * staffMult()); }
  function staffFee() {
    var sum = 0;
    for (var i = 0; i < STAFF.length; i++) if (hasStaff(STAFF[i].id)) sum += staffPrice(STAFF[i]);
    return sum;
  }

  /* 出身地够得着的俱乐部 —— 青训是就近选材，十六岁的孩子不会被扔到三千公里外。
     一支队算不算「附近」看的是同省、邻省或者一条铁路上，不是精确里程。
     新疆那一档本地没有职业队，列的是最近的几家：想踢球就得出疆，
     这条线本来就是这个味道。表里没提到的队 = 外地，青训名单里最多出现一家。 */
  var NEAR_TEAMS = {
    ln: ["cn-dl", "cn-hei", "cn-jin", "cn-jing", "cn-ji"],
    sd: ["cn-lu", "cn-jin", "cn-jing", "cn-zhong", "cn-huai", "cn-ji"],
    sh: ["cn-hu", "cn-qian", "cn-huai", "cn-jiang", "cn-min"],
    // 北京四面都是河北，河北那支队理所当然算「附近」
    bj: ["cn-jing", "cn-jin", "cn-zhong", "cn-lu", "cn-dl", "cn-ji"],
    gd: ["cn-yue", "cn-peng", "cn-min", "cn-xiang", "cn-yun"],
    hn: ["cn-zhong", "cn-jing", "cn-jin", "cn-lu", "cn-changan", "cn-huai", "cn-ji"],
    // 河北自己：本省一支，外加京津和几个邻省
    heb: ["cn-ji", "cn-jing", "cn-jin", "cn-lu", "cn-zhong", "cn-hei"],
    // 湖南出省的几个方向：湖北、江西、广东、广西（这里落在鹏城）
    hun: ["cn-xiang", "cn-jiang", "cn-gan", "cn-yue", "cn-peng"],
    xj: ["cn-changan", "cn-yun", "cn-zhong", "cn-rong"],
    js: ["cn-qian", "cn-hu", "cn-huai", "cn-gan", "cn-min"],
    // 沿着几条出川的路数：陕西、云南、湖北、湖南
    sc: ["cn-rong", "cn-changan", "cn-yun", "cn-jiang", "cn-xiang"]
  };

  /* 本省的那支队。你在北京长大，京城的梯队没理由不认识你 ——
     所以只要本省有职业队，它一定出现在那三家里，而且不受「档次」限制：
     外地大俱乐部要不要你得看家里的关系，本省的从小看着你踢。
     新疆本省没有职业队，这一档只能往外走，是故意留的缺口。 */
  var HOME_TEAMS = {
    ln: ["cn-dl"], sd: ["cn-lu"], sh: ["cn-hu"], bj: ["cn-jing"],
    gd: ["cn-yue", "cn-peng"], hn: ["cn-zhong"], xj: [], js: ["cn-qian"],
    sc: ["cn-rong"], heb: ["cn-ji"], hun: ["cn-xiang"]
  };

  function isNear(originId, teamId) {
    var list = NEAR_TEAMS[originId];
    return !!list && list.indexOf(teamId) >= 0;
  }
  function isHome(originId, teamId) {
    var list = HOME_TEAMS[originId];
    return !!list && list.indexOf(teamId) >= 0;
  }

  /* ==================== 工具 ==================== */

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  // mulberry32：状态是一个 uint32，每次调用往前推一格。
  // 存档只需要存这个数，读档后继续调用得到的序列和不中断时完全一致。
  function rnd() {
    S.rngState = (S.rngState + 0x6D2B79F5) >>> 0;
    var t = S.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rint(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
  function rpick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
  // 洗牌也走 rnd()，不然同一个种子的生涯会因为顺序不同而分叉
  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1)), t = arr[i];
      arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function rweight(arr, wf) {
    var total = 0, i;
    for (i = 0; i < arr.length; i++) total += Math.max(0, wf(arr[i]));
    if (total <= 0) return null;
    var r = rnd() * total, acc = 0;
    for (i = 0; i < arr.length; i++) {
      acc += Math.max(0, wf(arr[i]));
      if (r <= acc) return arr[i];
    }
    return arr[arr.length - 1];
  }
  function hashStr(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h;
  }

  function teamById(id) {
    for (var i = 0; i < D.TEAMS.length; i++) if (D.TEAMS[i].id === id) return D.TEAMS[i];
    return null;
  }
  function leagueById(id) {
    for (var i = 0; i < D.LEAGUES.length; i++) if (D.LEAGUES[i].id === id) return D.LEAGUES[i];
    return null;
  }
  function posById(id) {
    for (var i = 0; i < D.POSITIONS.length; i++) if (D.POSITIONS[i].id === id) return D.POSITIONS[i];
    return D.POSITIONS[0];
  }
  /* ==================== 升降级 ====================

     TEAMS 里的 league 是这支队「一开始」在哪个级别，不是它永远在哪个级别。
     以前没有这一层，于是英冠夺冠的第二年还在英冠 —— 年表上写着「英冠冠军」，
     下一行还是英冠，这是这套模拟里最显眼的一处不成立。

     只记差异：某支队在这一段生涯里换过级别，才在 S.leagueOf 上留一行。
     没换过的照读 t.league，所以老存档、没升降过的队一切照旧。
     升降的对象是**球队**不是玩家：你走了，那支队还留在它升上去的那个级别，
     赛季记录里也还是当年那个联赛名。 */
  var PROMOTE = { cl1: "csl", ch: "epl", seg: "liga", b2: "bund" };
  var DROP    = { csl: "cl1", epl: "ch",  liga: "seg", bund: "b2" };

  function leagueIdOf(t) {
    if (!t) return null;
    return (S && S.leagueOf && S.leagueOf[t.id]) || t.league;
  }
  function leagueOfTeam(t) { return t ? leagueById(leagueIdOf(t)) : null; }

  function curTeam() { return S.teamId ? teamById(S.teamId) : null; }
  function curLeague() { var t = curTeam(); return leagueOfTeam(t); }

  /* 心仪球队的保底：把它塞进一份已经挑好的名单里。

     两条规矩，都是为了别把「保底」做成「作弊」：
       · 只在它**本来就在合格池子里**（pool 里有它）时才塞 —— 门槛一分不放宽；
       · 塞的方式是顶掉名单最后一个，不是多加一个。名额数不变，
         而且这一步一格 rnd() 都不掷，所以同种子同选择的生涯照旧对得上，
         没选心仪球队的局连这个函数都不会进来。

     顶掉最后一个而不是第一个：前面那些位置往往是有讲究的（自家一线队排头、
     本省那一家必到），末位一般是随机凑数的那个。 */
  function pinDream(out, pool) {
    if (!S.dreamId || !out || !out.length) return out;
    for (var i = 0; i < out.length; i++) if (out[i].id === S.dreamId) return out;
    var d = null;
    for (var j = 0; j < pool.length; j++) if (pool[j].id === S.dreamId) { d = pool[j]; break; }
    if (!d) return out;
    out[out.length - 1] = d;
    return out;
  }
  function inChina() {
    // 青训期还没有球队，按选的路子算 —— 送出国那条不该再碰到
    // 「给教练凑节礼」这种只在国内成立的事
    if (S.phase === "youth") {
      var yt = teamById(S.youthTeamId);
      return !yt || leagueOfTeam(yt).cn;
    }
    var l = curLeague(); return !l || l.cn;
  }

  function fmtMoney(wan) {
    // 内部一律用「万元人民币」存，显示时才换算
    if (Math.abs(wan) >= 10000) return (wan / 10000).toFixed(1).replace(/\.0$/, "") + " 亿";
    return Math.round(wan) + " 万";
  }
  function fmtValue(eur) {
    if (eur >= 100000000) return (eur / 100000000).toFixed(2).replace(/0$/, "") + " 亿欧";
    if (eur >= 10000) return Math.round(eur / 10000) + " 万欧";
    return eur + " 欧";
  }
  function valueOf(ovr, age) {
    var t = D.VALUE_TABLE, i, base = t[0][1];
    for (i = 0; i < t.length; i++) {
      if (ovr <= t[i][0]) {
        if (i === 0) { base = t[0][1]; break; }
        var lo = t[i - 1], hi = t[i];
        base = lo[1] + (hi[1] - lo[1]) * (ovr - lo[0]) / (hi[0] - lo[0]);
        break;
      }
      base = t[i][1];
    }
    // 年龄折扣：28 岁以后每年打 88 折，34 岁以后更狠
    var mult = 1;
    if (age > 28) mult *= Math.pow(.88, age - 28);
    if (age > 33) mult *= Math.pow(.75, age - 33);
    if (age < 20) mult *= 1.15;              // 年轻有溢价
    return Math.max(20000, Math.round(base * mult / 10000) * 10000);
  }

  /* ==================== 状态创建 ==================== */

  /* ==================== 作弊码 ====================
     名字「胡雪儿」+ 出身山东 + 2 号球衣，三样同时对上才算，错一样就是普通一局。

     判定放在 newState 里、结果存进存档：服务端重放拿的是开局那会儿存下的
     同一份 identity，于是它算出来的 cheat 和浏览器这边一模一样 ——
     作弊局照样能过重放校验，不会被当成伪造请求打回。 */
  function isCheat(identity) {
    return String(identity.name || "").trim() === "胡雪儿"
      && !!identity.origin && identity.origin.id === "sd"
      && Number(identity.number) === 2;
  }

  // 作弊码开始往国外推的能力线。62 是「在荷甲葡超的中下游能坐稳主力」那个点，
  // 按能力线算是十九岁 —— 一个真被欧洲盯上的中国少年差不多就是这个年纪走。
  var CHEAT_ABROAD = 62;

  /* 作弊码：当下的能力能在哪一档球队坐稳主力。computeRole 里那支队的主力标准是
     48 + rep*7，还要 +2 才算真主力，把它反解出来就是这条。

     上限必须钉在 5：球队的 rep 最高就是 5，不钉的话 99 分算出来是 7，
     nextStep 里「能力超出所在球队两档就再推一次转会」那条判断永远成立 ——
     于是人从二十六岁起每一步都在转会，一个赛季都踢不上，生涯停在十二个赛季。
     踩过一次，别把 Math.min 拿掉。 */
  function cheatRepBar() { return Math.min(5, (S.ovr - 50) / 7); }

  /* ==================== 下一世 ====================

     结算页的「下一世」按钮：上一段生涯留一点东西给下一段。

     两条硬规矩：
       1. **只看上一世的档案，不累加。** 遗产是 legacyFrom(上一世的 profile)
          算出来的，不是「在上一份遗产上再加一点」。加上下面每一项的封顶，
          连着投十世也不会滚成一个 99 开局的怪物 —— 两三世就摸到顶，然后停在那儿。
       2. **不消耗 rnd()。** 遗产在 newState 里当常数用掉，一格随机都不掷，
          所以「同样的种子 + 同样的选择 + 同样的遗产 = 同一段人生」这句话照旧成立，
          服务端重放（server/replay.js）只要把遗产一起传进来就行。

     留下什么：能力底子、天赋、人脉、家底 —— 都是「投胎带来的」那一类。
     荣誉、国家队出场、名气一概不留：那些是上一个人的，不是这个人的。
     被终身禁足的那一世什么都留不下 —— 名字从纪录里抹掉了，遗产也一起抹掉。 */
  var LEGACY_CAP = { ovr: 5, talent: .15, guanxi: 12, money: 300 };

  function legacyFrom(p) {
    if (!p) return null;
    var gen = (p.gen || 1) + 1;
    if (p.banned) return { gen: gen, ovr: 0, talent: 0, guanxi: 0, money: 0 };
    return {
      gen: gen,
      // 巅峰能力 68 起步、每 5 分换 1 点开局能力，93 封顶
      ovr: clamp(Math.round((p.maxOvr - 68) / 5), 0, LEGACY_CAP.ovr),
      // 同一条线，换算成天赋系数（天赋本身的范围是 .7~1.48）
      talent: clamp(Math.round((p.maxOvr - 68) * .5) / 100, 0, LEGACY_CAP.talent),
      // 人脉留的是「你们家在这行认识人」，国家队履历和奖杯柜都算数
      guanxi: clamp(Math.round(p.caps / 5 + p.trophies * 1.5), 0, LEGACY_CAP.guanxi),
      // 继承退役余额的 0.5%，有结余至少留 1 万，封顶 300 万。
      money: p.money > 0 ? clamp(Math.round(p.money * .005), 1, LEGACY_CAP.money) : 0
    };
  }

  // 存档和 URL 里进来的遗产不可信，逐项夹回合法区间。null / 坏数据一律当第一世。
  function normLegacy(l) {
    if (!l || typeof l !== "object") return null;
    var gen = Math.round(Number(l.gen) || 0);
    if (!(gen >= 2)) return null;
    // 虎扑版看视频翻倍过的遗产（LOW_ADS.legacyX2）：封顶跟着翻倍。关着时 x2 记号不认
    var k = LOW_ADS && LOW_ADS.legacyX2 && l.x2 ? 2 : 1;
    var out = {
      gen: Math.min(gen, 999),
      ovr: clamp(Math.round(Number(l.ovr) || 0), 0, LEGACY_CAP.ovr * k),
      talent: clamp(Number(l.talent) || 0, 0, LEGACY_CAP.talent * k),
      guanxi: clamp(Math.round(Number(l.guanxi) || 0), 0, LEGACY_CAP.guanxi * k),
      money: clamp(Math.round(Number(l.money) || 0), 0, LEGACY_CAP.money * k)
    };
    if (k === 2) out.x2 = true;
    return out;
  }

  // 下一世遗产翻倍（LOW_ADS.legacyX2）：每项乘 2，带 x2 记号。关着时原样返回
  function legacyX2(l) {
    if (!LOW_ADS || !LOW_ADS.legacyX2 || !l || l.x2) return l;
    return { gen: l.gen, ovr: (l.ovr || 0) * 2, talent: Math.round((l.talent || 0) * 200) / 100,
      guanxi: (l.guanxi || 0) * 2, money: (l.money || 0) * 2, x2: true };
  }

  /* 开局掷天赋用的独立随机流。只有 START_TALENT 打开时才会走到。

     刻意**不消耗主流** S.rngState：newState 那一刻 S 还没赋值、rnd() 用不了
     是一方面；更要紧的是这样一来，开关开着和关着，开局那一刻的主随机流
     状态完全一样 —— 两套 golden 的差别就只来自「youth_path 那一掷没了」
     这一处，而不是从开局起整条错开。真出了对不上的时候，这个性质很值钱。

     算法跟 rnd() 是同一个 mulberry32，只是状态放在闭包里。 */
  function talentRng(seed) {
    var st = hashStr(String(seed) + "|talent");
    return function () {
      st = (st + 0x6D2B79F5) >>> 0;
      var t = st;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* 天赋公式。两个掷点（newState 和 youth_path）共用这一份，
     免得哪天调曲线只改了一边。

     r 是原始 uniform，**也就是百分位本身** —— talent 对 r 单调递增，
     所以「超过 73% 的同龄人」直接是 round(r * 100)，不用反解。
     pow(r, 1.7) 是刻意压低的曲线：大部分人天赋一般，这跟百分位的语感是对的。

     遗产里的天赋加在掷完之后、不参与那一掷：同一颗种子在第一世和第五世
     掷出来的是同一个底子，差的只是加成。 */
  function talentOf(r, legacy) {
    return 0.7 + Math.pow(r, 1.7) * 0.78 + (legacy ? legacy.talent : 0);
  }

  function newState(mode, identity, seed, legacy) {
    var origin = identity.origin;
    var lg = normLegacy(legacy);
    var st = {
      ver: SAVE_VER,
      seed: seed,
      rngState: hashStr(String(seed)),
      mode: mode,
      // 从 12 岁的青训期开始，走完四年才切成 "career"
      phase: "youth",
      step: 0,

      name: identity.name, number: identity.number,
      foot: identity.foot, pos: identity.pos, originId: origin.id,
      cheat: isCheat(identity),   // 见上面 isCheat 的注释

      /* 心仪球队。用户的原话是「作为尤文球迷就很难进尤文，低了进不去，
         高了又只有顶尖豪门」—— 说的不是门槛太高，是**抽签**：能力够得着
         尤文那一刻，池子里同档的队有十几家，尤文出不出现在报价单上全看运气。

         所以这个字段只做一件事：**保底出现**。凡是选队的地方（12 岁的青训
         路子、16 岁的第一份合同、每次转会报价），只要它本来就在合格池子里，
         就必定占一个名额，不用再抽。够不着的照样够不着 —— 能力线、联赛阶梯、
         送出国那笔钱，一个门槛都没动。

         存在 S 上而不是只读 identity：服务端重放（server/replay.js）拿的是
         开局存下的这一份，两边算出来的报价单才会一模一样。
         没选的那些局是 null，走的是和以前一格不差的老路。 */
      dreamId: identity.dreamId || null,

      /* 第几世 + 这一世带进来的遗产。gen 1 = 第一世，legacy 为 null。
         legacy 要留在 S 上而不是用完就扔：天赋是进青训那一步才掷的
         （见 choose 里的 academy 分支），那时候还要再用一次。 */
      gen: lg ? lg.gen : 1,
      legacy: lg,

      /* 开局年龄 16 → 12。用户的原话是「可不可以出一个从12岁开始，
         因为有很多人是12岁就退役了」—— 12 到 15 岁是青训期（phase "youth"），
         走完才进原来那套职业流程。

         起点能力跟着往下挪：原来 16 岁直接 42~47 起步，现在 12 岁从 23 上下
         开始，靠青训那四年自己长到原来那个位置。出身的加成折一半 ——
         十二岁的孩子之间，「辽宁的」和「北京的」差不出五分来，
         差距是后面四年练出来的。 */
      age: 12,
      ovr: clamp(24 + origin.ovr * .5 + (lg ? lg.ovr * .5 : 0), 18, 36),
      maxOvr: 0,
      // 天赋在 12 岁选青训路子那一步掷（原来在 16 岁进梯队时掷）
      talent: 1,
      guanxi: clamp(30 + origin.guanxi + (lg ? lg.guanxi : 0), 0, 100),
      clean: 80,
      fame: 5,
      /* money 是可支配余额（事件、商城、工资都往这上面加减），
         下面三个是只涨不跌的收入侧统计，跟余额是两回事：

           seasonWage      当季到手工资，只记当季
           peakAnnualWage  生涯最高的一季工资 —— 「顶薪先生」卡的是这个
           careerEarnings  生涯累计职业收入，不含花销和投资盈亏

         为什么不像建议稿那样把 money 改名叫 cash：改名要跟着动 events.js 里
         上百处 res.money、game.js 的展示、服务端重放和历史存档，而语义上
         money 本来就是余额，改名不带来任何新东西。拆出来的是原先根本没有的
         那三个数 —— 「最高年薪」以前只能拿累计余额倒推，那是错的：
         余额里混着签字费、罚款、投资亏损，跟合同金额不是一回事。 */
      money: origin.money + (lg ? lg.money : 0),
      seasonWage: 0,
      peakAnnualWage: 0,
      careerEarnings: 0,

      teamId: null,
      role: "sub",
      roleAdjust: 0,             // 事件造成的地位修正，每期衰减
      seasonsAtClub: 0,
      seasonsAbroad: 0,
      clubsPlayed: [],

      contractLeft: 0,           // 还剩几期合同
      /* 外租。loanFrom = 母队 id（租借期间 teamId 是租借目的地），
         租约到期就回母队再谈一次。

         这一套是为了填掉「进了豪门一线队反而废掉」那个坑：实测 16 岁从曼城
         青训升上一线队的孩子，16-19 岁地位一直是饮水机、场均出场 1.7 场，
         成长还要打对折（不上场就不进步），然后 20 岁前后被扫地出门 ——
         平均 20.5 岁离队。现实里俱乐部不是这么处理这批人的：把他们一茬茬
         租出去踢真正的比赛，长起来了再收回来。用户报的
         「22 岁合同到期，我能力值怎么可能到 78 留在曼城」说的就是这一段。 */
      loanFrom: null,
      lowSpell: 0,               // 连续几期出场太少
      banLeft: 0,             // 整赛季级别的禁赛（兴奋剂、假球、年龄造假）
      banGames: 0,            // 按场次算的停赛（红牌、纪律处罚），从下赛季出场里扣
      banned: false,             // 终身禁足
      lockAbroad: 0,             // 还有几期不能出国
      pendingMult: null,         // 本期夺冠概率倍率
      stagnate: false,

      /* 青训期（12 岁起）。youthTeamId 是 12 岁那步选的梯队（一支真球队），
         youthLog 是那几年的年表（时间线要画，赛季记录里没有它们），
         youthCut 记下被刷掉的那一年 —— 结局要按它分岔。 */
      youthTeamId: null,
      youthLog: [],
      youthCut: 0,

      caps: 0,
      /* 国家队的产出。用户报的原话：「国家队的比赛成绩出现得都很无痛，
         我都没感觉到自己有被国家队征召，国家队进球数助攻数好像也没有」——
         原来这一栏只有一个 caps 计数，穿上国字号球衣以后发生过什么，
         一个字都没有。现在跟俱乐部那套走同一个 q，只是效率打折
         （对手是日韩伊沙，不是中甲保级队），门将记零封。 */
      natStats: { goals: 0, assists: 0, cs: 0 },
      totals: { apps: 0, goals: 0, assists: 0, cs: 0, ga: 0 },
      seasons: [],
      trophies: [],              // {name, age, team}
      awards: [],                // {name, age}
      natRuns: [],               // 国家队的每届大赛 {age, comp, stage}
      /* 必出事件队列。有那么几件事不该交给随机池：第一次接到国家队的电话、
         第一次为国进球 —— 它们是一段生涯里的节点，撞不撞得上不该看运气。
         存的是事件 id，nextStep 每一步先看这里。
         注意它**不是**新的 pending 类型：取出来照样组装成 type "random"，
         所以 REPLAY.choiceKeys 和那十几个校验脚本一格都不用改。 */
      forceQ: [],

      /* 感情线。用户的原话：「阿婆主可以加入谈恋爱 结婚 孩子之类的各种内容
         （cos 梅西青梅竹马、罗哥女朋友、恩佐、哈兰德什么的），虽然感觉怪怪的
         但很有乐子」。

         结构刻意做得薄：伴侣只记一个标签（「青梅竹马」「队里的理疗师」这种）
         和在一起的年份，孩子只记出生时你多大。没有好感度、没有属性面板 ——
         这条线的作用是给一段生涯添上球场以外的那一半，不是再开一个养成系统。
         数值影响也压得很轻（名气、钱、一两点能力），免得「结婚」变成一条
         必点的加成路线。 */
      life: {
        partner: null,     // { label, since }：在一起的那个人，和那一年你多大
        married: 0,        // 结婚那年的年龄，0 = 没结过
        kids: [],          // [{ born }]，born 是孩子出生时你的年龄
        splits: 0,         // 分手 / 离婚过几次

        /* 2026-08-20 加的四样。跟上面那三样一个路子 —— 都是「结算页上的
           一句话」，没有面板也没有数值养成。键名压到最短是为了云存档：
           B 站 Toy 那边一份档只有 34KB（见 toy/toy-boot.js）。 */
        home: { out: 0, back: 0, tag: "" },
        /* 父母。out = 家里为你花掉的（青训期那几笔），back = 你后来给家里的，
           tag = 最后落在哪儿（「把爸妈接来了」这种）。这两个数摆在一起
           才是这条线的全部意思：当年他们掏了多少，后来你还了多少。 */
        spent: [],         // [{ w: 干了啥, a: 那年多大, m: 花了多少万 }]
        mates: [],         // [{ n: 名字, f: 后来干嘛去了 }] 一起练过的那几个
        after: ""          // 退役后干什么去了
      },
      flags: {},

      // 签下来的团队。key 是 STAFF 的 id，跟着存档走，不跨世
      staff: {},
      pending: null,
      usedEvents: {},

      /* 玩家真正做过的每一次选择，按顺序记。服务端重放拿的就是它 ——
         种子在服务端手里，这串序列是玩家唯一能提供、也唯一需要提供的东西。
         跟着存档走，所以刷新、关页面第二天再来，都还能接着往上报。
         「继续」不进这里：它没有分支，服务端自己往下推就行。 */
      choices: [],
      rid: null                  // 服务端这一局的编号；离线开的局是 null，不计入榜
    };

    /* 天赋提前到开局掷（只有 Shaper 版）。写在对象建完之后而不是塞进
       字面量里，是为了让开关关着的时候这段**一个字段都不多加** ——
       主站和 Toy 拿到的 st 跟改动之前逐字节一致，golden 才能当验收用。 */
    if (START_TALENT) {
      var r = talentRng(seed)();
      st.talentRoll = r;          // 原始 uniform，就是百分位
      st.talent = talentOf(r, lg);
    }
    return st;
  }

  /* ==================== 事件系统 ==================== */

  // 给事件的 when/apply 用的状态快照。字段名要和 events.js 里读的对上。
  function snap() {
    var t = curTeam(), lg = curLeague();
    var s = {
      age: S.age, ovr: S.ovr, guanxi: S.guanxi, clean: S.clean,
      fame: S.fame, money: S.money, caps: S.caps,
      // 国家队进球数：给「首次为国破门」之后才说得通的那些事件当门槛
      natGoals: (S.natStats && S.natStats.goals) || 0,
      roleRank: D.ROLES[S.role].rank,
      pos: S.pos, posGroup: posById(S.pos).group,   // 给门将/前锋专属事件用
      inChina: inChina(),
      /* 还在梯队里（没签成年队合同）。跟 stage 不是一回事：16-20 岁这一段，
         「已经在职业队踢球的年轻人」和「还在青训营等一份合同的孩子」都算
         stage "youth"，但他们的日子完全不是一回事 —— 前者会碰上争议红牌、
         有人来抢位置、球队掉队，后者一件都碰不上，他碰上的是预备队联赛、
         同批人一个个签约、教练组换了一茬。 */
      inAcademy: S.phase === "youth",
      /* 感情线的三个门槛。事件之间是有先后的：先在一起才谈得上结婚，
         结了婚才有孩子 —— 这三个字段就是那条链上的关卡。
         partnerYears 是「在一起多久了」，求婚那条卡的是它，不是年龄。 */
      hasPartner: !!(S.life && S.life.partner),
      partnerYears: S.life && S.life.partner ? S.age - S.life.partner.since : 0,
      married: !!(S.life && S.life.married),
      kids: (S.life && S.life.kids.length) || 0,
      /* 「球场以外」那几条线的关卡。跟感情线一个道理：先有家里掏的那笔钱，
         才谈得上后来还；先认识那几个发小，才有重逢。 */
      homeOut: (S.life && S.life.home && S.life.home.out) || 0,
      homeBack: (S.life && S.life.home && S.life.home.back) || 0,
      mateCount: (S.life && S.life.mates && S.life.mates.length) || 0,
      // 买过几件大的了 —— 「第一套房」这种只该问一次
      spentCount: (S.life && S.life.spent && S.life.spent.length) || 0,
      seasonsAtClub: S.seasonsAtClub, seasonsAbroad: S.seasonsAbroad,
      clubRep: t ? t.rep : 0,
      /* 在哪个联赛、哪个国家、这联赛什么档次 —— 给海外事件用。
         没有这三样的话，出国以后能写的只有「在国外」这种泛泛的情节：
         圣诞快车只在英国有，站席只在德国有，周四打欧联要够得着欧战。 */
      leagueId: lg ? lg.id : null,
      country: lg ? lg.country : null,
      leagueRep: lg ? lg.rep : 0,
      hasCont: !!(lg && lg.cont),
      rivalId: pickRival() && pickRival().id
    };
    for (var k in S.flags) if (S.flags.hasOwnProperty(k)) s[k] = S.flags[k];
    return s;
  }

  /* 事件分期。多了一档 "kid"（12-15 岁的青训期）—— 原来的 "youth"
     指的是「十六到二十岁、已经在职业队里的年轻人」，那批事件写的是
     第一份职业合同、外租中乙、海外试训，放到十二岁的孩子身上说不通。 */
  function stageOf(age) {
    return age <= 15 ? "kid" : age <= 20 ? "youth" : (age >= 33 ? "vet" : "prime");
  }

  // 同联赛里 rep 最接近、又不是自己的那支队，当作「死敌」
  function pickRival() {
    var t = curTeam(); if (!t) return null;
    // 同一级别里找死敌 —— 队伍升降过之后，死敌也该跟着换成新邻居
    var pool = D.TEAMS.filter(function (x) {
      return leagueIdOf(x) === leagueIdOf(t) && x.id !== t.id;
    });
    if (!pool.length) return null;
    pool.sort(function (a, b) { return Math.abs(a.rep - t.rep) - Math.abs(b.rep - t.rep); });
    return pool[0];
  }

  function interpolate(str) {
    var t = curTeam(), l = curLeague(), r = pickRival();
    return String(str)
      .replace(/\{club\}/g, t ? t.name : "球队")
      .replace(/\{rival\}/g, r ? r.name : "对手")
      .replace(/\{league\}/g, l ? l.name : "联赛");
  }

  // 中国特色事件的比例上限：一段生涯里最多 45% 的随机事件是 cn 类。
  // 超过这个数就把 cn 事件的权重压到很低，保证它们是佐料。
  var CN_RATIO = .45;

  function eventById(id) {
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === id) return EVENTS[i];
    return null;
  }

  function pickEvent() {
    var s = snap(), stage = stageOf(S.age);
    var cnSeen = S.flags._cnCount || 0, allSeen = S.flags._evCount || 0;
    var cnOver = allSeen >= 4 && cnSeen / allSeen > CN_RATIO;

    /* 轻喜剧事件（tone: "light"）单独立规矩，见 events.js 末尾那一组的说明。
       一段生涯最多 3 次：多了就从「重活里的一口气」变成主线，
       而这套模拟的底色本来就该是重的。
       停赛期间整组不进池子 —— 人正被禁赛，不该收到球衣号码的段子。 */
    var lightSeen = 0;
    for (var li = 0; li < EVENTS.length; li++) {
      if (EVENTS[li].tone === "light") lightSeen += (S.usedEvents[EVENTS[li].id] || 0);
    }
    var lightOff = lightSeen >= 3 || S.banLeft > 0;

    var pool = EVENTS.filter(function (e) {
      if (e.tone === "light" && lightOff) return false;
      var seen = S.usedEvents[e.id] || 0;
      // 默认一段生涯里每个事件只出一次；标了 repeat 的可以再来，
      // 像欠薪、体测、反腐这种，一辈子只碰上一次反而不真实。
      if (seen && !e.repeat) return false;
      if (seen >= (e.repeat || 1)) return false;
      /* 青训期（stage "kid"）只放 kid 事件进来，不像别的阶段那样
         「没标 stage 的通用事件也算」—— 通用池里是转会传闻、红牌、
         夜生活、赞助合同这些，全部预设你已经在职业队里踢球，
         落到一个十三岁的孩子身上既说不通，好些还要读 curTeam()。 */
      if (stage === "kid") { if (e.stage !== "kid") return false; }
      /* 同一条规矩往上再管一段：16 岁往上**还在梯队里**的，通用事件也不进池子。

         「再在梯队练一年」这个选项加进来之后，这一段可以一直待到 20 岁，
         而那几年 stage 已经是 "youth" 了 —— 于是通用池整个打开，一个还没有
         球队的孩子会收到「争议红牌」「有人来抢位置」「球队掉队了」「营养师」，
         全是预设你已经在一线队踢球的事。实测熬在梯队的那几年，八成事件是这一类。

         所以这一档只放 stage:"youth" 的进来，其中真正写「还在等一份合同」的
         那些自己再卡一道 when: s.inAcademy。已经签了职业队的同龄人不受影响，
         他们的 inAcademy 是 false，照旧吃整个通用池。 */
      else if (s.inAcademy) { if (e.stage !== "youth") return false; }
      else if (e.stage && e.stage !== stage) return false;
      if (e.cn && !s.inChina) return false;                 // 出国了就不该再有人找你喝酒
      if (e.when && !e.when(s)) return false;
      return true;
    });
    if (!pool.length) return null;

    return rweight(pool, function (e) {
      var w = e.weight || 40;
      var seen = S.usedEvents[e.id] || 0;
      if (seen) w *= .45;                                   // 重复事件降权，别老是同一出
      if (e.cn && cnOver) w *= .25;
      if (e.cn && !cnOver) w *= 1.15;
      return w;
    });
  }

  // 把 apply() 返回的结果作用到 S 上，同时收集一组给玩家看的变化标签。
  function isFamilyPayment(res) {
    return res.money < 0 && res.home && res.home.back === -res.money;
  }

  function applyResult(res) {
    var deltas = [];
    function mark(label, v, goodUp) {
      if (!v) return;
      var up = v > 0;
      var cls = (goodUp === false ? !up : up) ? "up" : "down";
      deltas.push({ cls: cls, text: label + (up ? "+" : "") + v });
    }

    if (res.ovr) {
      /* 事件给的能力吃「越接近天花板越难涨」这条，跟自然成长同一个系数 ——
         但**只吃创新高的那部分**。

         以前是整笔打折，于是三十五岁那档最难受：能力 85 的人选「能力+6」，
         系数 .375，实际只到账 2.3，转头两个赛季的年龄衰减扣掉五六分，
         玩家看到的是「我明明选了加能力，结果直接掉了」。

         阻尼本来是防「巅峰通胀」的 —— 那只跟「比自己以前更强」有关。
         已经过了巅峰、正在往下掉的人再练回来，是找回自己有过的水平，
         这一段按面值给；只有越过历史最高的那部分才继续打折。
         这样巅峰均值一分不涨（能追回的上限就是 maxOvr），
         但老将期的选择重新有了分量。掉能力照旧不打折。 */
      var d;
      if (res.ovr < 0) {
        d = res.ovr;
      } else {
        var back = Math.min(res.ovr, Math.max(0, S.maxOvr - S.ovr));   // 追回旧水平
        var over = res.ovr - back;                                      // 创新高
        d = back + over * clamp((100 - S.ovr) / 40, .25, 1);
      }
      // 下限 20 → 12：青训期从 22 分起步，20 那道底会把「个子没长起来」
      // 这类事件的扣分整个吃掉。职业期碰不到这条线（掉到四十几就没人要了）
      S.ovr = clamp(S.ovr + d, 12, 99);
      S.maxOvr = Math.max(S.maxOvr, S.ovr);
      mark("能力", Math.round(d * 10) / 10);
    }
    if (res.guanxi) { S.guanxi = clamp(S.guanxi + res.guanxi, 0, 100); mark("关系", res.guanxi); }
    if (res.clean) { S.clean = clamp(S.clean + res.clean, 0, 100); mark("清白", res.clean); }
    if (res.fame) {
      // 公关团队：捅出来的娄子他们压得住一半，好事照旧
      var fv = res.fame < 0 && hasStaff("pr") ? Math.round(res.fame * .5) : res.fame;
      S.fame = clamp(S.fame + fv, 0, 100); mark("名气", fv);
    }
    if (res.money) {
      /* 花钱的事件按身家放大。事件里的数字是照十六七岁那会儿的分量写的
         （-50 万在梯队时期是半条命），可到了三十岁账上一千多万，同一笔钱
         连一季工资的零头都不到 —— 于是整条财富线在后半段自动失去意义，
         实测退役时余额 < 0 的比例是 0.00%，「人财两空」根本不可能触发。
         乘一个随余额慢涨、封顶四倍的系数：亏钱这件事在哪个阶段都还有分量。
         只放大支出不放大收入 —— 放大收入等于取消这条修正。 */
      var amt = res.money, familyPayment = isFamilyPayment(res);
      if (!familyPayment && amt < 0 && S.money > 0) amt = Math.round(amt * (1 + Math.min(12, S.money / 700)));
      // 税务律师：罚款、亏损、查补的税，他能替你砍掉三成。只管往外掏的那一头
      if (!familyPayment && amt < 0 && hasStaff("lawyer")) amt = Math.round(amt * .7);
      /* 家里为了供你踢球可以借钱，但不该无底洞地欠下去。
         下限 -150 → -800：-150 是按梯队时期的物价定的，同时也把「退役即负债」
         这条结局堵死了 —— 一个人只要还在踢球，一季工资就能把 -150 填平。 */
      var before = S.money;
      S.money = familyPayment ? before + amt : clamp(Math.round(before + amt), -800, 9e6);
      // 显示实际到账/实际扣掉的数，不是事件「想」扣多少 ——
      // 撞到下限时两者会差很多，写成事件的原值就成了假账。
      var actual = S.money - before;
      if (actual) {
        deltas.push({ cls: actual > 0 ? "up" : "down",
          text: (actual > 0 ? "+" : "-") + fmtMoney(Math.abs(actual)) });
      }
    }
    if (res.caps) { S.caps += res.caps; deltas.push({ cls: "up", text: "国家队+" + res.caps }); }

    /* —— 感情线 ——
       老存档没有 life 这一块，兜一层底再动，不然一条 2026 年的旧档
       撞上一个求婚事件就是白屏。 */
    if (res.partner || res.marry || res.kid || res.split) {
      if (!S.life) S.life = { partner: null, married: 0, kids: [], splits: 0 };
      if (res.partner) {
        S.life.partner = { label: res.partner, since: S.age };
        deltas.push({ cls: "up", text: "在一起了" });
      }
      if (res.marry && S.life.partner) {
        S.life.married = S.age;
        deltas.push({ cls: "up", text: "结婚" });
        /* 结完婚马上排「要不要孩子」。交给随机池的话实测只有 2.3% 的局
           走到有孩子那一步 —— 而结婚的有 12%，中间那一大截全断在这儿，
           后面「夜里三点」「孩子想踢球」那几条跟着一起成了死代码。
           这一步不替玩家做决定：那条事件的第三个选项就是「这两年先不要」。 */
        forcePush("love_kid_first");
      }
      if (res.kid) {
        S.life.kids.push({ born: S.age });
        deltas.push({ cls: "up", text: S.life.kids.length === 1 ? "当爸爸了" : "又一个孩子" });
      }
      // 分手和离婚是同一件事的两种说法，落到数据上都是「这个人不在了」
      if (res.split && S.life.partner) {
        S.life.partner = null;
        S.life.married = 0;
        S.life.splits++;
        deltas.push({ cls: "down", text: "分开了" });
      }
    }

    /* 「球场以外」那四条新线。跟上面感情线同一个写法：事件在 res 里写一个字段，
       这儿把它记进 S.life，结算页再读出来。

       **钱在这儿只记账，不扣款** —— 扣款还是走 res.money 那条老路（上百处
       都在用它，另开一条会有两份真相）。所以一条「买房花了 800 万」的事件
       要同时写 money: -800 和 spend: {...}：前者动钱包，后者留一句话。 */
    if (res.spend || res.home || res.mate || res.after) {
      if (!S.life) S.life = { partner: null, married: 0, kids: [], splits: 0 };
      // 老存档没这几样，用到哪个补哪个
      if (!S.life.home) S.life.home = { out: 0, back: 0, tag: "" };
      if (!S.life.spent) S.life.spent = [];
      if (!S.life.mates) S.life.mates = [];

      if (res.spend) {
        S.life.spent.push({ w: res.spend.w, a: S.age, m: res.spend.m || 0 });
      }
      if (res.home) {
        // out / back 是累加的，tag 是覆盖的（只留最后那个状态）
        if (res.home.out) S.life.home.out += res.home.out;
        if (res.home.back) {
          S.life.home.back += res.home.back;
          deltas.push({ cls: "up", text: "给家里 " + res.home.back + " 万" });
        }
        if (res.home.tag) S.life.home.tag = res.home.tag;
      }
      if (res.mate) S.life.mates.push({ n: res.mate.n, f: res.mate.f });
      if (res.after) S.life.after = res.after;
    }
    if (res.roleDelta) {
      S.roleAdjust += res.roleDelta;
      deltas.push({ cls: res.roleDelta > 0 ? "up" : "down",
        text: res.roleDelta > 0 ? "队内地位↑" : "队内地位↓" });
    }
    // 两种停赛：banGames 按场次扣（红牌、纪律处分），ban 按赛季（兴奋剂、假球这类）
    if (res.banGames) {
      S.banGames += res.banGames;
      deltas.push({ cls: "down", text: "停赛 " + res.banGames + " 场" });
    }
    if (res.ban) {
      S.banLeft += res.ban;
      deltas.push({ cls: "down", text: "禁赛 " + res.ban + " 个赛季" });
    }
    if (res.banned) { S.banned = true; deltas.push({ cls: "down", text: "终身禁足" }); }
    if (res.mult) S.pendingMult = res.mult;
    if (res.leave) S.flags._forceLeave = true;
    if (res.stagnate) S.stagnate = true;
    if (res.lockAbroad) S.lockAbroad = res.lockAbroad;
    if (res.retire) S.flags._forceRetire = true;

    if (res.transferTo) doTransfer(res.transferTo, true);
    if (res.returnHome) {
      var home = rpick(D.TEAMS.filter(function (t) {
        return leagueOfTeam(t).cn && t.rep >= 2;
      }));
      if (home) doTransfer(home.id, true);
    }
    if (res.goAbroad) {
      var away = pickOffers(1, { forceAbroad: true })[0];
      if (away) doTransfer(away.id, true);
    }

    // 事件写进来的自定义 flag（ageFraud / yinyang / degree ……）
    ["ageFraud", "yinyang", "fixed", "gambled", "degree", "coachCert", "academy", "bianzhi",
     "assistant", "scout"]
      .forEach(function (k) { if (res[k]) S.flags[k] = true; });

    return deltas;
  }

  /* ==================== 赛季模拟 ==================== */

  function growthRange(age) {
    var g = D.GROWTH, r = g[0].d;
    for (var i = 0; i < g.length; i++) if (age >= g[i].age) r = g[i].d;
    return r;
  }

  // 队内地位：拿你的能力和「这支队的主力标准」比。
  // 国内联赛额外吃关系加成 —— 关系够硬，能力差一点也能首发。
  function computeRole() {
    var t = curTeam();
    return t ? roleAtTeam(t) : "sub";
  }

  /* 换成这支队，你会是什么地位。computeRole 是它在「当前球队」上的特例 ——
     抽出来是给转会页用的：报价单上除了钱，还得写清「去了能不能踢上」，
     不然玩家只能照着联赛档次瞎猜。两边同一个式子，不会打架。 */
  /* adj：假设 roleAdjust 再加这么多，算出来的地位。留下那张卡要用 ——
     卡上必须写「留下来之后你是什么人」，不是「你现在是什么人」。 */
  function roleAtTeam(t, adj) {
    var standard = 48 + t.rep * 7;
    var diff = S.ovr - standard + (S.roleAdjust + (adj || 0)) * 3;
    // 关系在国内是真能换来上场时间的 —— 这是这个模拟的题眼之一，
    // 原来乘 .08，满关系也只值 4 分，而一档的间距是 7，等于关系怎么攒都跨不过一档。
    // 改成 .12：关系拉满值 6 分，接近但不到一档，「关系能把你从轮换推成主力，
    // 但推不成绝对核心」。
    if (leagueOfTeam(t).cn) diff += (S.guanxi - 50) * .12;
    if (S.age <= 18) diff -= 6;                 // 再天才也得排队
    if (S.age >= 35) diff -= 3;
    // star 的门槛原来是 9：顶级豪门 standard 83，要 92 分才算绝对核心，
    // 于是 90 分的人在曼城只是「主力」，被事件扣两档就掉到「轮换」的 9~16 场 ——
    // 玩家看到的就是「九十能力一个赛季踢十几场」。收到 6 之后，
    // 89 分在顶豪是核心，85 分在争冠队是核心，跟直觉对得上。
    var role = diff >= 6 ? "star" : diff >= 2 ? "starter" : diff >= -5 ? "rot"
             : diff >= -12 ? "sub" : "bench";
    return role;
  }

  /* 一支队按这个能力会开多少年薪（万元/赛季）。发薪、转会页的报价单
     都读这一处 —— 详见 simulateOneSeason 里那段工资注释。
     不含出场折扣（打不上球只拿基本工资那一档），那是踢完才知道的事，
     报价单上写的是「谈下来的合同」。 */
  function wageAt(t, lg, ovr) {
    var q = Math.max(0, ovr - 45) / 50;
    var lgMult = lg.cn ? 2.6 : (lg.rep >= 4 ? 2.4 : 1.5);
    return Math.max(3, 320 * Math.pow(q, 2.2) * (.9 + t.rep * .55) * lgMult);
  }

  /* ==================== 转会费 ====================

     报价单上那笔钱：这家把你从现东家手里买走要付多少。

     窗口开在「合同还剩最后一期」（见 nextStep 里 expired 那段），所以每一笔
     转会都是有约在身的转会，钱付给俱乐部，一分不进你口袋 —— 这跟现实对得上：
     真实世界里绝大多数转会都是买断，把合同耗到底走博斯曼是少数。
     游戏里那条少数路（合同踢完变自由身、零转会费）不走，是有意简化的：
     窗口既然提前了一期，合同就不会再归零。姆巴佩两头都占过，这游戏只演前一头。

     价钱的锚是 valueOf 那张身价表 —— 它已经按现实纪录校准过（见 data.js
     里 VALUE_TABLE 那段：90 分 1.5 亿、99 分 3 亿，压着世界纪录走），
     所以转会费天然落在现实量级上，不用再单独配一套数。身价之上乘三样：

       买家档次   顶级豪门抢人永远溢价，保级队只买得起打折的
       联赛       沙特那几年的报价明摆着高出市场；国内限薪之后反过来
       合同剩余   长约锁死要加钱，只剩一期就得贱卖（正常窗口就是这一档）

     最后那道 ±10% 不是掷骰子：它从球队 id 和当下年龄散出来，所以同一张
     报价单反复渲染是同一个数，服务端重放也算得出一模一样的值。
     整段只读不写 —— 一个字节都不进存档，也不动任何数值平衡。 */

  function feeBuyerMult(t) { return [.6, .72, .85, .95, 1.06, 1.15][t.rep]; }
  function feeLeagueMult(lg) {
    if (lg.id === "spl") return 1.2;       // 沙特联：报价明摆着高出市场
    if (lg.cn) return .85;                 // 限薪之后国内买不起天价
    if (lg.rep >= 4) return 1.05;
    return .95;
  }
  /* 合同剩得越久越难撬。基准（1.0）压在「还剩一期」上，因为正常转会窗
     永远开在最后一期 —— 基准要是压在长约上，那三张卡上的数就永远是打折价，
     九十二分的人也卖不到纪录附近，整张身价表就白校准了。
     2 期往上只有事件里被人中途撬走那几条才碰得到：那时候现东家腰杆硬，
     买家得多掏三成，「合同锁死」这件事才有分量。 */
  function feeContractMult(left) { return left >= 3 ? 1.3 : left >= 2 ? 1.15 : 1; }
  // 确定性的「随机」：同一支队、同一年，永远散出同一个数
  function feeNoise(seed) {
    var h = 2166136261, s = String(seed), i;
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h / 4294967296;
  }

  /* 整体比现实高一档。用户定的：「转会费都全面上涨一点，比现实要高一点」。
     1.25 是照着「一眼看出来比新闻里那些数字大，但还认得出是同一个世界」定的 ——
     85 分从 6100 万抬到 7600 万，92 分从 2.18 亿抬到 2.9 亿。
     加在最外面而不是揉进那三个系数里：档次、联赛、合同各自的比例不受影响，
     哪天想调回现实量级，改这一个数就行。 */
  var FEE_BOOST = 1.25;

  /* 世界纪录之上收一道：越往上，每多加一档都难得多，钱不是线性变多的。
     不收的话 99 分（身价本来就压在纪录之上，3 亿，见 VALUE_TABLE）碰上
     顶级豪门能开到六亿，那不是「刷新纪录」，那是数字失重。
     拐点定在 2.8 亿 —— 现实里那道纪录是 2.22 亿（内马尔，立了快十年），
     这游戏整体高一档，纪录也跟着高一档。
     收完之后 92 分 2.9 亿、99 分 3.8 亿，都在纪录之上，也都还看得出分量。 */
  var FEE_RECORD = 2.8e8;

  /* 一笔转会费该写成什么数。大额收到百万欧的整数，小额收到万欧 ——
     报价单上出现「8347 万欧」这种数字只会让人以为是算出来的 bug。 */
  function roundFee(x) {
    if (x > FEE_RECORD) x = FEE_RECORD + (x - FEE_RECORD) * .5;
    var g = x >= 5e7 ? 1e6 : x >= 5e6 ? 1e5 : 1e4;
    return Math.max(g, Math.round(x / g) * g);
  }

  // 这家为你出多少钱（欧元，跟身价同一把尺子）
  function transferFee(teamId) {
    var t = teamById(teamId);
    if (!t) return 0;
    var lg = leagueOfTeam(t);
    var noise = .9 + feeNoise(t.id + "|" + S.age + "|" + S.clubsPlayed.length) * .2;
    return roundFee(valueOf(S.ovr, S.age) * FEE_BOOST * feeBuyerMult(t) *
      feeLeagueMult(lg) * feeContractMult(S.contractLeft) * noise);
  }

  /* 每场的进球率 / 助攻率。这套数是照现实里的产出定的，不是拍的：
     一个坐稳主力的顶级中锋一个赛季 18~22 球（.62 × 三十场左右），
     顶级中场 10~13 助攻，边后卫 3 助攻上下，中卫两三个球。
     原来那套（att .45/.22、mid .16/.28、def .05/.07）整体低一档 ——
     九十能力的中锋一年才十三四个球，于是「欧洲金靴」那种按现实
     写出来的门槛，在这套公式下永远够不到。 */
  function posRates() {
    var g = posById(S.pos).group;
    if (g === "att") return { goal: .65, ast: .28 };
    if (g === "mid") return { goal: .20, ast: .38 };
    if (g === "def") return { goal: .09, ast: .14 };
    return { goal: 0, ast: .01 };
  }

  // 中国队的国际赛事概率。写实到有点冒犯，但这就是这个游戏想说的话。
  // 这里的数是每个周期（四年）的命中率，不是一段生涯的。原来 wcq 给了 .35，
  // 跑下来七成半的球员都赶上过世界杯、人均 1.24 次 —— 现实里是十七届进过一次。
  // 压到 .03 之后，一段生涯（五六个周期）大约 15% 的机会碰上一回，
  // 赶上了才算真正的一代人。
  /* 一个人能把国家队带多远。
     现实里当然不是这样，但这是一款「一个人的生涯」—— 你成了亚洲顶级，
     国家队就该跟着往前走一步，这份因果玩家得感觉得到。
     72 分起算，96 分拉满；星味不够的时候还剩一点运气的份额，
     所以普通球员也不是零机会，只是别指望。 */
  function starPower() { return clamp((S.ovr - 72) / 24, 0, 1); }

  function nationalOdds() {
    var star = starPower();
    return {
      wcq: .012 + star * .55       // 每四个赛季掷一次：这一届世预赛能不能出线
    };
  }

  /* 一届大赛是逐轮掷出来的，不是一发定生死。
     每一轮 [底子, 星味加成]：底子是这支队本来的成色，加成是你这颗星带来的。
     只有捧杯才进奖杯柜 —— 打进世界杯本身不是荣誉，之前把它当奖杯是错的。 */
  var WC_ROUNDS = [
    { p: [.14, .50], next: "十六强" },   // 小组赛
    { p: [.22, .42], next: "八强" },
    { p: [.20, .42], next: "四强" },
    { p: [.25, .38], next: "决赛" },
    { p: [.32, .32], next: "冠军" }      // 决赛
  ];
  // 亚洲杯 24 队打 16 强，小组出线本来就不难，往后每一轮才见真章
  var ASIA_ROUNDS = [
    { p: [.55, .38], next: "十六强" },
    { p: [.33, .42], next: "八强" },
    { p: [.28, .44], next: "四强" },
    { p: [.32, .40], next: "决赛" },
    { p: [.38, .34], next: "冠军" }
  ];

  /* 打到决赛就不再掷骰子了 —— 那场球交给逐段模拟（见下面的「关键战」一节）。
     所以这里只跑到半决赛为止，返回 { final: true, p } 表示「站在决赛场上了，
     赢下来的概率是 p」；中途出局的照旧返回 { stage: "止步八强" } 这种。 */
  function runTournament(rounds, star) {
    var reached = "小组赛";
    for (var i = 0; i < rounds.length; i++) {
      if (i === rounds.length - 1) {
        return { final: true, p: rounds[i].p[0] + rounds[i].p[1] * star };
      }
      if (rnd() >= rounds[i].p[0] + rounds[i].p[1] * star) {
        return { stage: i === 0 ? "小组赛出局" : "止步" + reached };
      }
      reached = rounds[i].next;
    }
    return { final: true, p: .5 };
  }

  // 从差到好排个序，结算页要拿它挑「最好成绩」
  var NAT_RANK = { "预选赛出局": 0, "小组赛出局": 1, "止步十六强": 2,
                   "止步八强": 3, "止步四强": 4, "亚军": 5, "冠军": 6 };
  var NAT_SHORT = { "预选赛出局": "没打进正赛", "小组赛出局": "小组赛出局",
                    "止步十六强": "十六强", "止步八强": "八强", "止步四强": "四强",
                    "亚军": "亚军", "冠军": "冠军" };

  function natBest() {
    var best = {};
    (S.natRuns || []).forEach(function (r) {
      if (!best[r.comp] || NAT_RANK[r.stage] > NAT_RANK[best[r.comp].stage]) best[r.comp] = r;
    });
    return ["世界杯", "亚洲杯"].filter(function (k) { return best[k]; })
      .map(function (k) { return best[k]; });
  }

  /* ==================== 关键战：一场球拆成几段 ====================

     以前一届世界杯是五次 rnd() 掷完的，欧冠是一次 —— 决赛和小组赛在代码里
     是同一种东西，玩家那边看到的也只是战报上多一行字。可一段生涯里真正
     会被记住的就是那么两三场球。

     现在够得着决赛的那几种场合（世界杯 / 亚洲杯 / 洲际杯赛决赛、升级附加赛、
     保级生死战）不再一掷定音，而是拆成：上半场 → 中场你做一个选择 → 下半场
     （必要时加时和点球）。选择会挪动赢球的概率，也决定你自己在这场球里
     是站出来还是藏起来。

     概率是守恒的，不是白送的：原来「夺冠」那一掷的概率 p，现在拆成
     「打进决赛」2p × 「决赛赢下来」0.5，乘起来还是 p。所以奖杯柜的厚度
     跟改之前是一个量级，变的只是它怎么来的。

     一期最多安排一场 —— 关键战之所以是关键战，是因为它不常有。
     顶级豪门的欧冠决赛一个人能碰上好几次，不设这个闸，「关键」两个字就没了。

     队列里存的是「这场球赢了要落什么账」，不存 rec 的引用：存档要能 JSON
     序列化，所以只记赛季下标（这一季的记录马上就会被 push 到那个位置）。 */
  var BIG_KINDS = {
    wc:    { icon: "🏆", side: "中国队" },
    asia:  { icon: "🏅", side: "中国队" },
    cont:  { icon: "⭐", side: null },      // 洲际杯赛，side 用俱乐部名
    // 图标只用老版本 emoji：🪜（Emoji 13）这种在 Win10 的字体里是个空框
    cup:   { icon: "🏆", side: null },     // 虎扑版：国内杯赛决赛
    title: { icon: "🏁", side: null, noPens: true },      // 虎扑版：联赛最后一轮争冠
    derby: { icon: "🔥", side: null, noPens: true },      // 虎扑版：德比
    semi:  { icon: "⭐", side: null },                     // 虎扑版：洲际杯赛半决赛，赢了接着踢决赛
    wcq:   { icon: "🌏", side: "中国队", noPens: true },  // 虎扑版：世预赛出线战
    promo: { icon: "🏟", side: null },
    drop:  { icon: "🚨", side: null }
  };

  /* 洲际杯赛是按洲踢的。这张表把联赛的 cont 归到洲上 ——
     原来挑对手只分「国内 / 国外」，而日职、K 联赛、沙特联、美职联在数据里
     都是 cn:false，于是欧冠决赛能碰上浦和或者利雅得，用户直接报了这个 bug。
     cont 为 null 的联赛（英冠、西乙、德乙、美职联）不打洲际赛事，
     也就不该出现在任何一场洲际决赛的对面。 */
  var CONF_OF_CONT = { "欧冠": "eu", "欧联": "eu", "亚冠": "as" };
  function confOfLeague(l) { return l && CONF_OF_CONT[l.cont] || null; }

  // 决赛对手：大赛用国家，俱乐部赛事用同档次的队名，实在挑不出来就给个泛称
  function bigOpponent(kind, t, lg) {
    if (kind === "wc") return rpick(["巴西", "法国", "阿根廷", "德国", "西班牙", "英格兰"]);
    if (kind === "asia" || kind === "wcq") return rpick(["日本", "韩国", "伊朗", "沙特", "澳大利亚"]);
    var conf = confOfLeague(lg);
    function sameStage(x) {
      return kind === "cont" || kind === "semi" ? confOfLeague(leagueOfTeam(x)) === conf
                             : leagueIdOf(x) === leagueIdOf(t);
    }
    var pool = D.TEAMS.filter(function (x) {
      return x.id !== (t && t.id) && x.rep >= (t ? t.rep - 1 : 3) && sameStage(x);
    });
    // 档次卡空了就放开档次，但洲不放开：宁可碰上一支弱队，也不能跨洲
    if (!pool.length) pool = D.TEAMS.filter(function (x) {
      return x.id !== (t && t.id) && sameStage(x);
    });
    return pool.length ? rpick(pool).name : "对手";
  }

  // 虎扑版：一期一场，撞上了留大的（build.js enableBigMore 那一节）
  var BIG_RANK = { derby: 1, cup: 2, title: 3, promo: 4, drop: 4, wcq: 5, semi: 6, cont: 6, wc: 7, asia: 7 };
  var BIG_FAME = { derby: [8, 0], semi: [8, 3], wcq: [12, 4] };   // 赢 / 输的名气底数，不在表里的照老规矩
  /* 让掉的那场按它本来的掷法定下来：杯赛 / 争冠 / 洲际决赛赢面 q.p，半决赛要连赢两场；
     世预赛的出线结果直接记上（下一季世界杯认它）；德比让掉就是没踢成。升降级排在最后，不会被让掉。 */
  function bigYield(q) {
    if (q.kind === "wcq") { S.wcqPre = { season: q.recIdx + 1, ok: rnd() < q.p }; return null; }
    var won = rnd() < q.p;
    if (q.kind === "semi") won = won && rnd() < q.p;
    if (!won || !/^(cup|title|cont|semi)$/.test(q.kind)) return null;
    return { name: q.prize, recIdx: q.recIdx, age: q.age, team: q.team };
  }

  /* 排一场关键战。这一步只把它放进队列，不打断当前赛季 ——
     奖项、升降级这些还要照常算完，等这一季的记录落袋了才停下来踢这场球。 */
  function queueBigMatch(kind, p, extra) {
    if (S.bigQ && S.bigQ.length) {
      var q0 = S.bigQ[0];
      if (!(BIG_RANK[kind] > BIG_RANK[q0.kind])) return false;    // 一期只安排一场
      // 虎扑版：小的那场让位，按它本来的掷法定下来，奖杯记在那一季（跟着这一场的账落）
      var held = (q0.held || []).concat([bigYield(q0)].filter(Boolean));
      S.bigQ = [];
      queueBigMatch(kind, p, extra);
      S.bigQ[0].held = held.length ? held : null;
      return true;
    }
    // 升降级那两种要计数，给 canStage() 的总量闸用；大赛决赛和洲际决赛本来就稀有，不计
    if (kind === "promo" || kind === "drop") S.bigStaged = (S.bigStaged || 0) + 1;
    var t = curTeam(), lg = curLeague();
    S.bigQ = [{
      kind: kind, p: p, recIdx: S.seasons.length, age: S.age,
      comp: extra && extra.comp || "",
      prize: extra && extra.prize || (extra && extra.comp || "") + "冠军", next: extra && extra.next || null,
      team: t ? t.name : "", opp: extra && extra.opp || bigOpponent(kind, t, lg),
      teamId: t ? t.id : null
    }];
    if (S.bigQ[0].next) {
      var fo = bigOpponent("cont", t, lg);
      S.bigQ[0].nextOpp = fo === S.bigQ[0].opp ? bigOpponent("cont", t, lg) : fo;
    }
    return true;
  }

  // 上半场：先掷出一个中场比分。领先还是落后，决定中场那三个选择的分量
  function bigMatchOpen() {
    var m = S.bigQ[0];
    var us = rnd() < .42 ? (rnd() < .78 ? 1 : 2) : 0;
    var them = rnd() < .44 ? (rnd() < .8 ? 1 : 2) : 0;
    m.half = [us, them];
    S.pending = {
      type: "bigmatch", kind: m.kind, comp: m.comp, prize: m.prize,
      icon: BIG_KINDS[m.kind].icon,
      side: BIG_KINDS[m.kind].side || m.team, opp: m.opp,
      half: [us, them],
      log: (BIG_KICK && bigTextHalf(m, us, them)) || bigHalfLog(m, us, them)
    };
  }

  function bigHalfLog(m, us, them) {
    var side = BIG_KINDS[m.kind].side || m.team;
    var out = [];
    if (us === 0 && them === 0) {
      out.push("上半场谁都没打开局面。你们在中场来回磨了四十五分钟。");
    } else if (us > them) {
      out.push("第 " + rint(9, 41) + " 分钟，" + side + "先进了一个。看台整个站了起来。");
      if (us > 1) out.push("半场结束前又来一个。你们把优势拉到了两球。");
      if (them) out.push("对方在补时扳回一个。中场哨响时那边的替补席在喊。");
    } else if (us < them) {
      out.push("第 " + rint(6, 38) + " 分钟丢球。皮球进网的那一下，场里安静得能听见对方球迷。");
      if (them > 1) out.push("下半场开始前又被打进一个。你们落后两球。");
      if (us) out.push("你们在半场前扳回一个，比分咬住了。");
    } else {
      out.push("上半场互交白卷式的两球。谁也没能把比分甩开。");
    }
    out.push("中场休息。更衣室里教练在白板上画了一通，最后转过头看着你。");
    return out;
  }

  /* 中场那个选择。三条路给的是不同的风险形状，不是三个好坏排序：
       稳住   赢面小幅上涨，但这场球跟你个人关系不大
       压上去 赢面涨得多，输了也输得更难看；你自己最可能站出来
       组织   居中，靠队友把球做出来，更衣室关系有进账 */
  var BIG_OPTS = [
    { key: "hold", label: "稳住阵型", hint: "小幅提高赢面，个人数据平淡", dp: .06, glory: .12, mood: 4 },
    { key: "push", label: "压上去搏", hint: "赢面涨得最多，也最可能被反击打穿", dp: .13, glory: .5, mood: 0, risk: true },
    { key: "run",  label: "把球做出来", hint: "居中，队友更愿意找你", dp: .09, glory: .28, mood: 8 }
  ];
  /* 三个选择的加成平均值。算赢面时先把它减掉，是为了让「中位玩家随便选一个」
     的期望正好回到传进来的那个 p —— 不减的话，决赛这一层等于给每个人白送
     九到十三个点，世界杯冠军和欧冠冠军会整体变多，而那两样的稀有度是这套
     数值里最要紧的两个锚。减掉之后，选择和能力仍然实打实地挪动概率，
     只是围着原来那个数上下浮动，而不是整体抬升。 */
  var BIG_BIAS = .095;

  function bigMatchResolve(key) {
    var m = S.bigQ[0], opt = null, i;
    for (i = 0; i < BIG_OPTS.length; i++) if (BIG_OPTS[i].key === key) opt = BIG_OPTS[i];
    if (!opt) return false;
    note(key);

    /* 赢面：底子 p 加上这次选择的加成，再让「你有多强」说话 ——
       一场决赛里，能力 90 的核心和刚够进名单的替补不该是同一个人。
       压上去搏那条对能力更敏感：搏得动是本事，搏不动就是被反击打穿。 */
    var edge = clamp((S.ovr - 70) / 30, -.5, 1);
    var p = clamp(m.p - BIG_BIAS + opt.dp + edge * (opt.risk ? .14 : .07), .04, .93);
    /* 虎扑版一脚定胜负时三个打法另有一套数（BIG_KICK.opts：dp、edge 能力系数、mood）。
       原来「稳住」赢面和关系都不如「做球」，没有理由选它；那边改成跟能力无关，能力低的人选它最稳。 */
    var ko = BIG_KICK && BIG_KICK.opts && BIG_KICK.opts[key];
    if (ko) p = clamp(m.p - BIG_BIAS + ko.dp + edge * ko.edge, .04, .93);
    // 虎扑版：难度扣分 + 中场看广告的加成（ROLL_TILT 那一节）。赢永远是好的那边，上限因此能到 95%
    if (ROLL_TILT) p = tiltP(p, tiltOf(S.pending && S.pending.boost));
    // 虎扑版：这里不掷胜负，先停下来让你踢那一脚（BIG_KICK 那一节）
    if (BIG_KICK) return bigKickStart(m, opt, p);
    var won = rnd() < p;
    if (S.cheat) won = true;

    var us = m.half[0], them = m.half[1], log = [], extra = "";
    // 先定结果再补比分：这样「第 88 分钟绝杀」和「点球大战」讲的都是同一场球
    if (won) {
      if (us <= them) { us = them + 1; extra = "落后到反超"; }
      else us = us + (rnd() < .45 ? 1 : 0);
    } else {
      if (us >= them) { them = us + 1; extra = "被反超"; }
      else them = them + (rnd() < .4 ? 1 : 0);
    }
    var pens = (!won && rnd() < .3) || (won && rnd() < .25);   // 有时候是点球大战决出来的
    var penScore = null;
    if (pens) {
      // 点球大战：常规时间打平，胜负写在点球比分上。没有这一行的话，
      // 战报会写成「终场 1 比 1」然后说你赢了 —— 那句话自己不成立
      us = them = Math.max(us, them);
      var w5 = rint(3, 5), l5 = w5 === 5 ? rint(3, 4) : w5 - 1;
      penScore = won ? [w5, l5] : [l5, w5];
    }

    var side = BIG_KINDS[m.kind].side || m.team;
    if (opt.key === "push") {
      log.push("下半场你们把防线整体压过中圈。这么踢没有中间地带。");
    } else if (opt.key === "hold") {
      log.push("下半场你们把阵型收了回去，先不丢球再说。");
    } else {
      log.push("下半场球开始从你脚下过。节奏慢下来了，但每一脚都有去处。");
    }

    // 你自己在这场球里做了什么。位置不同，能做的事不同
    var g = posById(S.pos).group, mine = null;
    if (rnd() < opt.glory) {
      if (g === "gk") mine = pens ? "扑出了点球大战里的第三轮" : "第 " + rint(60, 88) + " 分钟单掌把必进球托了出去";
      else if (g === "def") mine = "在门线上把球解围出去";
      else if (g === "mid") mine = won ? "送出了那记决定比赛的直塞" : "把球权一次次抢回来";
      else mine = won ? "打进了那个球" : "打出了全队唯一一次射正";
    }

    if (pens) log.push("九十分钟和加时都没分出胜负。点球大战。");
    else if (extra === "落后到反超") log.push("第 " + rint(70, 90) + " 分钟，比分被翻了过来。");
    else if (extra === "被反超") log.push("第 " + rint(72, 90) + " 分钟，对方把比分反超。");

    if (mine) log.push("你" + mine + "。");
    var line = side + " " + us + " 比 " + them +
      (penScore ? "，点球 " + penScore[0] + " 比 " + penScore[1] : "") + "。";
    log.push(won
      ? "终场哨响。" + line +
        (pens ? "点球大战赢下来的那种赢法，腿是软的。" : "很多年以后你还会梦到这一刻。")
      : line + (pens ? "点球大战输掉的球，最难过去。" : "你在草皮上坐了很久，没人来拉你。"));

    // —— 落账 ——
    var deltas = bigLedger(m, won, {
      goals: mine && g === "att" ? 1 : 0,
      assists: mine && (g === "mid" || g === "def") ? 1 : 0,
      mood: opt.mood
    }, false);

    S.pending.result = { won: won, log: log, deltas: deltas,
      score: [us, them], pens: penScore };
    S.bigQ = [];
    return true;
  }

  /* 一场关键战落账：个人数据、奖杯 / 国家队战绩 / 升降级、名气、关系。返回结果卡上那排变化。
     x = { goals, assists, mood, fame }：fame 是额外的名气底数（虎扑版停在完美区的那一脚）。
     dry 为 true 时只算那排变化、不落账 —— 虎扑版输了的那场要等「继续」才落
     （中间还能看视频再踢一次），结果卡上得先把变化摆出来。两次之间什么都没动，算出来是同一排。 */
  function bigLedger(m, won, x, dry) {
    var rec = S.seasons[m.recIdx] || null;
    var deltas = [];
    if (m.held && !dry) {
      m.held.forEach(function (h) {
        var hr = S.seasons[h.recIdx];
        if (hr) hr.trophies.push(h.name);
        S.trophies.push({ name: h.name, age: h.age, team: h.team });
      });
      m.held = null;
    }
    if (rec && !dry) {
      if (x.goals) { rec.goals += x.goals; S.totals.goals += x.goals; }
      if (x.assists) { rec.assists += x.assists; S.totals.assists += x.assists; }
      if (m.kind === "wc" || m.kind === "asia") {
        natResultAt(rec, m.comp, won ? "冠军" : "亚军", m.age);
      } else if ((m.kind === "cont" || m.kind === "cup" || m.kind === "title") && won) {
        rec.trophies.push(m.prize || m.comp + "冠军");
        S.trophies.push({ name: m.prize || m.comp + "冠军", age: m.age, team: m.team });
      } else if (m.kind === "semi" && won) {
        S.bigNext = { kind: "cont", p: m.p, recIdx: m.recIdx, age: m.age, comp: m.next, prize: m.prize, next: null,
          team: m.team, opp: m.nextOpp || "对手", teamId: m.teamId, held: null };
      } else if (m.kind === "wcq") {
        S.wcqPre = { season: m.recIdx + 1, ok: won };
      } else if (m.kind === "promo" && won) {
        S.leagueOf = S.leagueOf || {};
        S.leagueOf[m.teamId] = PROMOTE[m.fromLeague];
        rec.move = "升上" + leagueById(PROMOTE[m.fromLeague]).name;
      } else if (m.kind === "drop" && !won) {
        S.leagueOf = S.leagueOf || {};
        S.leagueOf[m.teamId] = DROP[m.fromLeague];
        rec.move = "降入" + leagueById(DROP[m.fromLeague]).name;
      }
    }
    // 一场决赛对名气的作用比一整个赛季都大，赢和输都是
    var fameBase = (won ? (m.kind === "wc" ? 30 : m.kind === "asia" ? 18 : 16)
                        : (m.kind === "wc" ? 10 : 4)) + (x.fame || 0);
    if (BIG_FAME[m.kind]) fameBase = BIG_FAME[m.kind][won ? 0 : 1] + (x.fame || 0);
    // 先算增量再入账：反过来的话，显示出来的是已经被新名气打过折的那个数
    var fameGain = Math.round(fameBase * (1 - S.fame / 100));
    if (!dry) S.fame = clamp(S.fame + fameGain, 0, 100);
    if (fameGain) deltas.push({ cls: "up", text: "名气+" + fameGain });
    if (x.mood) {
      if (!dry) S.guanxi = clamp(S.guanxi + x.mood, 0, 100);
      deltas.push({ cls: "up", text: "关系+" + x.mood });
    }
    return deltas;
  }

  /* ==================== 关键战：你那一脚定胜负（BIG_KICK 开着才走） ====================

     用户 2026-10-22 定：小游戏不掺概率，踢的结果直接定胜负。
     中场选完（bigKickStart）→ 这场是常规时间就分胜负、还是拖进点球大战，按种子定（约 27%，不吃随机数）→
     pending 上挂一个 kick 等你踢 → choose("perfect" / "hit" / "miss") 走 bigKick →
     成了就赢、没成就输，bigFinish 补比分（也按种子摆）、写结果。

     这场有多难，全折进绿区多宽（kickWidth）：赢面 p（底子、能力、中场打法、难度扣分、
     中场看的视频）→ 绿区宽度，换算按一个「普通玩家停光标的误差」sigma 来，让普通玩家停进绿区的机会正好是 p，
     奖杯柜的厚度就跟原来一掷定音差不多。sigma 是估的，上线后看埋点（小游戏-* 的 result / greenPct）校准。
     "0" 只给脚本用：按 sigma 那个普通玩家模拟一脚（界面上永远是玩家自己停光标）。四种 key 都吃一次 rnd()。

     踢之前看视频加宽绿区走的是 rollBoost / boostRoll（记在 kick.boost 上，每条把这一脚的 p 往上挪 step）；
     踢丢之后先 kickMiss 记下来、存档（刷新不能白捡一次重来），看完视频 kickRetry 才能再踢。
     输了的那场先不落账（pd.book）：结果卡上能看视频再踢一次（bigAgain，每场一次），
     不看就点「继续」，cont() 那时才落。赢了的当场落账 —— 夺冠卡要数这是第几座。 */
  var KICK_KEYS = ["0", "perfect", "hit", "miss"];
  var KICK_PLAY = { att: "shot", mid: "pass", def: "tackle", gk: "save" };

  function kickPlay(stage) {
    var g = posById(S.pos).group;
    if (stage === "pens") return g === "gk" ? "pensave" : "pen";
    return KICK_PLAY[g] || "shot";
  }
  function newKick(stage, p) {
    return { stage: stage, play: kickPlay(stage), p: p, boost: 0, miss: false, retry: 0 };
  }
  // 这一脚的赢面：中场定下来的 p，再加这一脚看过的视频（难度扣分已经在 p 里了）
  function kickP(k) {
    return streakP(ROLL_TILT && k.boost ? tiltP(k.p, ROLL_TILT.step * Math.min(k.boost, ROLL_TILT.max)) : k.p);
  }
  /* 手感（BIG_KICK.streak）：连着踢成几脚，这一脚的成功率多 step × 几（最多 max 次），绿区跟着变宽。
     没开或者还没连中时原样返回 */
  function kickStreak() {
    return BIG_KICK && BIG_KICK.streak ? Math.min(S.kickStreak || 0, BIG_KICK.streak.max) : 0;
  }
  function streakP(p) {
    var n = kickStreak();
    return n ? tiltP(p, BIG_KICK.streak.step * n) : p;
  }
  // 一脚定了（不是踢丢了等重来的那一下）：成了接着数，没成清零
  function streakAfter(res) {
    if (BIG_KICK && BIG_KICK.streak) S.kickStreak = res === "miss" ? 0 : (S.kickStreak || 0) + 1;
  }
  // erf 和它的反函数（Abramowitz-Stegun 7.1.26 / Winitzki 近似，误差千分之几，够换算绿区用）
  function erf(x) {
    var s = x < 0 ? -1 : 1, t = 1 / (1 + .3275911 * Math.abs(x));
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  function erfInv(y) {
    var a = .147, l = Math.log(1 - y * y), b = 2 / (Math.PI * a) + l / 2;
    return (y < 0 ? -1 : 1) * Math.sqrt(Math.sqrt(b * b - l / a) - b);
  }
  /* 赢面 → 绿区宽度（占整条的比例）。普通玩家停光标的位置误差当成标准差 sigma 的正态：
     停进宽 w 的绿区的机会 = erf(w / (2√2·sigma))，反过来解出 w。深绿（完美）占绿区的 perfect。 */
  function kickWidth(p) {
    var w = 2 * Math.SQRT2 * BIG_KICK.sigma * erfInv(clamp(p, .001, .999));
    return clamp(w, BIG_KICK.wMin, BIG_KICK.wMax);
  }
  function kickOdds(w) { return erf(w / (2 * Math.SQRT2 * BIG_KICK.sigma)); }

  // 关键战文案池（虎扑版 shaper-events.js 的 window.BIG_TEXT）里挑一句。
  // 挑哪句用种子 + 年龄 + 槽位算，不吃随机数；池子里没有这一格就返回空串。
  // salt：同一场里同一格要用第二次（再踢一次的那一脚）时换一句
  function bigSay(m, path, vars, salt) {
    var node = window.BIG_TEXT, parts = path.split("."), i;
    for (i = 0; i < parts.length && node; i++) node = node[parts[i]];
    if (!node || !node.length) return "";
    var line = node[hashStr(S.seed + "|" + m.age + "|" + m.kind + "|" + path + (salt ? "|" + salt : "")) % node.length];
    return line.replace(/\{(\w+)\}/g, function (all, k) { return vars && vars[k] != null ? vars[k] : all; });
  }
  // 第几分钟：同样按种子算。lo–hi 闭区间
  function bigMin(m, slot, lo, hi) {
    return lo + hashStr(S.seed + "|" + m.age + "|min|" + slot) % (hi - lo + 1);
  }
  function bigGroup(kind) {
    if (/^(title|derby|semi|wcq)$/.test(kind)) return kind;
    return kind === "wc" || kind === "asia" ? "nat" : kind === "cont" || kind === "cup" ? "cont" : "league";
  }

  // 上半场：开场那句看半场比分，再加一句教练的话。池子缺了就退回老写法
  function bigTextHalf(m, us, them) {
    if (!window.BIG_TEXT) return null;
    var g = bigGroup(m.kind);
    var st = us === them ? (us ? "level" : "nil") : us > them ? "lead" : "trail";
    var gap = Math.abs(us - them) > 1 ? "两" : "一";
    var out = [bigSay(m, "open." + g + "." + st, { min: bigMin(m, "open", 8, 41), gap: gap }),
               bigSay(m, "coach." + g)];
    return out[0] && out[1] ? out : null;
  }

  // 这场的「剧本」按种子定，不吃随机数：0–1 之间一个数
  function bigFate(m, slot) {
    return hashStr(S.seed + "|" + m.age + "|" + m.kind + "|fate|" + slot) / 4294967296;
  }

  function bigKickStart(m, opt, p) {
    var pd = S.pending;
    m.opt = opt.key;
    pd.kicks = [];
    // 常规时间分胜负，还是九十分钟加加时打平、拖进点球大战（你那一脚就是你的点球 / 你扑的那一个）
    var pens = !BIG_KINDS[m.kind].noPens && bigFate(m, "pens") < BIG_KICK.pens;
    pd.kick = newKick(pens ? "pens" : "moment", p);
    pd.mid = [bigSay(m, "plan." + opt.key)];
    if (pens) pd.mid.push(bigSay(m, "pens.intro"), bigSay(m, "setup." + pd.kick.play, { n: 1 + bigMin(m, "penRound", 0, 4) }));
    else pd.mid.push(bigSay(m, "setup." + pd.kick.play, { min: bigMin(m, "moment", 56, 86) }));
    pd.mid = pd.mid.filter(function (x) { return x; });
    return true;
  }

  function bigKick(key) {
    var pd = S.pending, k = pd.kick, m = S.bigQ[0];
    if (!m || KICK_KEYS.indexOf(key) < 0) return false;
    if (k.miss && key !== "miss") return false;      // 踢丢了在等「重来」：这时候只认「就这样吧」
    note(key);
    var u = rnd(), res = key;
    if (key === "0") {
      // 脚本用：sigma 那个普通玩家停一次光标
      var w = kickWidth(kickP(k));
      res = u < kickOdds(w * BIG_KICK.perfect) ? "perfect" : u < kickOdds(w) ? "hit" : "miss";
    }
    pd.kicks.push({ stage: k.stage, play: k.play, res: res });
    streakAfter(res);
    pd.lastP = k.p;
    var line = bigSay(m, "kick." + k.play + "." + res, null, pd.kicks.length);
    if (line) pd.mid.push(line);
    pd.kick = null;
    return bigFinish(res !== "miss", k.stage === "pens");
  }

  function bigFinish(won, pens) {
    var pd = S.pending, m = S.bigQ[0], g = posById(S.pos).group;
    if (S.cheat) won = true;
    var open = pd.kicks.filter(function (x) { return x.stage !== "pens"; });
    var scored = open.filter(function (x) { return x.res !== "miss"; }).length;
    var us = m.half[0], them = m.half[1];
    var more = bigFate(m, "score") < .45 ? 1 : 0;
    if (pens) {
      us = them = Math.max(us, them);
    } else if (won) {
      // 赢了：前锋 / 中场那一下就是制胜球，后卫 / 门将守住了、队友再打进
      us = Math.max(us + (g === "att" || g === "mid" ? 1 : more), them + 1);
    } else {
      // 输了：前锋 / 中场那一下没进，对面反打；后卫 / 门将没守住，那一个就是丢的
      them = Math.max(them + (g === "def" || g === "gk" ? 1 : more), us + 1);
    }
    var penScore = null, penSeq = null;
    if (pens) {
      var r = bigFate(m, "pen");
      var w5 = 3 + Math.floor(r * 3), l5 = w5 === 5 ? 3 + Math.floor(bigFate(m, "pen2") * 2) : w5 - 1;
      var mine = pd.kicks[pd.kicks.length - 1], gk = mine.play === "pensave", hit = mine.res !== "miss";
      // 比分得跟你那一脚对得上：你那一轮没进（或者门将扑出了对面一个），那一边就不可能五个全进
      var full = gk ? (hit && !won) : (!hit && won);
      if (full && w5 === 5) { w5 = 4; l5 = Math.min(l5, 3); }
      penScore = won ? [w5, l5] : [l5, w5];
      penSeq = bigPenSeq(m, penScore, gk, hit);
    }
    var kind = pens ? (won ? "winPens" : "losePens")
      : won ? (m.half[0] < m.half[1] ? "winBack" : "win")
      : (m.half[0] > m.half[1] ? "loseBack" : "lose");
    var gr = m.kind === "promo" || m.kind === "drop" ? m.kind : bigGroup(m.kind);
    var log = [bigSay(m, "end." + gr + "." + kind)].filter(function (x) { return x; });

    var perfect = pd.kicks.filter(function (x) { return x.res === "perfect"; }).length;
    var x = {
      goals: g === "att" ? scored : 0,
      assists: g === "mid" ? scored : 0,
      mood: BIG_KICK.opts && BIG_KICK.opts[m.opt] ? BIG_KICK.opts[m.opt].mood
        : (BIG_OPTS.filter(function (o) { return o.key === m.opt; })[0] || {}).mood || 0,
      fame: perfect * BIG_KICK.perfectFame
    };
    var later = !won && BIG_KICK.again && !pd.againUsed;
    var deltas = bigLedger(m, won, x, later);
    pd.result = { won: won, log: log, deltas: deltas, score: [us, them], pens: penScore,
      penSeq: penSeq, canAgain: later };
    if (later) pd.book = x;
    else S.bigQ = [];
    return true;
  }

  /* 点球大战每一轮进没进（结果卡上那两排 ●○）。你那一轮按你踢的来，
     其余几轮按比分摆，摆在哪几轮用种子算。只是给人看的，不算数。 */
  function bigPenSeq(m, score, gk, hit) {
    var mine = bigMin(m, "penRound", 0, 4);
    function row(n, fixed, val, salt) {
      var out = [0, 0, 0, 0, 0], left = n, order = [0, 1, 2, 3, 4], i;
      if (fixed) { out[mine] = val; left -= val; }
      order.sort(function (a, b) { return hashStr(salt + a + "|" + S.seed) - hashStr(salt + b + "|" + S.seed); });
      for (i = 0; i < 5 && left > 0; i++) {
        if (fixed && order[i] === mine) continue;
        out[order[i]] = 1; left--;
      }
      return out;
    }
    return {
      us: row(score[0], !gk, hit ? 1 : 0, "u" + m.age),
      them: row(score[1], gk, hit ? 0 : 1, "t" + m.age),
      mine: mine, gk: gk
    };
  }

  // 输了的那场，「继续」时才落账（中间没看视频再踢）
  function bigBookLater() {
    var pd = S.pending, m = S.bigQ[0];
    if (!pd || !pd.book || !m) return;
    bigLedger(m, false, pd.book, false);
    pd.book = null;
    S.bigQ = [];
  }

  /* 输了，看完视频再踢一次。每场一次。
     常规时间输的：对面那个球被 VAR 吹掉，拖进加时，你再踢一脚；
     点球大战输的：最后一轮重罚，你再踢一次点球。用的都是踢那一脚之前的赢面。 */
  function bigAgain() {
    var pd = S && S.pending, m = S && S.bigQ && S.bigQ[0];
    if (!BIG_KICK || !pd || pd.type !== "bigmatch" || !pd.result || !pd.result.canAgain || !m) return false;
    var pens = !!pd.result.pens;
    pd.againUsed = true;
    pd.book = null;
    pd.result = null;
    var late = BIG_KINDS[m.kind].noPens;
    pd.kick = newKick(pens ? "pens" : late ? "late" : "extra", pd.lastP);
    // 重罚那句自己就交代了「还是你来」，不再接一句第几轮
    pd.mid.push(bigSay(m, pens ? "again.pens." + pd.kick.play : late ? "again.late" : "again.reg"));
    if (!pens) pd.mid.push(bigSay(m, "setup." + pd.kick.play, { min: late ? bigMin(m, "extra", 91, 96) : bigMin(m, "extra", 101, 118) }, "again"));
    pd.mid = pd.mid.filter(function (x) { return x; });
    return true;
  }

  // 踢丢了：先记下来（存档带着），这时候只能看视频重来或者「就这样吧」
  function kickMiss() {
    var k = S && S.pending && S.pending.kick;
    if (!k || k.miss) return false;
    k.miss = true;
    return true;
  }
  function kickRetry() {
    var k = S && S.pending && S.pending.kick;
    if (!k || !k.miss || k.retry >= BIG_KICK.retry) return false;
    k.miss = false;
    k.retry++;
    return true;
  }
  // 界面要的：这一脚是什么、绿区多宽（w）、深绿多宽（pw）、看了几条、重来还剩几次
  function kickInfo() {
    var pd = S && S.pending, k = pd && pd.kick;
    if (!BIG_KICK || !k) return null;
    if (pd.type === "random") return evKickInfo(pd, k);
    if (pd.type !== "bigmatch") return null;
    var w = kickWidth(kickP(k));
    return { stage: k.stage, play: k.play, w: w, pw: w * BIG_KICK.perfect, w0: kickWidth(k.p),
      streak: kickStreak(), streakStep: BIG_KICK.streak ? BIG_KICK.streak.step : 0,
      boost: k.boost, max: ROLL_TILT ? ROLL_TILT.max : 0, step: ROLL_TILT ? ROLL_TILT.step : 0,
      miss: k.miss, retry: k.retry, retryMax: BIG_KICK.retry, fast: pd.kind === "wc",
      round: 1 + bigMin(S.bigQ[0], "penRound", 0, 4), again: !!pd.againUsed };
  }

  /* ==================== 事件里的小游戏（BIG_KICK 开着、选项带 kick 才走） ====================

     虎扑版的事件层（shaper-events.js）给十几条「场上那一下」的选项挂了 kick（点球、世界波、扑点、回追……）：
     选了它不掷骰子，pending 上挂一个 kick 等你踢 → 停在绿区就是这一掷「好的那一边」，停在外面就是另一边。
     踢的结果当作钦定这一掷（EV_ROLL.force，作弊码那个口子），apply 里的 hit() 照样吃它那一次随机数。
     绿区多宽 = 这个选项真掷的概率（optRoll 的 q：原概率、难度扣分、看过的视频都在里面），
     换算跟关键战同一个 kickWidth：普通玩家停进绿区的机会正好是原来那个概率。
     key 跟关键战一样："perfect" / "hit" / "miss" 是玩家停的，"0" 只给脚本（sigma 那个普通玩家）；
     四种都先吃一次 rnd()，再跑 apply。停在深绿多给名气（perfectFame）。
     加宽绿区用的是这件事的掷骰加成（pd.boost，选之前看的也算）；踢丢了 kickMiss / kickRetry 跟关键战同一套。
     作弊局不走这里（照旧 cheatResolve）。 */
  function evOf(id) {
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === id) return EVENTS[i];
    return null;
  }
  // 这个选项是不是小游戏：是就返回动作（shot / pass / save ……），不是返回 null
  function kickOpt(key) {
    var pd = S && S.pending;
    if (!BIG_KICK || !ROLL_TILT || !pd || pd.type !== "random" || pd.result || pd.kick || S.cheat) return null;
    var ev = evOf(pd.eventId), k = Number(key), opt = ev && ev.options[k];
    if (!opt || !opt.kick || !optRoll(ev, k)) return null;
    return opt.kick === "pos" ? kickPlay("moment") : opt.kick;
  }
  function evKickStart(key) {
    var play = kickOpt(key);
    if (!play) return false;
    rechooseSnap();
    note(key);
    S.pending.kick = { stage: "event", play: play, opt: Number(key), miss: false, retry: 0 };
    return true;
  }
  function evKick(key) {
    var pd = S.pending, k = pd.kick;
    if (KICK_KEYS.indexOf(key) < 0) return false;
    if (k.miss && key !== "miss") return false;      // 踢丢了在等「重来」：这时候只认「就这样吧」
    var ev = evOf(pd.eventId), opt = ev && ev.options[k.opt], r = opt && optRoll(ev, k.opt);
    if (!r) return false;
    note(key);
    var u = rnd(), res = key;
    if (key === "0") {
      var w = kickWidth(streakP(r.side > 0 ? r.q : 1 - r.q));
      res = u < kickOdds(w * BIG_KICK.perfect) ? "perfect" : u < kickOdds(w) ? "hit" : "miss";
    }
    streakAfter(res);
    var good = res !== "miss";
    if (window.EV_ROLL) { window.EV_ROLL.reset(); window.EV_ROLL.force(r.side > 0 ? good : !good); }
    var sn = snap();
    var raw = opt.apply(sn, rnd, optOdds(opt, sn)), out = {};
    if (window.EV_ROLL) window.EV_ROLL.force(null);
    for (var f in raw) out[f] = raw[f];
    if (res === "perfect") out.fame = (out.fame || 0) + BIG_KICK.perfectFame;
    pd.kick = null;
    commitEvent(out);
    pd.result.kick = res;
    return true;
  }
  function evKickInfo(pd, k) {
    var r = optRoll(evOf(pd.eventId), k.opt);
    if (!r) return null;
    var good = function (q) { return r.side > 0 ? q : 1 - q; }, w = kickWidth(streakP(good(r.q)));
    return { stage: "event", play: k.play, w: w, pw: w * BIG_KICK.perfect, w0: kickWidth(good(r.q0)),
      streak: kickStreak(), streakStep: BIG_KICK.streak ? BIG_KICK.streak.step : 0,
      boost: r.boost, max: ROLL_TILT.max, step: ROLL_TILT.step,
      miss: k.miss, retry: k.retry, retryMax: BIG_KICK.retry, fast: false, opt: k.opt };
  }

  // 一届大赛的结果记进这一个赛季，冠军才另外进奖杯柜
  function natResult(rec, comp, stage) { natResultAt(rec, comp, stage, S.age); }

  /* 带年龄的那一版：决赛是在赛季记录落袋之后才踢的（见「关键战」那一节），
     那会儿 S.age 已经加过一岁了，直接读它会把大力神杯记到第二年头上。 */
  function natResultAt(rec, comp, stage, age) {
    S.natRuns.push({ age: age, comp: comp, stage: stage });
    if (stage === "冠军") {
      // 冠军已经是一枚奖杯徽章了，再挂一条战绩就重复了
      rec.trophies.push(comp + "冠军");
      S.trophies.push({ name: comp + "冠军", age: age, team: "国家队" });
    } else {
      rec.nat = comp + stage;
    }
  }

  /* 必出事件。有那么几件事不该丢进随机池里碰运气：第一次接到国家队的电话、
     第一次为国进球 —— 一段生涯各只有一次，而随机池里挂着两百多条，
     交给权重的话大多数人一辈子看不到。排进 S.forceQ，nextStep 下一步就出。
     已经出过的不再排（usedEvents 在取出时才记，所以这里也要看 forceQ 自己）。 */
  function forcePush(id) {
    if (!S.forceQ) S.forceQ = [];
    if (S.usedEvents[id]) return;
    if (S.forceQ.indexOf(id) < 0) S.forceQ.push(id);
  }

  /* 国家队的产出。跟俱乐部走同一个 q 和同一份射术溢价，另外乘一道效率系数。

     **锚点不看国足，看世界级**（2026-08-14 按用户要求换的）。原来那版是照
     郝海东 .39 / 武磊 .30 / 郑智 .08 回推的，等于把「中国队前锋能进多少球」
     写死进了引擎 —— 可玩家在这个游戏里是可以踢成 C 罗的，一个能力 92 的
     中锋不该因为球衣上写着中国就只有 .34 的场均。

     现实里真正的规律是：**国家队场均 ≈ 俱乐部场均 × 0.9~1.0**，
     而且队越弱、球队越依赖他的人，这个比值越高（他包办球队的进球）：

       球员      俱乐部场均   国家队场均      比值
       C 罗        .60      226 场 143 球 .63   1.05
       梅西        .79      194 场 114 球 .59    .75
       内马尔      .60      128 场  79 球 .62   1.03
       凯恩        .55      107 场  71 球 .66   1.20
       莱万        .68      158 场  85 球 .54    .79
       哈兰德      .80       45 场  33 球 .73    .91   ← 挪威进不了大赛，全靠他
       —— 中场 ——
       德布劳内    .45      110 场  30 球 .27    .60（助攻 .25）
       莫德里奇    .10      190 场  27 球 .14
       —— 后卫 ——
       拉莫斯      .12      180 场  23 球 .13   （点球手，中卫里的上限）
       范戴克      .10       75 场   9 球 .12

     所以效率系数不是一个常数，而是**跟能力走**：普通国脚在强对手面前
     确实要打折，世界级的那一档基本不打折。
       natEff(75) = .50   natEff(85) = .78   natEff(95) = 1.05
     这样 88+ 那一档的场均落到 .55~.60（C 罗梅西内马尔那条线），
     而中位数那批还在 .30 上下（孙兴慜 .35、武磊 .30 是这一档）。

     助攻的比值现实里比进球更靠近 1（内马尔国家队助攻 .46 比他俱乐部还高），
     但底子低一点，用同一条斜线、幅度小一档。

     抖动比俱乐部那条宽（.6~1.4 对 .75~1.3）：一年只有四到七场国家队比赛，
     本来就该是「这届打疯了 / 这届一个没进」，而不是稳定输出。 */
  function natProduce(rec, caps) {
    if (!caps || !S.natStats) return;
    var g = posById(S.pos).group;
    var q = clamp((S.ovr - 42) / 48, .05, 1.4);
    if (S.cheat) q *= 1.25;
    /* 概率取整，不是四舍五入。俱乐部一季四十场，小数点后那点零头无所谓；
       国家队一季只有四到七场，中卫的期望值是 0.15 球，Math.round 一律进 0 ——
       实测后卫的生涯国家队进球 p50 和 p90 都是 0，最高 0.02 球/场，
       等于「后卫在国家队永远不进球」这条规则被取整偷偷写进了引擎。
       floor(x + 随机) 的期望值跟 x 一模一样，只是把零头兑成了概率。 */
    function rround(x) { return Math.floor(x + rnd()); }
    if (g === "gk") {
      var cs = Math.min(caps, Math.max(0,
        rround(caps * (.15 + q * .26) * (.7 + rnd() * .6))));
      if (cs) { rec.natCs = cs; S.natStats.cs += cs; }
      return;
    }
    var pr = posRates();
    var sharp = 1 + Math.max(0, S.ovr - 80) / 40;
    /* 国家队这边的射术溢价比俱乐部陡一倍（/22 对 /40）。理由是现实里
       那几个人的国家队场均**高过**自己的俱乐部场均：C 罗 .63 对 .60、
       凯恩 .66 对 .55、内马尔 .62 对 .60 —— 一支不那么强的国家队会把
       进球集中到最能进的那个人身上，而俱乐部里他身边还有别的射手。
       只给进球，不给助攻：助攻靠的是队友能不能把球打进，那正是
       国家队不如豪门的地方。 */
    var sharpN = 1 + Math.max(0, S.ovr - 80) / 22;
    // 效率系数跟能力走，见上面那张表。75 分以下一律 .50，95 分往上封顶 1.05
    var eff = clamp((S.ovr - 75) / 20, 0, 1);
    var gl = rround(caps * pr.goal * (.50 + eff * .55) * q * sharpN * (.6 + rnd() * .8));
    var as = rround(caps * pr.ast * (.45 + eff * .45) * q * (1 + sharp) / 2 * (.6 + rnd() * .8));
    if (gl) {
      // 头一个国家队进球是要记一辈子的事，单独排一条事件
      if (!S.natStats.goals) forcePush("nat_firstgoal");
      rec.natGoals = gl; S.natStats.goals += gl;
    }
    if (as) { rec.natAssists = as; S.natStats.assists += as; }
  }

  function simulateOneSeason() {
    var t = curTeam(), lg = curLeague();
    var rec = { age: S.age, teamId: S.teamId, teamName: t ? t.name : "无球可踢",
      color: t ? t.color : null, league: lg ? lg.name : "",
      // 联赛 id 也记一份：球队会升降级，退役时再拿「这支队现在在哪儿」去数
      // 五大联赛赛季数就全错了 —— 那一季你踢的是英冠，跟它后来升上英超没关系
      leagueId: lg ? lg.id : null,
      ovr: S.ovr, role: S.role, apps: 0, goals: 0, assists: 0, cs: 0, ga: 0,
      trophies: [], note: null };
    // 没球可踢的年份工资是零，不是「还是上一季那个数」
    S.seasonWage = 0;

    /* —— 团队的年费 ——
       扣在赛季开头，扣不动就散伙：从最贵的那个开始退，退到付得起为止。
       不让它把余额扣成负数 —— 负债那条线是留给投资失败和罚款的
       （「人财两空」那条结局卡的就是余额为负），请不起人应该是「人走了」，
       不是「欠着人家的钱继续用」。 */
    var fee = staffFee();
    if (fee > 0) {
      var dropped = [];
      while (fee > 0 && S.money < fee) {
        var worst = null;
        for (var si = 0; si < STAFF.length; si++) {
          if (hasStaff(STAFF[si].id) && (!worst || STAFF[si].fee > worst.fee)) worst = STAFF[si];
        }
        if (!worst) break;
        delete S.staff[worst.id];
        dropped.push(worst.name);
        fee -= staffPrice(worst);
      }
      if (fee > 0) { S.money -= fee; rec.staffFee = fee; }
      if (dropped.length) rec.staffGone = dropped.join("、");
    }

    // —— 成长 ——
    var r = growthRange(S.age);
    var raw = r[0] + rnd() * (r[1] - r[0]);
    var mult = S.talent;
    if (lg) mult *= (1 + (lg.rep - 2) * .05);       // 联赛水平越高，练得越快
    if (S.stagnate) mult *= .55;
    if (hasStaff("chef")) mult *= 1.08;             // 私人厨师：练什么都吸收得好一点
    /* 不上场就不会进步 —— 但年轻人在豪门坐板凳是例外。

       原来一律打对折，于是「16 岁升上曼城一线队」变成了一条死路：
       实测那几年场均出场 1.7 场，成长再砍一半，到 24 岁才 70 出头，
       正好够不着续约线。而现实里这批人每天跟世界级的人一起训练，
       长得并不慢 —— 慢的是比赛经验，不是身体和技术。

       所以 23 岁以内、在 rep>=4 的队里当替补/饮水机，折扣从 .5 收到 .85。
       仍然比踢得上球的人慢，但不再是「待在这儿就废了」。
       别的情形一分没动：三十岁的人坐冷板凳照旧打对折，那是真的在荒废。 */
    if (D.ROLES[S.role].rank <= 1) {
      mult *= (S.age <= 23 && t && t.rep >= 4) ? .85 : .5;
    }
    // 越接近天花板越难涨。没有这条，天赋好又留洋的球员三十出头就顶到 99，
    // 一段生涯里冒出 99 的频率高得离谱 —— 90 以上应该是几代人一个。
    // 分子从 105 收到 102：成长曲线抬底之后光靠曲线会把顶也一起抬上去
    // （88+ 从 1.3% 涨到 5%），这里收一档把顶按回去，中位数不受影响。
    // 这两个数是一起调出来的：曲线管中位数，这条管天花板，跑 800 局落在
    // 平均 76.4 / 中位 76 / 88+ 2.3%。只动其中一个都会顾此失彼。
    //
    // 102 → 100（加青训期那一版）：青训淘汰会先把天赋差的刷下去，
    // 于是进到职业期的这批人天赋分布整体偏高，88+ 从 2.3% 涨到 5.7%。
    // 16 岁那年的能力分布本身是对齐了的（p50 43.4 / p90 47.9，跟原来的
    // 42~47 一致），涨的不是起点，是「谁能走到起点」。还是拿这个旋钮按回去。
    if (raw > 0) mult *= Math.max(.16, (100 - S.ovr) / 50);
    // 下坡路不受上面那些影响；体能教练是唯一能在这一段说上话的
    if (raw < 0) mult = hasStaff("fitness") ? .8 : 1;
    S.ovr = clamp(S.ovr + raw * mult, 20, 99);

    /* 作弊码的能力线：从开局那点直着拉到 26 岁的 99，一年抬一档，之后钉在 99
       不吃年龄衰减。

       原来是每期 +12。问题在于「期」不是「年」：极速模式一期三个赛季，
       两步就顶到 99，年表上看不到成长，只看到一个开关被按下去了。
       改成按年龄插值，长 / 普通 / 极速三种节奏走的是同一条线 ——
       快的那档只是一屏里跳过的年份多，斜率不变。

       取 max 是为了让这条线只当地板不当天花板：自然成长、事件加成跑到线上面
       就按高的算，下坡段和事件扣的分则被线接住。 */
    if (S.cheat) {
      // 和 newState 里的起点同一个式子，遗产那一项也得带上，
      // 否则第五世的作弊线会从比实际开局低几点的地方起步。
      var from = clamp(42 + originById(S.originId).ovr +
        (S.legacy ? S.legacy.ovr : 0), 30, 60);
      var line = from + (99 - from) * clamp((S.age - 16) / 10, 0, 1);
      S.ovr = clamp(Math.max(S.ovr, line), 20, 99);
    }

    // —— 出场与数据 ——
    if (S.banLeft > 0) {
      rec.note = "禁赛";
      S.banLeft--;
    } else if (t) {
      var rl = D.ROLES[S.role];
      var apps = rint(rl.apps[0], rl.apps[1]);
      // 二十岁以前就算挂着主力名分，也很少能踢满整个赛季
      if (S.age <= 19) apps = Math.round(apps * .5);
      else if (S.age === 20) apps = Math.round(apps * .78);
      /* 另一头同理：取消退役年龄之后能踢到四十往上，而四十岁的主力
         不可能跟二十八岁那样打满。现实的锚是布冯 40 岁那季 24 场、
         莫德里奇 39 岁 40 场出头、佩佩 41 岁 26 场 —— 名分还在，
         出勤打折。不打这道折的话，多出来的那几年会按巅峰场次记进生涯出场。 */
      else if (S.age >= 43) apps = Math.round(apps * .45);
      else if (S.age >= 41) apps = Math.round(apps * .58);
      else if (S.age >= 39) apps = Math.round(apps * .70);
      else if (S.age >= 37) apps = Math.round(apps * .82);
      else if (S.age >= 35) apps = Math.round(apps * .92);
      /* 作弊码：出场往「历史最佳」那一档抬，二十五个赛季（也就是整段生涯）过千场。
         现实的锚是 C 罗 23 个赛季 1200+、梅西 1100+。

         这一乘只值七十来场，真正把出场数抬上去的是 makeTransfer 那条留洋阶梯 ——
         原来十六岁直接进拜仁、坐六年饮水机，二十五个赛季 860 场；改成按能力
         一档一档走、每到一站都是主力之后，光这一项就到 1067 场。
         剩下这一乘只是把下沿也顶过 1000（实测最低 1029）。

         青年期那两道折扣照打，写在它们后面是有意的：十七岁踢满四十场，年表
         自己就不成立。抬的是巅峰那二十年，不是把少年期一起吹起来。 */
      if (S.cheat) apps = Math.round(apps * 1.05);
      // 营养师：小伤小病少，能出勤的场次多一点
      if (hasStaff("nutrition")) apps = Math.round(apps * 1.05);
      // 停赛按场次扣：吃张红牌是缺两三场，不该让人一整年不见踪影
      if (S.banGames > 0) {
        var miss = Math.min(apps, S.banGames);
        apps -= miss; S.banGames -= miss;
        if (miss > 0) rec.note = "停赛 " + miss + " 场";
      }
      /* q =「这脚有多准」，进球、助攻、零封、失球全按它算。

         分段从 (ovr-45)/45 改成 (ovr-42)/48：**低端抬起来，高端一分不动**
         （ovr 90 两条式子都是 1.0，80 分只差 2%，而 50 分从 .11 抬到 .17）。

         改的原因是青训期那一版之后低端塌了：转正晚的人十七八岁才进成年队、
         起步能力四十出头，q 算出来接近 0，于是「出场少」和「几乎不进球」
         两件事乘在一起 —— 前锋生涯进球 p10 从 147 掉到 91，掉了快四成，
         而 p50 只掉 6%、p90 基本没动。塌的是那一头，就只修那一头。 */
      var q = clamp((S.ovr - 42) / 48, .05, 1.4);
      /* 作弊码：产出也跟着抬。q 是「这脚有多准」，进球、助攻、零封、失球全按它算，
         所以乘在这儿一处就够 —— 四项一起动，方向也一致（门将的失球是 1.7 - q*.9，
         q 越高失得越少），不用分位置各写一遍。

         对的是 GOAT 那一档的射手榜：C 罗 950 球、梅西 870。留洋阶梯改完之后
         前锋是 772 球，这一乘把它送到 965。1.25 是照这个数回推的，不是随手取的整数。 */
      if (S.cheat) q *= 1.25;
      var pr = posRates();
      rec.apps = apps;
      if (posById(S.pos).group === "gk") {
        /* 零封先掷，失球从「没零封的那些场次」里长出来。

           以前这两个数是各掷各的骰子（apps × 一个系数 × 各自的抖动），
           除了共用一个 q 之外互不相关 —— 于是一个赛季可以既零封二十场、
           又丢五十个球，玩家一眼就看出这两栏对不上账。实测生涯零封率 32%
           的同时场均失球 1.26，倒推出来「没零封的那些场比赛平均丢 1.85 个」，
           比现实里最烂的门将还狠。

           现在改成一条链：先掷零封，剩下的场次每场丢多少再乘上去。
           非零封场次的场均失球 1.85 → 1.38（能力越高丢得越少），这一档照现实定：
             切赫  英超 443 场 202 零封 340 失球 → 非零封场均 1.41、总场均 0.77
             布冯  意甲 657 场 302 零封 553 失球 → 非零封场均 1.56、总场均 0.84
           算下来顶级门将场均失球 0.77、保级队门将 1.5，正好是现实的两端，
           而且「零封多」和「失球少」从此是同一件事的两种说法。

           q 在这儿夹到 [0,1]：作弊码会把 q 乘到 1.75，不夹的话系数会掉到 1 以下，
           零封率又高，两头一挤就成了「一个赛季只丢三个球」。 */
        rec.cs = Math.min(apps, Math.round(apps * (.15 + q * .28) * (.8 + rnd() * .5)));
        rec.ga = Math.round((apps - rec.cs) * (1.85 - clamp(q, 0, 1) * .47) * (.9 + rnd() * .2));
      } else {
        /* 射术溢价：80 分往上，产出比 q 那条直线给的还要陡。

           不加这一条的话，一个巅峰 92 分、踢满 1049 场的顶级中锋，
           生涯只有 591 球（场均 .56）—— 而现实里那一档是 C 罗 1200 场 900 球、
           梅西 1100 场 850 球，场均都在 .75 上下。差的正是这一段：
           q 是条直线，可现实里 85 分和 92 分之间隔着的不是七分，
           是「能不能每年进四十个」。

           只给非门将。门将那两项（零封 / 失球）另有自己的公式，
           把这个乘上去会变成「一个赛季只丢三个球」。 */
        var sharp = 1 + Math.max(0, S.ovr - 80) / 40;
        /* 赛季之间的起伏从 (.6~1.5) 收到 (.75~1.3)：均值几乎没动（1.05 → 1.025），
           但把尖峰削掉了。不收的话溢价一叠上去，单季能冒出 75 球 ——
           而现实里的单季纪录是 C 罗那个赛季的 61。总量靠溢价给，
           峰值靠这一条按住，两件事分开管。 */
        var swing = .75 + rnd() * .55;
        rec.goals = Math.round(apps * pr.goal * q * sharp * swing);
        /* 助攻只吃一半溢价。顶级前锋的进球能到九百，可助攻那一头
           现实的顶是梅西 380 上下 —— 全额给会让中场生涯助攻冒到 500。 */
        rec.assists = Math.round(apps * pr.ast * q * (1 + sharp) / 2 * (.75 + rnd() * .55));
      }
      S.totals.apps += rec.apps; S.totals.goals += rec.goals;
      S.totals.assists += rec.assists; S.totals.cs += rec.cs; S.totals.ga += rec.ga;

      /* —— 工资（万元/赛季）——

         原来是 (ovr-45) 的一条直线，封顶两百多万。那跟现实差着一个量级：
         中超限薪前的本土顶薪是税前一千万往上，而按老数值算，生涯累计收入
         封顶才 4159 万 —— 「亿元先生」这个称号在那套数值里是句假话。

         改成幂函数，指数 2.2。现实里工资跟能力从来不是线性的：
         中甲替补和中超核心差的是三十倍，不是三倍。老公式那条直线把
         整个联赛压成了同一档收入，「踢出来」这件事在钱上体现不出来。

           ovr 55 · 中甲保级队    约   35 万
           ovr 70 · 中超中游      约  360 万
           ovr 85 · 中超豪门      约 1300 万   ← 限薪前的本土顶薪就是这个数
           ovr 92 · 英超豪门      约 2400 万
           ovr 99 · 英超豪门      约 3300 万

         国内倍率仍然给得比欧洲二级联赛高（2.6 对 1.5）—— 「出去闯还是
         留下拿钱」那道题的前提没变，只有踢到欧洲上游（rep>=4，倍率 2.4）
         收入才反超国内。

         **抽成函数是为了转会页能标价**：用户说「转会的时候能不能看到哪家
         出了多少钱，好照着给钱多的选」。那个数必须跟真正发到手的是同一个
         公式算的，抄一份迟早对不上 —— 这个坑这个项目踩过两次（见 README
         里校验脚本那一段）。所以发薪和报价单都走 wageAt。 */
      var wage = wageAt(t, lg, S.ovr);
      // 打不上球的年份只拿基本工资 —— 奖金和出场费都在那 45% 里。
      var paid = Math.round(wage * (D.ROLES[S.role].rank >= 2 ? 1 : .55));
      S.money += paid;
      S.seasonWage = paid;
      if (paid > S.peakAnnualWage) S.peakAnnualWage = paid;
      S.careerEarnings += paid;

      // 名气原来只能靠事件涨，导致踢了八年主力的人名气还是 0。
      // 改成场上表现自己会带来关注度，联赛越大放大得越多。
      // 乘 (1 - fame/100)：越红越难再红，否则二十个赛季累加下来人人都是 95。
      // 系数从 .2 收到 .15：进球率调到现实量级之后，同一个前锋一年的
      // 进球+助攻多了三成半，这里不收的话名气跟着整体上浮一档，
      // 而名气又反过来喂 pickOffers 的 pull。收完实测名气曲线跟以前重合。
      var buzz = ((rec.goals + rec.assists) * .15 + rec.apps * .02 + rec.cs * .05)
                 * (1 + lg.rep * .25);
      S.fame = clamp(S.fame + buzz * (1 - S.fame / 100), 0, 100);
    }

    /* —— 伤病 ——
       原来是一条不看年龄的 7%。问题全出在开头那几年：十六七岁刚进梯队就抽到
       「跟腱断裂 -8」，这一局在还没开始的时候就废了 —— 那会儿能力才四十几，
       扣掉的是全部家当，而现实里恰恰是年轻球员伤得最少、恢复得也最快。

       只把开头那几年压下来，二十二岁往后原封不动还是 7% —— 少掉的那几刀是
       真的少了，不往后挪。曾经配平过一版（把它们加到二十五岁以后，总量守恒在 7%），
       被否掉了：那样等于拿年轻时的太平换老年的报销，一段生涯该挨的刀一次不少，
       玩家感觉不到「开局不再无缘无故废掉」这件事。 */
    var injP = S.age <= 18 ? .015
             : S.age <= 21 ? .03 : .07;
    // 私人康复师：伤了恢复得快是一回事，更要紧的是没伤成 —— 概率降三成
    if (hasStaff("rehab")) injP *= .7;
    // 作弊码不吃伤病。!S.cheat 写在 rnd() 前面是有意的：正常局的随机序列一格不差。
    if (t && !S.cheat && S.banLeft <= 0 && rnd() < injP) {
      var inj = rweight(D.INJURIES, function (x) { return x.w; });
      S.ovr = clamp(S.ovr + inj.ovr, 20, 99);
      rec.note = inj.name;
      rec.injury = inj.ovr;
    }

    // —— 俱乐部荣誉 ——
    if (t && D.ROLES[S.role].rank >= 2) {
      var m = S.pendingMult || {}, shaperCupFinal = false;
      // 虎扑版：德比（最低一档，后面排进来的谁都能把它挤掉）
      var shaperRival = !S.cheat && pickRival();
      if (shaperRival && rnd() < 0.2) queueBigMatch("derby", .5, { comp: "德比", opp: shaperRival.name });
      ["league", "cup", "cont", "world"].forEach(function (k) {
        var def = D.TROPHIES[k];
        // 国内那两项走份额（见 shareOf），洲际和世俱杯走绝对概率
        var p = (def.share ? shareOf(t, def) : def.p[t.rep]) *
                (m[k] == null ? 1 : m[k]);
        if (k === "cont" && !lg.cont) return;
        /* 同样是「洲际冠军」，亚冠的竞争强度和欧冠差着量级：
           中超豪门拿亚冠是够得着的事，葡超球队拿欧冠不是。
           系数从 3.5 抬到 9，是跟着欧冠那一档收紧一起调的 —— 收的是欧冠
           （一季 2.19 个冠军收回 0.99，见 data.js），中超豪门够得着亚冠
           这件事不该被顺手收掉：一支中超争冠队还是 1.4%/赛季，跟以前一样。 */
        if (k === "cont") p *= (lg.cont === "亚冠" ? 9 : lg.cont === "欧联" ? 6 : 1);
        /* 作弊码：一半的年份能拿，不是年年满勤 —— 全拿的话奖杯柜糊成一片，
           反而看不出哪座值钱。欧冠是例外：第一座必给，它是 GOAT 三件套之一。 */
        if (S.cheat) p = (k === "cont" && !hasTrophy("欧冠")) ? 1 : .5;
        /* 洲际杯赛的决赛也拆开踢：打进决赛给 2p、决赛赢一半，乘起来还是原来那个 p，
           奖杯柜的厚度不变。只在你是队里正经一员的时候才拆 ——
           常年坐替补席的话，这场球的主角本来就不是你。 */
        if (k === "cont" && !S.cheat && D.ROLES[S.role].rank >= 2 && p > 0) {
          // 虎扑版：从半决赛踢起，赢了紧接着决赛 —— 进半决赛 r × 两场各 s = p
          var sr = Math.min(.9, p * 4), ss = Math.min(.95, Math.sqrt(p / sr));
          if (rnd() < sr && queueBigMatch("semi", ss, { comp: lg.cont + "半决赛", prize: lg.cont + "冠军", next: lg.cont })) return;
        }
        if (k === "cup" && !S.cheat && lg.cup) {
          if (rnd() < Math.min(.9, p * 2)) shaperCupFinal = true;
          return;
        }
        // 虎扑版：争冠拖到最后一轮 —— 提前夺冠 p - s/2，最后一轮 s 赢一半（排不进去就照这一半掷）
        if (k === "league" && !S.cheat && t.rep >= 2 && !PROMOTE[lg.id]) {
          var ts = Math.max(0, Math.min(p, 1 - p, .9)), tu = rnd(), tn = lg.name + "冠军";
          if (tu < p - ts / 2 || (tu < p + ts / 2 &&
              !queueBigMatch("title", .5, { comp: lg.name + "最后一轮", prize: tn }) && rnd() < .5)) {
            rec.trophies.push(tn);
            S.trophies.push({ name: tn, age: S.age, team: t.name });
          }
          return;
        }
        if (rnd() < p) {
          var nm = k === "league" ? lg.name + "冠军"
                 : k === "cup" ? lg.cup + "冠军"
                 : k === "cont" ? lg.cont + "冠军" : "世俱杯冠军";
          rec.trophies.push(nm);
          S.trophies.push({ name: nm, age: S.age, team: t.name });
        }
      });
      if (shaperCupFinal && !queueBigMatch("cup", .5, { comp: lg.cup }) && rnd() < .5) {
        rec.trophies.push(lg.cup + "冠军");
        S.trophies.push({ name: lg.cup + "冠军", age: S.age, team: t.name });
      }
    }

    /* —— 国家队 ——

       原来这里只有一条「能力过线就每季白送 rint(2,5) 场」：不看在队里是不是主力，
       不看在哪个联赛踢，也不看最近有没有比赛。实测 2000 局的后果是 caps 中位数 56、
       六成生涯打到 50 场以上 —— 而现实里 50+ 是十年主力级，李玮锋 112、郑智 108
       是队史前三。等于每段模拟生涯都是郑智量级，「国脚」这件事彻底不值钱了。

       改成掷骰子，四个因子相乘：
         edge  能力比门槛高出多少（高 10 点封顶）—— 门槛本身仍随关系浮动
         roleF 在俱乐部是什么角色 —— 替补席上的人进不了国家队，这是最要紧的一条
         lgF   在哪儿踢 —— 留洋加分，低级别联赛几乎看不见
         age   三十往后让位给新人
       封顶 .9：哪怕全满也不是年年必进。

       门槛从 58 抬到 72，跨度从 10 拉到 12：这两个数是跑出来的。赛季能力的
       中位数是 67、p90 是 80，卡在 58 的话半数以上的赛季 edge 直接顶格，
       骰子形同虚设（实测改成掷骰子之后中位数只从 56 掉到 47）。72 是「国内顶级」
       那条线，跨度 12 意味着能力 84 才算稳进名单。
       实测结果：≥1 场 61%、中位数 8、≥50 场 8.8%、≥70 场 1.5%。 */
    var threshold = 72 - (S.guanxi - 50) * .12;
    var called = false;
    if (!S.banned && S.age >= 18 && t && lg) {
      var edge  = clamp((S.ovr - threshold) / 12, 0, 1);
      var rk    = D.ROLES[S.role].rank;
      var roleF = rk >= 3 ? 1 : rk >= 2 ? .6 : .2;
      var lgF   = lg.rep >= 4 ? 1.15 : lg.cn ? 1 : lg.rep >= 2 ? .8 : .35;
      var callP = clamp(edge * roleF * lgF * (S.age >= 30 ? .8 : 1), 0, .9);
      // 作弊码不掷这一骰，和伤病那段同一个写法：短路在 rnd() 前面，
      // 正常局的随机序列一格不差。
      called = S.cheat || rnd() < callP;
    }
    if (called) {
      var caps = rint(2, 5);
      var star = starPower();
      // 大赛周期按赛季数走，不按年龄 —— 按年龄的话每个存档的「世界杯年」都不一样。
      var cycle = S.seasons.length % 4;
      // 大赛年多打几场：一届正赛加预选赛本来就比平常年份多出小半打比赛。
      // 加在 caps 这个局部变量上（原来直接加在 S.caps 上），下面算国家队
      // 进球要用的是「这一季一共打了几场」，漏掉大赛那两场就少算了一成半。
      if (cycle === 1 || cycle === 3) caps += 2;
      S.caps += caps;
      rec.caps = caps;                 // 逐赛季表和战报要按年显示「这年打了几场国家队」
      /* 第一次入选，一段生涯只有一次。这一条排在 natProduce 前面：
         先接到电话，才谈得上进球。 */
      if (!S.flags._natCalled) { S.flags._natCalled = true; forcePush("nat_firstcall"); }
      natProduce(rec, caps);
      /* 大赛周期对作弊码也照走 —— 一年一届那版一段生涯能摞十几座大力神杯，
         多到没有分量了。四年一届、届届捧杯，二十五个赛季下来五座上下，
         够离谱也还看得出是奖杯。世界杯冠军是 GOAT 三件套之一，所以这里不掷骰子。

         但**能力得先到**。作弊码原来不看能力，那是因为它配的是「每期 +12、
         二十一二岁就 99」那版成长：人还没到能捧杯的年纪就已经满值了，
         门槛写不写都一样。成长改成斜线之后这个洞就露出来了 —— 十九岁、
         能力五十几，大力神杯和金球一起发下来，那份履历自己都不信。
         作弊是「不掷骰子」，不是「不看能力」。 */
      // 虎扑版：世预赛出线战踢在世界杯前一季 —— 出线总概率不变（q ≤ .5 出线全靠这场，过了 .5 一部分直接出线）
      if (cycle === 0 && !S.cheat) {
        var wq = nationalOdds().wcq, wd = Math.max(0, 2 * wq - 1);
        var ws = wq > .5 ? 1 - wd : Math.min(.9, 2 * wq), wu = rnd(), wcSeason = S.seasons.length + 1;
        if (wu < wd) S.wcqPre = { season: wcSeason, ok: true };
        else if (wu < wd + ws) {
          if (!queueBigMatch("wcq", .5, { comp: "世预赛出线战" })) S.wcqPre = { season: wcSeason, ok: rnd() < .5 };
        } else S.wcqPre = { season: wcSeason, ok: false };
      }
      if (cycle === 1) {
        // 世预赛先过一关。没过也是战报里的一行，不是什么都不写。
        // 85 借的是金球那条线：捧大力神杯和拿金球是同一个量级的事。
        // 没到就照正常局掷 —— 十七岁、二十一岁那两届大概率是预选赛出局，
        // 履历上本来就该是这样，一条斜线爬上去的人不该在少年组就世界第一。
        if (S.cheat && S.ovr >= 85) natResult(rec, "世界杯", "冠军");
        else if (S.wcqPre && S.wcqPre.season === S.seasons.length ? S.wcqPre.ok : rnd() < nationalOdds().wcq) {
          var wr = runTournament(WC_ROUNDS, star);
          // 打进决赛：这一季的记录先照常收尾，决赛留到赛季末逐段踢
          if (!(wr.final && queueBigMatch("wc", wr.p, { comp: "世界杯" }))) {
            natResult(rec, "世界杯", wr.final ? (rnd() < wr.p ? "冠军" : "亚军") : wr.stage);
          }
        } else natResult(rec, "世界杯", "预选赛出局");
      }
      if (cycle === 3) {
        // 亚洲杯 24 支队，中国队基本届届都在，直接打正赛。
        // 门槛比世界杯低一档：74 是「国内顶级」那条线（中超 MVP 也卡在这儿）。
        if (S.cheat && S.ovr >= 74) natResult(rec, "亚洲杯", "冠军");
        else {
          var ar = runTournament(ASIA_ROUNDS, star);
          if (!(ar.final && queueBigMatch("asia", ar.p, { comp: "亚洲杯" }))) {
            natResult(rec, "亚洲杯", ar.final ? (rnd() < ar.p ? "冠军" : "亚军") : ar.stage);
          }
        }
      }
    }

    // —— 个人奖项 ——
    /* 作弊码：奖项拿个三成到一半，不是年年满勤。前锋是金靴，门将是金手套。
       中超金靴故意不发 —— 人这会儿在欧冠豪门踢，那块牌子挂上去文不对题。
       金球那一座例外，第一次必给：它是 GOAT 三件套之一，全交给概率的话
       总有那么万分之几的局差在这儿，而作弊码不该有「差一点」。

       能力和联赛的门槛跟正常局那段一模一样，一条不减 —— 作弊码去掉的是
       掷骰子那一步，不是「够不够格」那一步。原因见上面世界杯那条注释。
       按这条线，第一座金球落在能力摸到 85 的那年，也就是二十三四岁。 */
    if (t && lg && S.cheat) {
      var cg = posById(S.pos).group;
      if (lg.rep >= 4 && S.ovr >= 85 && (!hasAward(D.AWARDS.ballon) || rnd() < .35)) {
        addAward(D.AWARDS.ballon);
      }
      if (S.ovr >= 84 && rnd() < .35) addAward(D.AWARDS.afcpoy);
      if (lg.rep >= 4 && cg === "att" && S.ovr >= 85 && rnd() < .45) addAward(D.AWARDS.boot);
      if (lg.rep >= 3 && cg === "gk" && S.ovr >= 85 && rnd() < .45) addAward(D.AWARDS.glove);
    }
    if (t && lg && !S.cheat) {
      var g = posById(S.pos).group;
      // 金球和金靴以前是两条谁也够不着的死线，实测一局都没发出去过：
      //  · 金球要 ovr >= 92，而全站 88+ 只占 2.9%，92+ 更是几乎不出现；
      //  · 金靴要单赛季 24 球，可这套进球公式（apps × rate × q × 抖动）在
      //    绝对核心 + 96 能力的满配下均值也才 15、封顶 24 —— 门槛压在分布的
      //    最外沿，等于数学上不可能。
      // 门槛按现实的射手榜来：欧洲金靴 25 球，中超金靴 20 球。
      // 这两条以前分别是 24 和 12，但配的是一套产出低一档的进球公式，
      // 结果一个永远够不到、一个人人年年拿。进球率调到现实量级之后
      // （见 posRates），这两个数才第一次真的成立：
      // 25 球要能力 88 往上、坐稳绝对核心、还得在五大联赛，
      // 20 球在中超是本土顶级前锋的好年景。
      // 金球门槛 92 → 87：92 在这套成长曲线下几乎不出现（88+ 才 2.9%）。
      // 门将打两五折 —— 史上只有雅辛一个门将拿过金球，不打折的话实测
      // 门将拿得比前锋还勤（2.3% 对 0.9%），门将该去够的是金手套。
      var ballonP = (.06 + starPower() * .24) * (g === "gk" ? .25 : 1);
      if (lg.rep >= 4 && S.ovr >= 85 && rnd() < ballonP) addAward(D.AWARDS.ballon);
      /* 这三条跟着 ROLES 的出场数抬过一轮，但抬的依据是现实里的榜单本身，
         不是按出场倍数换算 —— 换算出来的 42 / 33 / 24 比真实射手榜还狠。
         欧洲金靴这些年常年落在 30~36 球（哈兰德 36、莱万 41 是极值），
         中超金靴 20~30，英超金手套 15~21 场零封（38 轮，加上杯赛差不多 20）。
         所以卡在 35 / 25 / 20：拿到了确实是那一年最好的那个，
         但不至于像 42 球那样一个赛季都够不着。 */
      /* 门槛照现实的榜单定，不按出场数换算 —— 换算出来的 40 / 28 / 22 比真实射手榜还狠。
         欧洲金靴常年落在 30~36 球（哈兰德 36、莱万 41 是极值），中超金靴 20~30，
         英超金手套 15~21 场零封（38 轮，加上杯赛差不多 20）。

         35 这个数会让拿过金靴的人占到一成出头，比原先高出几倍 —— 这是要的：
         顶级射手本来就该反复拿，梅西六次欧洲金靴、C 罗四次，
         「一个赛季只出一个人、一辈子撞上一回」才是不对的。 */
      if (lg.rep >= 4 && g === "att" && rec.goals >= 35 && rnd() < .8) addAward(D.AWARDS.boot);
      if (lg.cn && S.ovr >= 74 && rnd() < .3) addAward(D.AWARDS.cslmvp);
      if (lg.cn && g === "att" && rec.goals >= 25 && rnd() < .45) addAward(D.AWARDS.cslboot);
      if (g === "gk" && lg.rep >= 3 && rec.cs >= 20 && rnd() < .3) addAward(D.AWARDS.glove);
      // 亚洲足球先生评的是全亚洲最好的那一个，在哪个联赛踢都算。
      // 中国球员拿到它，分量等于「亚洲一哥」，所以门槛卡在 80 往上。
      if (!S.banned && S.ovr >= 84 && rnd() < .03 + starPower() * .18) addAward(D.AWARDS.afcpoy);
    }

    runPromotion(rec, t, lg);

    S.maxOvr = Math.max(S.maxOvr, S.ovr);
    rec.ovrEnd = Math.round(S.ovr);
    S.seasons.push(rec);
    S.age++;
    S.seasonsAtClub++;
    if (!inChina()) S.seasonsAbroad++;
    return rec;
  }

  /* 一个赛季只有一个冠军 —— 这一条原来没人管。

     联赛和杯赛的概率表给的是按球队档次定的绝对值，每支队各掷各的：
     实测英超一季期望产出 3.19 个联赛冠军、意甲 2.25 个，而中甲只有 0.08 个。
     用户报的「博洛尼亚甚至有意甲冠军」就是这么来的 —— rep3 一律 16%，
     不管它头上压着国米、AC米兰、尤文、那不勒斯四支更强的队。

     改成按份额分：p(你) = w(你的档次) / Σw(同场竞争的所有队)。
     分配比例照旧（豪门还是最可能夺冠），总量落回一个赛季一个冠军。
     一并修好的还有另一头：中甲、英冠、西乙那些全是弱队的联赛，
     原来一季只有 0.08 个冠军，等于二级联赛几乎从不产生冠军，
     而「拿了联赛冠军就直接升上去」那条路正压在它上面。

     同场竞争的范围看 def.share：
       "league"  同一个联赛的队（升降级会换联赛，所以用 leagueOfTeam 现算）
       "cup"     同一项杯赛的队 —— 足总杯是英超加英冠一起打的，
                 只数英超那 16 支的话，英冠球队夺杯这件事在数上就不成立
     每季算一次，122 支队扫一遍的开销可以忽略，所以不缓存 ——
     缓存反而要处理升降级之后的失效，那才是真的容易错。

     最后再乘一道 cover（见 data.js 的 LEAGUES）：归一的前提是「冠军一定
     出自这儿列的队」，顶级联赛成立，二级联赛不成立 —— 英冠真实 24 支、
     这儿只有 7 支，不打这个折就等于利兹联每季 16.7% 夺冠升级，
     人顺着「冠军 = 直接升上去」一路混进五大联赛。 */
  function shareOf(t, def) {
    var w = def.w[t.rep];
    if (!w) return 0;
    var mine = leagueOfTeam(t), sum = 0, i, x, lg;
    for (i = 0; i < D.TEAMS.length; i++) {
      x = D.TEAMS[i];
      lg = leagueOfTeam(x);
      if (def.share === "cup" ? lg.cup !== mine.cup : lg.id !== mine.id) continue;
      sum += def.w[x.rep] || 0;
    }
    if (sum <= 0) return 0;
    return w / sum * (mine.cover == null ? 1 : mine.cover);
  }

  /* 一个赛季踢完，球队自己的升降级。

     为什么不能只写「夺冠才升级」：二级联赛球队的 rep 是 0 或 1，
     而联赛冠军的概率表 p[0] = 0、p[1] = .02 —— 那样一段生涯里
     升级这件事基本不会发生，等于没做。现实里英冠 24 支上去 3 支（12.5%），
     冠军、亚军直接升，第三到第六名打附加赛，所以这里给的是一条整体概率：
       rep1 的队 16%，rep0 的队 6%，再加上你这颗星带来的最多 12 个点。
     当年真拿了联赛冠军的必定升上去 —— 那正是这次要修的那件事。

     降级只落在顶级联赛里 rep <= 1 的队身上（保级队和刚升上来的那批）：
     基础 26%，你踢得越好队越保得住。现实里 20 支降 3 支，
     而候选本来就是最弱的那五六支，26% 落在这个量级上。

     升降的是球队，不是你：你转会走了，这支队还留在它现在的级别，
     年表里那一季写的也还是当年那个联赛名。 */
  function runPromotion(rec, t, lg) {
    if (!t || !lg) return;
    var up = PROMOTE[lg.id];
    if (up) {
      // 拿了联赛冠军就是直接升上去，没有附加赛这一说
      if (rec.trophies.indexOf(lg.name + "冠军") >= 0) return promote(rec, t, up);
      var p = clamp(.06 + t.rep * .1 + starPower() * .12, 0, .45);
      /* 附加赛这条路要么整个走完，要么根本不走 —— 不能「先掷一次附加赛，
         没进附加赛再掷一次能不能升级」，那样一年有两次机会，升级率直接翻倍。
         走关键战时：进决赛 2p × 决赛赢一半 = p，跟不走关键战时那一掷完全等价。 */
      if (canStage()) {
        if (rnd() < Math.min(.9, p * 2)) {
          if (queueBigMatch("promo", .5, { comp: "升" + leagueById(up).name + "附加赛" })) S.bigQ[0].fromLeague = lg.id;
          else if (rnd() < .5) promote(rec, t, up);     // 虎扑版：这一季排了更大的一场，附加赛照原来的掷法
        }
        return;
      }
      if (rnd() < p) promote(rec, t, up);
      return;                       // 同一年不可能又升又降
    }
    var down = DROP[lg.id];
    if (down && t.rep <= 1) {
      /* 当年的联赛冠军不降级。

         升级那一半一开始就写了「拿了联赛冠军就直接升上去」，降级这一半却
         没有对应的一句 —— 于是 rep1 的队先按 2% 掷中了德甲冠军，接着又按 26%
         掷中了降级，年表上就出现了「德甲冠军」和「降入德乙」同一行。
         用户报的正是这个：「带队波鸿拿到了德甲冠军，然后同一个赛季降级啦」。

         只挡联赛冠军，不挡杯赛冠军 —— 拿了足总杯照样掉下去是真事
         （维冈 2013 那一年就是），那种同一行读起来是故事，不是 bug。 */
      if (rec.trophies.indexOf(lg.name + "冠军") >= 0) return;
      var pdrop = clamp(.26 - starPower() * .12, .06, .3);
      // 保级战同理：踢了这场就以它为准，输了才掉下去（进保级战 2p × 输一半 = p）
      if (canStage()) {
        if (rnd() < Math.min(.9, pdrop * 2)) {
          if (queueBigMatch("drop", .5, { comp: lg.name + "保级战" })) S.bigQ[0].fromLeague = lg.id;
          else if (rnd() < .5) relegate(rec, t, down);   // 虎扑版：同上
        }
        return;
      }
      if (rnd() < pdrop) relegate(rec, t, down);
    }
  }

  /* 升降级这两种关键战要不要摆出来给玩家踢。

     光看「是不是主力」不够：保级队的主力年年打保级战，实测一段生涯能摊上
     十一场，「关键战」三个字就不值钱了。所以再加一道总量闸 —— 一段生涯里
     这类关键战最多三场，超了就回到掷骰子那条路。两条路的升降级概率是一样的
     （见上面的注释），所以这道闸只改「你亲自踢到几场」，不改球队的命运统计。 */
  function canStage() {
    return D.ROLES[S.role].rank >= 3 && (S.bigStaged || 0) < 3;
  }

  function promote(rec, t, up) {
    S.leagueOf = S.leagueOf || {};
    S.leagueOf[t.id] = up;
    rec.move = "升上" + leagueById(up).name;
  }
  function relegate(rec, t, down) {
    S.leagueOf = S.leagueOf || {};
    S.leagueOf[t.id] = down;
    rec.move = "降入" + leagueById(down).name;
  }

  function addAward(name) {
    S.awards.push({ name: name, age: S.age });
  }

  // 下面两个只有作弊码用：它要给 GOAT 那三件套保底一次，之后才交给概率
  function hasAward(name) {
    for (var i = 0; i < S.awards.length; i++) if (S.awards[i].name === name) return true;
    return false;
  }
  function hasTrophy(sub) {
    for (var i = 0; i < S.trophies.length; i++) {
      if (S.trophies[i].name.indexOf(sub) >= 0) return true;
    }
    return false;
  }

  /* 一期本来是一个 for 循环跑到底的。关键战（决赛、附加赛、保级战）要在赛季中间
     把控制权交回给玩家，所以拆成了「可续跑」的两段：进度存在 S.period 上，
     踢完那场球再从断点接着跑。存档存的是 S，所以中途刷新页面也回得来。 */
  function runPeriod() {
    S.period = { n: MODES[S.mode].seasons, left: MODES[S.mode].seasons, recs: [] };
    S.role = computeRole();
    return runPeriodStep();
  }

  function runPeriodStep() {
    var P = S.period;
    while (P.left > 0 && S.age < AGE_STOP) {
      P.recs.push(simulateOneSeason());
      P.left--;
      /* 地位修正每**赛季**衰减一半，事件的影响不会永远挂着。

         这条原来放在 finishPeriod 里，按「期」衰减 —— 而一期在极速模式是
         三个赛季。同一条「下放二队」，长模式压你一个赛季，极速模式压你三个，
         而地位直接决定出场数，出场太少又会攒 lowSpell 触发「俱乐部不续约」。
         用户的话：「三年选一次的概率和一年选一次的不一样，三年选一次很难留下来」。

         别的按期结算的量（清白、名气、关系）本来就乘着赛季数 n，只有这一个
         是按次数算的，所以它是三种节奏之间唯一一处真正不公平的地方。
         挪进赛季循环之后，长模式一格没变（它本来就是一期一赛季），
         普通和极速里事件的影响衰减得跟长模式一样快。 */
      S.roleAdjust = S.roleAdjust > 0 ? Math.floor(S.roleAdjust / 2)
                                      : Math.ceil(S.roleAdjust / 2);
      S.role = computeRole();
      // 这一季末排了一场关键战：停在这儿，等它踢完再回来接着跑
      if (S.bigQ && S.bigQ.length) { bigMatchOpen(); return null; }
    }
    return finishPeriod();
  }

  function finishPeriod() {
    var P = S.period, n = P.n, recs = P.recs;
    S.period = null;
    S.pendingMult = null;

    // 清白每期自然往下掉，在国内掉得更快。
    // 这是刻意的：不做选择也在做选择 —— 饭局、人情、睁一只眼闭一只眼，
    // 光是待在里面就会沾上。没有这条衰减，测下来一半玩家退役时清白还在 80 以上，
    // 反腐事件等于摆设，整个「清白」属性也就白设了。
    S.clean = clamp(S.clean - (inChina() ? 2.2 : .6) * n, 0, 100);
    // 名气会退潮：不再出现在场上，很快就没人提你
    // 公关团队养着的时候，热度不会自己凉下去
    S.fame = clamp(S.fame - (hasStaff("pr") ? .35 : 1.5) * n, 0, 100);
    // 关系反过来，是熬出来的：在这个圈子里待得越久，认识的人越多。
    // 不给这条自然增长的话，事件里的负数会把它一路摁到 0，这条线就废了。
    S.guanxi = clamp(S.guanxi + (inChina() ? 1.6 : .5) * n, 0, 100);

    if (S.contractLeft > 0) S.contractLeft--;
    if (S.lockAbroad > 0) S.lockAbroad--;
    if (D.ROLES[S.role].rank <= 1) S.lowSpell++; else S.lowSpell = 0;
    return recs;
  }


  /* ==================== 转会 ==================== */

  function doTransfer(teamId, silent) {
    var t = teamById(teamId);
    if (!t) return;
    S.teamId = teamId;
    S.seasonsAtClub = 0;
    S.roleAdjust = 0;
    S.lowSpell = 0;
    S.stagnate = false;
    S.contractLeft = contractYears();
    S.loanFrom = null;                 // 正经转会一律解除租借关系
    if (S.clubsPlayed.indexOf(teamId) < 0) S.clubsPlayed.push(teamId);
    if (!silent) S.flags._justMoved = true;
  }

  /* ==================== 外租 ====================

     被租出去踢一期。跟转会的区别只有两条：记住母队，而且只签一期 ——
     一期结束就回母队再谈一次（见 nextStep 里那段）。

     租借目的地不走 pickOffers：那条线问的是「谁看得上你」，而外租问的是
     另一件事 —— 哪支队会让你**踢上球**。所以直接按 roleAtTeam 挑：
     去了至少是轮换，而且不能比母队还高档（豪门之间不互相租人）。

     出场记录、进球、奖杯全算租借那支队的，clubsPlayed 也照记 ——
     你确实为他们踢过。代价是「一人一城」那条结局会因此够不着，
     这是实情，不做特殊处理。 */
  function loanTargets(n) {
    var cur = curTeam();
    if (!cur) return [];
    var curLg = leagueOfTeam(cur);
    var pool = D.TEAMS.filter(function (t) {
      if (t.id === cur.id) return false;
      if (t.rep >= cur.rep) return false;                 // 只往下租
      var lg = leagueOfTeam(t);
      // 跨国租借是常事，但别把人从英超租去中甲：留在同一个大区里
      if (lg.cn !== curLg.cn) return false;
      return D.ROLES[roleAtTeam(t)].rank >= 2;            // 去了至少是轮换
    });
    if (!pool.length) return [];
    /* 挑「去了能当主力」的那一档，同档里随机。按 rank 降序再按 rep 降序：
       同样能踢上球的话，去档次高的那支更值。 */
    pool.sort(function (a, b) {
      var ra = D.ROLES[roleAtTeam(a)].rank, rb = D.ROLES[roleAtTeam(b)].rank;
      return rb - ra || b.rep - a.rep;
    });
    var head = pool.slice(0, Math.min(pool.length, 8));
    shuffle(head);
    return head.slice(0, n);
  }

  function doLoan(teamId) {
    var from = S.teamId;
    doTransfer(teamId, true);
    S.loanFrom = from;
    // 租约就一期。写 2 是因为窗口开在「还剩一期」（见 nextStep 的 expired）——
    // 写 1 的话人还没上场，下一步就直接弹「租借期满」了
    S.contractLeft = 2;
  }

  /* 母队愿不愿意再等你一年。

     wantsYou 那把尺子问的是「现在签你划不划算」，对自家青训升上来的
     年轻人不成立：曼城的续约线是 80.5 分，而一个 22 岁的青训生有 66 分 ——
     按那把尺子，从青训升上一线队的人一个也留不住，实测平均 20.5 岁被放走。
     现实里俱乐部对自家孩子的耐心长得多，长到二十三四岁才做决定。

     所以自家青训出身、23 岁以内的，母队一定愿意再签一期。过了这个岁数
     就回到跟所有人一样的那把尺子 —— 耐心是有限的，这条只是把限度写对。 */
  function homegrownPatience(t) {
    return !!t && S.youthTeamId === t.id && S.age <= 23;
  }

  /* 「转会市场上你值几分」。能力为主，名气和荣誉各自封顶（理由见 pickOffers），
     年龄往下压。抽出来是因为它有第二个用处：判断现在这支队还愿不愿意再签你一期。

     一支队要人的下沿写成 need - 5（need = 48 + rep*7.5），报价和续约共用 ——
     这条线之前只管新报价，续约那边完全没门槛，于是能力掉到 37 的四十三岁老将
     可以年年点「留在原队」，球队年年答应。取消退役年龄之后这个洞才显出来：
     实测 36% 的人踢到 42 岁往上、挂靴那年平均能力 37。 */
  function attractPull() {
    return S.ovr
         + Math.min(10, S.fame * .08)
         + Math.min(12, S.trophies.length * .8)
         - agePenalty(S.age);
  }
  /* 年龄在转会市场上要扣多少分。原来是 (age-29)×2.4 一条直线，
     直线在 41 岁硬上限那会儿够用（后面的路本来就被截断了）；取消上限之后
     它的尾巴太平 —— 实测 36% 的人踢到四十往上，而现实里那是极少数。

     改成三十三岁之后加速，对的是现实里身价的那道断崖：三十出头还能签
     三四年长约，三十五往后基本一年一签，四十岁只剩低级别联赛还愿意谈。
     斜率 4.5 是量出来的 —— 再陡一点四十岁就整个消失了（用户要的恰恰是
     「四十岁还有七十多能力，低级别联赛还能踢」），再缓一点四十三岁遍地都是。 */
  function agePenalty(age) {
    if (age <= 29) return 0;
    if (age <= 33) return (age - 29) * 2.0;
    return 8 + (age - 33) * 4.5;
  }
  function teamNeed(t) { return 48 + t.rep * 7.5; }

  /* 低级别球队对年龄宽容得多，所以年龄那笔扣分要按球队档次退回一部分。

     没有这一条的话，「踢得越老」在数值上严格等于「能力越高」：
     42 岁的年龄惩罚是 48.5 分，要够着最弱那支队的门槛就得有 69 的能力，
     而 42 岁还有 69 分的人巅峰必然在 88 往上 —— 于是「平庸但长寿」
     这种人在这套机制里根本不存在，「常青树」那条结局实测 41 次满足、
     0 次命中，全被金球和中国梅西抢走。

     现实里不是这样：中乙、英乙、意丙的更衣室里总有几个三十八九岁的老将，
     他们靠的不是能力，是便宜、是经验、是还能跑。用户那句
     「我 40 岁还有七十多能力值，低级别联赛还能踢嘛」说的就是这件事。
     rep0 退回 36% 的年龄惩罚，rep1 24%，rep2 12%，rep3 往上一分不退 ——
     争冠队和豪门照旧只看你现在还剩多少。
     系数是量出来的：.22 那版退得太狠，42 岁以上退役从 1.8% 一路涨到 18%，
     低级别联赛成了养老院；.12 落在 5% 上下，「还在中甲踢的四十二岁老将」
     变回一件少见但确实有的事。 */
  function ageForgive(t) {
    return Math.max(0, 3 - t.rep) * agePenalty(S.age) * .12;
  }
  // 这支队眼里你值几分（年龄那笔按它的档次退过）
  function pullAt(t) { return attractPull() + ageForgive(t); }

  /* 一份新合同签几期。跟年龄走：三十岁往后没有俱乐部给你签四年长约，
     三十四往上是一年一续 —— 这不只是味道。一「期」在极速模式是三个赛季，
     四期长约等于十二年里没有任何一道关卡，取消退役年龄之后就变成
     「合同保着你踢到四十七岁」。老将期必须频繁地重新问一遍「还有没有人要你」。
     续约（choose 里的 stay）也走这儿 —— 那边原来另抄了一句 rint(2,4)，
     等于「留在原队」还能拿到四年长约，洞从那儿漏回来。 */
  function contractYears() {
    return S.age >= 34 ? 2 : S.age >= 30 ? rint(2, 4) : rint(3, 5);
  }
  /* 这支队现在还看得上你吗（续约用的就是这条线）。

     自家青训出身的，这支队对你的尺子永远松 8 分 —— 不是 23 岁以内才松。
     这一条是「一人一城」那条路的地基：没有它，曼城的续约线是 80.5 分，
     一个从曼城青训升上来的人到 24 岁只有 70 出头，必定被扫地出门。
     实测死守曼城（每次都点「留在曼城」）只有 6.7% 能待到退役，
     88.6% 被赶走，其中三分之二正好卡在 24-25 岁那一下 —— 也就是
     homegrownPatience 到期的那一年。用户要的正是这条路：
     「我想要从开头到退役就完全待在一支队的生涯」。

     8 分是「一档半」的量：够让一个长到 73 分的青训生留在曼城，
     不够让 60 分的人赖着不走。别家俱乐部一分不松 —— 转会走了再想
     一人一城，本来就不成立。 */
  function wantsYou(t) {
    var bar = teamNeed(t) - 5;
    if (t && S.youthTeamId === t.id) bar -= 8;
    return pullAt(t) >= bar;
  }

  // 生成报价。核心是「吸引力」pull：能力为主，名气和荣誉加成。
  // 海外球队要求更高一截 —— 这条是刻意的，国内球员出去比留下难得多。
  function pickOffers(count, opt) {
    opt = opt || {};
    // 名气和荣誉给你加分，但不能替代能力，所以这两项各自封顶。
    // 以前是 fame * .12 + trophies * 1.2，两项都没有上限：在国内豪门踢十年
    // 攒下二十座奖杯、名气拉满，光这两项就顶 36 分 —— 能力六十几的人 pull 也能
    // 摸到九十，于是收到了顶级豪门的报价。封顶之后这两项最多值 14 分。
    // 封顶 10 + 12：名气和荣誉仍然是留洋路上的推力（压太狠会把整条留洋线
    // 一起压没 —— 收到 6+8 那版实测五大联赛的赛季少了四成），但它们
    // 再也顶不出「六十几分的吸引力等于九十分」那种事。真正的底线在下面
    // 那条按能力卡的硬门槛上，那条不看名气也不看奖杯。
    var pull = attractPull();
    var cur = curTeam();
    var curLg = curLeague();
    var curRep = curLg ? curLg.rep : 1;
    // 留洋是一级一级爬的：中超的球员不会凭空收到西甲的报价，
    // 得先去荷甲葡超这类跳板站稳，下一档才会看你。
    // 只有真正拔尖的（82+）才允许一次跨两级。
    var maxJump = S.ovr >= 82 ? 2 : 1;

    function build(jump) {
      return D.TEAMS.filter(function (t) {
      if (cur && t.id === cur.id) return false;
      var lg = leagueOfTeam(t);
      var need = teamNeed(t);
      if (!lg.cn) {
        if (opt.forceAbroad) { /* 事件强制出国，放宽 */ }
        else if (S.lockAbroad > 0) return false;
        // 从没出过国的，门槛高一大截 —— 但 +8 那版把整条留洋线卡得太死：
        // 五大联赛的赛季只占 2%，而「欧洲金靴」这类奖项只在那儿发，
        // 于是门槛写得再合理也没人够得着。收到 +5。
        // 注意这条松开的是「能不能出去」，豪门那道按能力卡的硬门槛没动。
        need += (S.seasonsAbroad > 0 ? 3 : 5);
        // 大牌经纪人：那几个电话他打得通，门槛整体降一档
        if (hasStaff("agent")) need -= 3;
      }
      if (opt.forceAbroad && lg.cn) return false;
      if (opt.chinaOnly && !lg.cn) return false;
      if (opt.maxRep != null && t.rep > opt.maxRep) return false;
      // 上游球队认的是能力本身，不是履历。这条不走 pull，直接卡能力，
      // 因为下面那三次逐级放宽（build(maxJump+1) / build(9)）会把联赛阶梯整个松开，
      // 而「六十几分的人收到皇马报价」正是从那个兜底漏出来的。
      // 争冠队要 74、豪门 78、顶级豪门 82。名气和奖杯堆得再高也过不了这一关。
      // 斜率是量出来的：68 + rep*2.5 那版把 rep3 卡到 75.5，而荷甲葡超的 rep3
      // 正是留洋第一站，跳板一卡死，五大联赛的赛季直接少三成。
      if (t.rep >= 3 && S.ovr < 62 + t.rep * 4) return false;
      if (lg.rep > curRep + jump) return false;        // 阶梯：一次最多往上跨这么多
      /* 下沿走 pullAt（年龄那笔按球队档次退过），上沿走原始 pull。
         两头用不同的数是有意的：低级别队愿意要一个四十岁的老将（下沿放宽），
         但不能因此反过来判定「你看不上人家」—— 上沿是玩家这边的挑剔，
         跟对方对年龄宽不宽容没关系。 */
      return pullAt(t) >= need - 5 && pull <= need + 26;
      });
    }

    // 阶梯卡太死会出现「一家报价都没有直接退役」，所以逐级放宽兜底
    var pool = build(maxJump);
    if (!pool.length) pool = build(maxJump + 1);
    if (!pool.length) pool = build(9);
    if (!pool.length) return [];
    var out = [], used = {};
    for (var i = 0; i < count * 4 && out.length < count; i++) {
      var t = rweight(pool, function (x) {
        var need = teamNeed(x);
        return 1 / (1 + Math.abs(pull - need) * .35);
      });
      if (t && !used[t.id]) { used[t.id] = 1; out.push(t); }
    }
    /* 心仪球队保底。放在最后一步、只认 pool 里的：上面那三道硬门槛
       （能力线、联赛阶梯、pull 上下沿）它一条都绕不过去 ——
       够不着尤文的人还是够不着，但够得着的那一年，报价单上一定有它。 */
    pinDream(out, pool);
    /* 国内保底：人本来就在国内踢的时候，报价单上至少留一家国内球队。

       用户报的「没有一路留在中超的选项」就是这儿漏的。池子里明明有国内的队，
       但报价是从池子里加权随机抽三家 —— 海外球队数量压倒性地多，抽空是常事。
       实测（tools/_stay-china.js，一律选国内的打法跑 300 局）14% 的生涯
       中途撞上「一家国内的都没有」，只能被逼出国：
         · 一半在三十七八岁那几年 —— 国内最低只有中甲 rep1，海外还有
           英冠德乙那批 rep0，年龄惩罚退得更多，于是老将在国外反而够得着；
         · 另一半在二十四五岁被事件逼着走的那一下。
       两种都不该逼人出国：「走」说的是离开这家俱乐部，不是离开这个国家。

       只在人当下就在国内时生效 —— 在西甲踢球的人不该每次都收到中超报价，
       那条回国的路本来就该由事件（cn_return 那几条）来开。
       替换的是末位，跟 pinDream 同一套规矩；心仪球队要是国内的，
       上一步已经把这件事办了，这儿就不再动它。 */
    if (!opt.forceAbroad && inChina()) pinHome(out, pool);
    return out;
  }

  /* 报价单上至少一家国内球队。只认 pool 里的（那三道硬门槛一条都不绕），
     挑「够得着的里面档次最高的那家」而不是随机 —— 保底给的是一条出路，
     不该再掷一次骰子决定这条出路是中甲还是中超。 */
  function pinHome(out, pool) {
    var i;
    for (i = 0; i < out.length; i++) if (leagueOfTeam(out[i]).cn) return out;
    var best = null;
    for (i = 0; i < pool.length; i++) {
      var t = pool[i];
      if (!leagueOfTeam(t).cn) continue;
      if (!best || t.rep > best.rep) best = t;
    }
    if (!best) return out;
    // 末位是随机凑数的那个；心仪球队正好在末位时往前挪一格，别把它挤掉
    var slot = out.length - 1;
    if (S.dreamId && out[slot] && out[slot].id === S.dreamId && out.length > 1) slot--;
    if (out.length) out[slot] = best; else out.push(best);
    return out;
  }

  /* 报价单上的两个数：这家开多少年薪、去了能踢上什么位置。
     只读不写，界面渲染时现算 —— 存进 pending 的话，一个 pending
     要多带三家队的快照，存档和服务端重放都得跟着改，不值。 */
  function offerBrief(teamId) {
    var t = teamById(teamId);
    if (!t) return null;
    var lg = leagueOfTeam(t);
    var r = roleAtTeam(t);
    return {
      wage: Math.round(wageAt(t, lg, S.ovr)),
      role: r,
      roleName: D.ROLES[r].name,
      // 这家把你买走要付给现东家多少（欧元）。渲染见 game.js 的 feeLine
      fee: transferFee(teamId)
    };
  }

  function offerOption(t, tag) {
    var lg = leagueOfTeam(t);
    return {
      teamId: t.id, team: t,
      label: "加盟 " + t.name,
      info: lg.name + " · " + ["保级队", "中下游", "中游", "争冠", "豪门", "顶级豪门"][t.rep],
      tag: tag || null
    };
  }

  /* ==================== 青训期（12 岁起）====================

     开局年龄从 16 提前到 12 之后多出来的一段。跟职业生涯是两套东西：
     没有工资、没有出场、没有奖杯，只有「练得怎么样」和「会不会被刷下去」。
     所以它不走 runPeriod / simulateOneSeason，单开一条短的。

     结构（用户定的）：
       12 岁    选一支梯队 —— 本省 / 邻近 / 外地三家中国队，外加一条「送出国踢」
       每一年   长本事、掷一次淘汰、可能撞上一件 kid 事件
       16 岁起  够得着成年队就可以走人，够不着就在梯队再练一年
       21 岁    还没转正的，这条路就走到头了

     一年一步，不按 MODES 的期长压缩 —— 极速模式一期三个赛季，青训统共
     没几年，压缩掉等于没有这一段。

     淘汰是这一段的重点，也是用户要的那个梗（「很多人是12岁就退役了」）。
     现实里青训淘汰率高得吓人，但游戏里不能照抄 —— 开局连死几局没人会
     再点第五次。**校准目标是整段刷掉一成**（先做到 27%，用户嫌高，
     一句「百分之十就行了」定的这个数），且越往后越狠：
     十二岁刚进去不会马上赶人，十四五岁那两年才是真正的选材关口。
     梯队之间的梯度保留：中甲小队 4%、中超豪门 13%、拉玛西亚那一档 20% 上下。 */
  var YOUTH_ADULT_AGE = 16;      // 满这个岁数才谈得上进成年队
  /* 试过松到 40，想借此把低端的出场补回来 —— 没用：出场 p10 一分没动
     （374），进球 p10 反而更低。低端那批人的生涯短不是因为转正晚，
     是因为退役早（老将期出场折扣 + 合同变短，都在这一版里）。
     所以门槛留在 42，「16 岁不一定就走」这件事保持它该有的分量。 */
  var YOUTH_ADULT_OVR = 42;
  var YOUTH_LAST_AGE = 21;       // 还在梯队里的，到这年就没下文了

  function youthTeam() { return teamById(S.youthTeamId); }

  // 这支队的青训营叫什么。有名的写专名（拉玛西亚、卡斯蒂亚……），
  // 其余一律「<队名> 梯队」—— 中国那些虚构队名也走这条兜底
  function academyName(t) {
    if (!t) return "青训队";
    return t.academy || (t.name + " 梯队");
  }

  /* 梯队强不强，直接看那支一线队的 rep。
     豪门的青训营练得快（好教练、好场地、好对手），也刷得最狠
     （一个年龄段几十个孩子，每年走一批）；保级队的梯队反过来 ——
     没什么可学的，但也没人急着赶你走。
     海外梯队在同 rep 之上再快一档：那正是这条路花钱买来的东西。 */
  function youthGrow(t) {
    if (!t) return 1;
    var g = .86 + t.rep * .06;
    if (!leagueOfTeam(t).cn) g += .06;
    return g;
  }
  /* 淘汰倍率。斜率从 .26 收到 .06 —— 收的是**豪门梯队那一头**。

     原来 rep5 的倍率是 1.75，是保级队梯队（.45）的 3.9 倍，叠上选材线
     本身也跟着 rep 抬（youthBar 里的 +rep×1.2），一个进了曼城学院的孩子
     四年下来被刷掉 14.5%，愿意留在梯队等报价的话一路累到 22.3%
     （用 tools/lib-human.js 那份「像人」的打法量的，不是乱选）。
     用户的话：「中途被刷太多了，降到百分之八到十」。

     现在 rep5 是 .75，仍然是保级队梯队的 1.7 倍 —— 豪门青训还是更难留下，
     只是不再是一半人踢不到十六岁。低级别那头基本没动（rep0 一分没变），
     所以「青训期被刷掉」那六条结局照旧够得着，只是不再由豪门那条路包办。 */
  function youthCut(t) { return t ? .45 + t.rep * .06 : 1; }

  /* 这一年的选材线。12 岁 29.5，一年一档往上抬；满 16 岁之后放缓 ——
     那之后留在梯队的都是「还没够着成年队」的人，再按原斜率抬下去
     等于两三年内把他们全刷光，而现实里这批人是慢慢熬的。

     **线要跟着梯队档次走**（+rep×1.7）。第一版没有这一项，结果是
     rep0 的小队淘汰率反而最高（46.7% 对豪门的 40%）—— 因为 grow 低、
     能力落后、gap 大，那点 cut 倍率的优势被 gap 整个盖过去了，
     跟「豪门梯队刷得最狠」正好相反。把线本身抬起来才对得上：
     拉玛西亚的选材标准就是比中甲梯队高，同样的孩子在那儿留不下来。 */
  function youthBar(age, t) {
    var rep = t ? t.rep : 2;
    var base = age <= YOUTH_ADULT_AGE
      ? 29.5 + (age - 12) * 4.3
      : 29.5 + 4 * 4.3 + (age - YOUTH_ADULT_AGE) * 2.6;
    return base + rep * 1.2;
  }

  // 被刷掉的概率。差得越多越危险，梯队的 cut 倍率再乘一道。
  function youthCutP(age) {
    var t = youthTeam();
    var gap = youthBar(age, t) - S.ovr;
    if (gap <= 0) return 0;
    // 12 岁那年减半：刚进去就赶人不合情理，也让第一步不至于劝退
    var yearMult = age <= 12 ? .5 : age >= 14 ? 1.15 : 1;
    return clamp(gap * .0052 * youthCut(t) * yearMult, 0, .55);
  }

  /* 12 岁那一步的四个选项：本省一家、邻近一家、外地一家，外加送出国。

     前三家复用 makeAcademy 那套就近选材的规矩（本省的队必到，
     新疆那种本省没有职业队的只能从邻近里凑）—— 区别是这一步挑的是
     梯队，不看 maxRep：十二岁进哪家青训营跟家里的人脉关系不大，
     真正的门槛在后面那几年的淘汰上。

     第四个是海外梯队。落点按家底分档：钱多的够得着大球队的青训营
     （拉玛西亚、卡斯蒂亚那一档），钱少的只能去欧洲小球会 ——
     用户原话「送出国踢就去其他小球队梯队或者大球队梯队」。 */
  function makeYouthOffers() {
    var pool = D.TEAMS.filter(function (t) { return leagueOfTeam(t).cn; });
    var near = pool.filter(function (t) { return isNear(S.originId, t.id); });
    var far = pool.filter(function (t) { return !isNear(S.originId, t.id); });
    var out = [], used = {};
    function take(from, n) {
      var guard = 0;
      while (n > 0 && from.length && guard++ < 60) {
        var t = rpick(from);
        if (used[t.id]) continue;
        used[t.id] = 1; out.push(t); n--;
      }
      return n;
    }
    var homes = (HOME_TEAMS[S.originId] || []).map(teamById).filter(Boolean);
    if (homes.length) { var h = rpick(homes); used[h.id] = 1; out.push(h); }
    var left = take(near, 3 - out.length - 1);
    take(far, 1 + left);
    if (out.length < 3) take(near.concat(far), 3 - out.length);
    shuffle(out);
    pinDream(out, pool);              // 心仪球队要是国内的，这三家里必有它

    /* 海外那一家。家底 30 万往上够得着 rep4-5 的青训营，
       否则是 rep1-2 的小球会 —— 出得起多少钱，决定了落在哪一档。 */
    /* 分档从 (rep>=4 / rep1-2) 改成 (rep>=3 / rep<=2)：原来那两档中间漏着
       rep3（荷甲、葡超、沙特联，32 支）、下面还漏着 rep0（4 支），
       合起来 36 支海外球队的青训营是任何人都进不去的 —— 心仪球队选了波尔图
       也没用，十二岁那一步永远看不到它。用户要的是「所有球队都能做到
       一人一城」，那第一步就不能有进不去的门。
       两档现在把 0-5 全覆盖，钱那条线本身没动。 */
    var rich = S.money >= 30;
    var away = D.TEAMS.filter(function (t) {
      var lg = leagueOfTeam(t);
      if (lg.cn) return false;
      return rich ? t.rep >= 3 : t.rep <= 2;
    });
    /* 心仪球队是海外的，就走这一格 —— **不看家底**，任何一档都摆出来。

       用户的话：「全部开放吧，出生地只要选了心愿球队，就能在 12 岁选到
       那里的青训」。上面那个 rich 分档管的是随机抽到哪一档（钱多的抽豪门
       青训营，钱少的抽小球会），它继续管没指定心仪球队的那些局；
       但一个新疆出身的巴萨球迷，不该因为家里没钱就连这个选项都看不见。

       钱那一关没有消失，只是挪到了后面：送出国要扣 YOUTH_ABROAD_FEE
       （45 万），家底不够就直接扣成负数 —— 那正是「砸锅卖铁一场空」
       那条结局要说的事。够不着变成了「够得着，但要拿家底去赌」，
       这比「看都看不见」诚实得多。 */
    var pinPool = D.TEAMS.filter(function (t) { return !leagueOfTeam(t).cn; });
    if (away.length) { out.push(rpick(away)); pinDream(out, pinPool); }

    S.pending = {
      type: "youth_path",
      offers: out.map(function (t) { return t.id; }),
      // 最后那家是海外的，界面要标出来「这条要花钱」
      abroadIdx: away.length ? out.length - 1 : -1
    };
  }

  /* 走一年青训：长本事、记一行年表、掷一次淘汰。
     返回 true 表示被刷掉了（调用方要立刻收场）。 */
  function runYouthYear() {
    var t = youthTeam();
    var r = growthRange(S.age);
    var raw = r[0] + rnd() * (r[1] - r[0]);
    /* 天赋在青训期只算一半（(1+talent)/2）。全额吃的话四年下来
       16 岁的能力从 41 一路铺到 59 —— 起步 59 的人后面能长到 88 往上，
       顶端整个通胀。这一段该拉开的是「进了哪家青训营、遇上了什么事」，
       天赋的复利留给职业期那二十年慢慢兑现。 */
    var mult = (1 + S.talent) / 2 * youthGrow(t);
    /* 青训期自己一条阻尼，不共用职业期那条 (102-ovr)/50。

       两个原因。一是那条在这儿是**加速器**：它写的时候最低起点也有四十几分，
       系数超不过 1.16，而青训期 ovr 才二十几，算出来 1.5 倍 ——
       一个用来压制巅峰的系数反过来把青训期吹起来了（实测四年长 32 分、
       16 岁就 55 分，淘汰率掉到 1.5%）。

       二是这一段真正要压的是**早熟**。不加这条的话 16 岁能力 p90 到 51
       （原来的开局上限是 47），起步高四五分的人靠二十年复利全都冲进 88+，
       实测巅峰 88 分以上从 2.3% 涨到 8.4%，顶端整个通胀。
       现实里也正是这样：十三四岁靠身体先冒头的那批，到十六七岁会被追上。
       所以线卡在 60 —— 青训期长到这个数已经是同龄人里的异类，再往上得慢。 */
    if (raw > 0) mult *= clamp((60 - S.ovr) / 28, .35, 1);
    S.ovr = clamp(S.ovr + raw * mult, 12, 99);
    S.maxOvr = Math.max(S.maxOvr, S.ovr);

    var cut = rnd() < youthCutP(S.age);
    S.youthLog.push({
      age: S.age, teamId: S.youthTeamId,
      ovr: Math.round(S.ovr),
      cut: cut
    });
    if (cut) { S.youthCut = S.age; return true; }
    S.age++;
    return false;
  }

  /* 够不够得着成年队。年龄和能力两道都得过 ——
     能力那道是这一段的出口，也是「16 岁不一定就走」的由来：
     没长起来的人在梯队里多熬一两年，熬得动就转正，熬不动就被刷。 */
  function canGoPro() {
    return S.age >= YOUTH_ADULT_AGE && S.ovr >= YOUTH_ADULT_OVR;
  }

  /* 青训期的一步：先走完这一年，再看是留是走。
     顺序是有讲究的 —— 先淘汰、再看能不能转正、最后才轮到事件。 */
  function youthStep() {
    // 「一期里连着来第二件事」那个开关平时由 doPeriod 复位，
    // 青训期不走 doPeriod，得自己清，否则一整段青训只出得来一次双事件
    S.flags._double = false;
    if (runYouthYear()) return youthOut("cut");
    return youthAfterYear();
  }
  // 这一年熬过来了：看是熬到头、能转正，还是接着练（虎扑版再试训成功后也从这儿接着走）
  function youthAfterYear() {
    // 熬到头了还没人要：这条路就到这儿（youthExtra 是虎扑版再试训多给的那一年，主站恒为 0）
    if (S.age >= YOUTH_LAST_AGE + (S.youthExtra || 0) && !canGoPro()) {
      S.youthCut = S.age;
      return youthOut("last");
    }
    // 够得着成年队了，把选择摆出来（可以走，也可以再练一年）
    if (canGoPro()) { S.phase = "career"; return makeAcademy(); }

    var ev = pickEvent();
    if (ev) { S.pending = { type: "random", eventId: ev.id }; return; }
    return youthStep();          // 这一年没事发生，接着过下一年
  }
  /* 被刷了。虎扑版（LOW_ADS.youthRetry）先挂一个 youth_cut，给一次看视频再试训的机会；
     kind：cut = 这一年选材没过，last = 熬到头了还没够上成年队。主站照旧直接结算 */
  function youthOut(kind) {
    if (LOW_ADS && LOW_ADS.youthRetry && !S.cheat && !S.youthRetried) {
      S.pending = { type: "youth_cut", kind: kind };
      return;
    }
    return goSummary("青训淘汰");
  }
  // 看完视频再试训一次（一局一次）：被刷的那一年算留下了；熬到头的那种多给一年
  function youthRetry() {
    var pd = S && S.pending;
    if (!LOW_ADS || !LOW_ADS.youthRetry || !pd || pd.type !== "youth_cut" || S.youthRetried) return false;
    S.youthRetried = true;
    S.youthCut = 0;
    if (pd.kind === "cut") {
      var log = S.youthLog[S.youthLog.length - 1];
      if (log) { log.cut = false; log.retry = true; }
      S.age++;                   // runYouthYear 被刷时没走到 age++ 那一步
    } else {
      S.youthExtra = (S.youthExtra || 0) + 1;
    }
    S.pending = null;
    youthAfterYear();
    return true;
  }

  /* ==================== 流程推进 ==================== */

  function nextStep() {
    S.step++;

    /* 青训期自己一条线，走完才回到下面那套职业流程。
       放在最前面：banned / _forceRetire / 年龄这些判断说的都是职业生涯的事，
       十三岁的孩子身上一条都用不上。 */
    if (S.phase === "youth") {
      if (!S.youthTeamId) {
        return makeYouthOffers();
      }
      return youthStep();
    }

    /* 作弊码：把所有能提前终结这一局的东西按回去。这一条放在最前面是有意的 ——
       事件照常触发、文案照常读，只是判罚落不到身上：禁赛、终身禁足、逼你挂靴，
       全在这儿被抹掉，清白和关系每步复位回满。少了这一条，一次反腐就能把
       「必定 GOAT」变成「足坛蛀虫」（那条是 tier 1，压得过 GOAT）。 */
    if (S.cheat) {
      S.banned = false; S.banLeft = 0; S.banGames = 0;
      S.flags._forceRetire = false;
      S.clean = 100; S.guanxi = 100;
    }

    if (S.banned) { return goSummary("终身禁足"); }
    // 被事件逼退的（重伤、体检没过）和踢到年龄上限的是两回事，
    // 退役原因会印在结算页上，一个二十七岁的人写「年龄到了」说不通
    if (S.flags._forceRetire) { return goSummary("伤退"); }
    if (S.age >= AGE_STOP) { return goSummary("年龄到了"); }
    // 作弊码的能力钉在 99，pull 永远够得着报价，没有这一条它能踢到六十岁
    if (S.cheat && S.age >= CHEAT_AGE_STOP) { return goSummary("年龄到了"); }

    // 首次：青训选择
    if (!S.teamId && !S.clubsPlayed.length) return makeAcademy();

    /* 作弊码的留洋路线：一步一步来，不是一上来就进豪门。
         ① 能力还够不上欧洲的那几年，完全不插手 —— 就在国内正常踢上来
         ② 到 CHEAT_ABROAD 推出去一次，落点是当下能坐稳主力的那一档
         ③ 之后每次能力超出所在球队两档，再推一次，一路走到欧冠豪门

       第 ③ 条不能省：合同一签两到四期，光等到期的话人能在荷甲踢到快三十岁，
       而金球要 lg.rep >= 4，够不着就不叫「必定 GOAT」了。
       欧冠是三件套里唯一一件只能在欧洲拿的，这条路必须铺到位。 */
    if (S.cheat) {
      var ct0 = curTeam();
      if (inChina() ? S.ovr >= CHEAT_ABROAD : (ct0 && ct0.rep <= cheatRepBar() - 2)) {
        S.flags._forceLeave = false;
        return makeTransfer(false);
      }
    }

    // 强制离队 / 合同进入最后一期 / 长期不上场
    var mustLeave = S.flags._forceLeave;
    var noRenew = S.lowSpell >= (S.mode === "long" ? 3 : 2);
    /* 窗口开在「还剩最后一期」，不是「已经踢完」。

       现实里球员很少把合同耗到底：还剩一年的时候，要么提前续约，要么被卖掉 ——
       所以真实世界的转会绝大多数是要付转会费的。这游戏原来的写法是
       「contractLeft 归零才开窗」，等于每个人每次都走博斯曼，实测 1372 次转会
       里 1263 次都是自由身，报价单上那一栏永远写着「自由身 · 零转会费」，
       转会费这件事根本没机会露面。

       提前一期之后，走的人对方要掏转会费（还剩一期 = 贱卖价，见 feeContractMult），
       留下的人是提前续约。自由身那条路没删 —— 租借期满回母队、事件里被撬走
       这些情形照旧会走到 contractLeft <= 0，那时候还是零转会费 + 签字费。

       合同长度同步 +1 期（见 contractYears）：窗口提前了，实际踢的期数不变，
       决策的间隔跟以前一样，不会变成每期都在谈合同。 */
    var expired = S.contractLeft <= 1;

    if (mustLeave || noRenew || expired) {
      /* 租约到期先回母队，再谈去留。

         回去这一步不问任何条件：租借合同就是这么写的，人本来就是母队的。
         回去之后走的是同一套 makeTransfer —— 母队还想要就有「留在曼城」，
         不想要就是一堆别家的报价，跟正常的合同到期没有区别。
         放在清 _forceLeave 之前：租借期里被事件逼着「走」也只是不再回租借队，
         对母队那份合同说不上话。 */
      if (S.loanFrom) {
        var parent = teamById(S.loanFrom);
        if (parent) {
          S.teamId = parent.id;
          S.seasonsAtClub = 0;
          S.roleAdjust = 0;
          S.lowSpell = 0;
          S.stagnate = false;
          S.flags._loanBack = parent.id;
        }
        S.loanFrom = null;
        S.flags._forceLeave = false;
        return makeTransfer(false, false);
      }
      /* _forceLeave 在这儿就清掉，是为了让下一次决策从干净的状态开始；
         但 makeTransfer 里的 canStay 原来读的正是这个已经被清掉的字段，
         于是「本期结束后强制离队」的选择走到转会页，「留在{club}」还好端端地摆着 ——
         玩家点了「摊牌，要走」，结果又能留队，那个选择等于没做。
         所以 mustLeave 得当参数传进去，不能让它在半路上被自己清掉。 */
      S.flags._forceLeave = false;
      return makeTransfer(noRenew && !mustLeave, mustLeave);
    }

    /* 团队：请人这件事不做成常驻页面，做成偶尔弹一次的决策 ——
       常驻页会变成每期都要去点一遍的杂事，而这游戏的节奏是「几年做一个选择」。

       条件：满二十岁（十几岁的孩子没人跟你谈这个）、还有没签的人、
       而且账上得够付三个赛季的年费 —— 刚够一季就签下去，第二年就得散，
       那不叫决策，那叫坑。冷却两期，避免连着弹。 */
    /* 感情线的开头排一次必出。这条线要是整个交给随机池，二百五十条事件里
       抽中「有人在等你」的概率意味着大半局玩家一辈子碰不上它，
       后面那十几条（求婚、孩子、离婚）就全成了死代码。
       二十岁那年排一次，之后走不走得下去由玩家自己选 ——
       第一条里就有「现在只想踢球」这个出口。 */
    if (S.age >= 20 && S.life && !S.life.partner && !S.flags._loveStart) {
      S.flags._loveStart = true;
      forcePush("love_first");
    }

    if (S.age >= 20 && (S.flags._staffCd || 0) <= 0) {
      var pick = affordableStaff();
      // 冷却一期、掷一次五成五：一段生涯大约谈五六次，八个人里请到四五个。
      // 试过冷却两期，人均只请到 3.1 个，一半的价目表玩家一辈子没见过
      if (pick.length && rnd() < .55) {
        S.flags._staffCd = 1;
        S.pending = { type: "staff", offers: pick.map(function (x) { return x.id; }) };
        return;
      }
    }
    if (S.flags._staffCd > 0) S.flags._staffCd--;

    /* 必出事件先于随机事件，而且不掷 eventChance 那一骰 ——
       排进队列的意思就是「这件事一定要让玩家看见」。
       组装出来的 pending 跟随机事件长得一模一样（type "random"），
       所以下游一概不用认识它：choose / choiceKeys / 校验脚本全都照旧。 */
    if (S.forceQ && S.forceQ.length) {
      var fid = S.forceQ.shift();
      if (eventById(fid)) {
        S.usedEvents[fid] = (S.usedEvents[fid] || 0) + 1;
        S.flags._evCount = (S.flags._evCount || 0) + 1;
        S.pending = { type: "random", eventId: fid };
        return;
      }
    }

    // 随机事件
    if (rnd() < MODES[S.mode].eventChance) {
      var ev = pickEvent();
      if (ev) {
        S.usedEvents[ev.id] = (S.usedEvents[ev.id] || 0) + 1;
        S.flags._evCount = (S.flags._evCount || 0) + 1;
        if (ev.cn) S.flags._cnCount = (S.flags._cnCount || 0) + 1;
        S.pending = { type: "random", eventId: ev.id };
        return;
      }
    }
    return doPeriod();
  }

  function doPeriod() {
    S.flags._double = false;
    var recs = runPeriod();
    // 被关键战打断时 runPeriod 返回 null，pending 已经是那场球了，战报等踢完再出
    if (recs) S.pending = { type: "report", recs: recs };
  }

  /* 从梯队升上来的第一支成年队。

     现在这一步不再固定发生在 16 岁 —— 够得着才摆出来（见 canGoPro），
     而且摆出来也可以不选：「再在梯队练一年」是正经选项之一。
     用户原话：「16岁不一定是进成年队，也可以再选一次梯队，
     到能力值可以直接上成年队」。

     自家一线队排在最前面：从自己的青训营升上去是最自然的一条路，
     也让 12 岁那步选的梯队在四年后真的有回响。够不着自家一线队
     （豪门梯队出来的孩子多半够不着）就照原来的规矩就近找。 */
  /* 自家青训营把你提上一线队的门槛。

     原来这里用的是 teamNeed(t) - 8，也就是**外人**想签进这支队的那把尺子。
     那把尺子对自家孩子根本不成立：16 岁的能力实测中位 45、p90 只有 48，
     而 teamNeed 是 48 + rep×7.5 —— 中超中游的队要 55，曼城那一档要 77.5。
     结果是「自家一线队」这个选项在 rep2 往上一次都不出现，
     用户原话：「外国青训例如曼城这些豪门，16 岁留在本队提上一线队概率太低了」。
     实测 rep4/rep5 梯队出来的孩子，这个选项出现率是 0.0%。

     俱乐部提拔自己的青训生，看的不是「他现在能不能顶替主力」，
     是「他在这批孩子里排不排得上号」—— 所以这条尺子换成青训营自己的淘汰线
     （youthBar，它本来就跟着梯队档次走）再往上一截：比留下来的门槛还高出
     这么多，才轮得到你被提上去。豪门青训营的线本来就高，档次的差别自然带进来，
     不用再乘一遍。

     取两者里更松的那个：低级别队用老尺子（teamNeed-8）本来就够松，
     不能因为换算法反而变难 —— 那是另一种回归。

     -6 这个数是量出来的（见 tools/academy-promo.js 和当时那轮扫描）。
     先定的是 -4.5，用户反馈「上海出身、曼城青训、基本全选加能力的选项，
     16 岁还是上不去」—— 实测他说得对：一个每次都挑加能力的玩家 16 岁中位
     47.2 分，而 -4.5 的门槛是 48.2，正好卡在中位数上面一点点，成功率 35.9%。
     常数每松一分成功率涨十几个点：-6 是 57.0%、-7 是 70.0%、-8 是 83.2%。
     取 -6：打得用心就过半，随便点就未必 —— 这一步该是「熬出来的」，不是白给的。

     顺带验过一条本来担心的事：16 岁 47 分进曼城会不会变成六年饮水机。
     不会 —— 真进了的那批人退役时巅峰 82.9、生涯出场 842，没进的那批是
     78.7 / 821。在顶级豪门待着，长得反而更快，够不上主力时转会系统会把人
     推去踢得上球的地方。所以这道门槛松一点没有隐藏代价。 */
  function ownTeamBar(t) {
    return Math.min(teamNeed(t) - 8, youthBar(S.age, t) - 6);
  }

  function makeAcademy() {
    var origin = originById(S.originId);
    var maxRep = origin.guanxi >= 18 ? 3 : 2;
    var yt = youthTeam();
    var out = [], used = {};

    // 自家一线队：够得上才给，不然就是白挂一个点不动的选项
    if (yt && S.ovr >= ownTeamBar(yt)) { used[yt.id] = 1; out.push(yt); }

    /* 剩下的按就近选材来。人在海外梯队的，池子换成那个联赛所在的国家 ——
       一个十六岁就在拉玛西亚的孩子，第一份合同不会是中甲的。 */
    var abroad = yt && !leagueOfTeam(yt).cn;
    var pool = D.TEAMS.filter(function (t) {
      var lg = leagueOfTeam(t);
      if (used[t.id]) return false;
      if (abroad) return !lg.cn && t.rep <= (yt.rep >= 4 ? 3 : 2);
      return lg.cn && t.rep <= maxRep;
    });
    var near = pool.filter(function (t) { return isNear(S.originId, t.id); });
    var far = pool.filter(function (t) { return !isNear(S.originId, t.id); });
    function take(from, n) {
      var guard = 0;
      while (n > 0 && from.length && guard++ < 60) {
        var t = rpick(from);
        if (used[t.id]) continue;
        used[t.id] = 1; out.push(t); n--;
      }
      return n;                                  // 没凑够的份额，退回去让别处补
    }
    if (!abroad) {
      // 本省的队不看 maxRep：它是从池子外面单独取的，档次再高也认得你
      var homes = (HOME_TEAMS[S.originId] || []).map(teamById).filter(Boolean);
      if (homes.length) {
        var h = rpick(homes);
        // 本省这一格：心仪球队要是就在本省，这一格归它。本省的队不看 maxRep，
        // 所以它进不了下面那个 pool，只能在这儿认。
        if (S.dreamId) {
          for (var hi = 0; hi < homes.length; hi++) {
            if (homes[hi].id === S.dreamId) h = homes[hi];
          }
        }
        if (!used[h.id]) { used[h.id] = 1; out.push(h); }
      }
      var left = take(near, 3 - out.length - 1);   // 再来一家邻近的
      take(far, 1 + left);                         // 剩下的名额给外地
    }
    if (out.length < 3) take(near.concat(far), 3 - out.length);
    // 自家一线队排头，别被 shuffle 打散 —— 那一条的意义就在于「你是从这儿出来的」
    var head = (yt && out.length && out[0].id === yt.id) ? out.shift() : null;
    shuffle(out);
    pinDream(out, pool);              // 第一份合同也保底：够得上它就必定给你这个选项
    if (head) out.unshift(head);

    S.pending = {
      type: "academy",
      offers: out.map(function (t) { return t.id; }),
      homeId: head ? head.id : null,
      /* 还能再在梯队里练一年。年龄卡在 YOUTH_LAST_AGE - 1：
         再往后就没有下一年了（那一年会直接走 goSummary）。
         留下的代价是这一年照样要过淘汰那一关。 */
      canStayYouth: !!yt && S.age < YOUTH_LAST_AGE - 1,
      youthId: yt ? yt.id : null
    };
  }

  // fired = 队里不要你了（长期不上场没人续约），mustLeave = 事件里自己选了「走」。
  // 两者都让「留下」这个选项消失，但措辞不一样：前者是被扫地出门，后者是话已说出口。
  function makeTransfer(fired, mustLeave) {
    /* 作弊码：报价按当下的能力给，一档一档往上走。

       原来固定是三家欧冠豪门。于是十六岁、能力四十七的人直接进拜仁，接着在
       饮水机上坐六年 —— 实测前七个赛季一共才踢二十来场，整段生涯的出场数
       被这一段吃掉一百多场；年表上看也不像一段生涯，像一张作弊器截图。

       现在只在「能力够得上欧洲」之后接手，挑的是当下能坐稳主力的那一档
       （cheatRepBar），所以能力涨一档下一次报价就高一档，人自己走到豪门：
       六十二分先去荷甲葡超的中下游，八十八分那年才够得上 rep 5。
       国内那几年一点不插手，照正常局给报价。 */
    if (S.cheat && S.ovr >= CHEAT_ABROAD) {
      var bar = cheatRepBar();
      var pool = D.TEAMS.filter(function (x) {
        var l = leagueOfTeam(x);
        // 只看打欧战的联赛：亚冠那几家再阔，欧冠也是在欧洲踢的
        return !l.cn && (l.cont === "欧冠" || l.cont === "欧联") && x.rep <= bar;
      });
      // 只留够得着的最高两档 —— 低档的留在池子里，抽出来就是往回走
      var top = 0;
      pool.forEach(function (x) { if (x.rep > top) top = x.rep; });
      pool = pool.filter(function (x) { return x.rep >= top - 1; });
      if (pool.length) {
        shuffle(pool);
        S.pending = {
          type: "transfer", fired: false,
          offers: pool.slice(0, 3).map(function (x) { return x.id; }),
          /* 已经踢在这一档上了才给「留队」。还够得着更高的档次时让人留下来，
             就会卡在 lg.rep < 4 上，金球永远发不出来 —— 作弊码要的是
             「必定通关」，不是「有机会通关」，这一步不能让人自己走岔。

             rep >= top 那条别当唯一尺子：金球的线是 lg.rep >= 4（见发奖那段），
             一个 rep4、但联赛是英超（联赛 rep5）的曼联，留在那儿照样拿得到金球
             和欧冠，却被 rep >= top 在池子里混进 rep5 时拒掉 —— 用户报「作弊码下
             曼联没有留下选项，只有转会」。所以联赛 rep >= 4 的欧冠区球队放行；
             rep < 4 的（荷甲阿贾克斯那一档）继续推走，那条原意还在。 */
          canStay: !inChina() && !!curTeam() &&
            (curTeam().rep >= top || leagueOfTeam(curTeam()).rep >= 4),
          canRetire: S.age >= 30
        };
        return;
      }
    }

    // 数据分析师：他把你的数据发到更多人手里，桌上就多一份报价
    var offers = pickOffers(hasStaff("analyst") ? 4 : 3);
    /* 「留下」也要现队点头。以前这里只看有没有被扫地出门，等于球队永远
       愿意再签一期 —— 那是取消退役年龄之前不要紧的洞（41 岁一刀切兜住了），
       之后就成了「能力 37 的人踢到四十五」。现在跟别家用同一把尺子（wantsYou）。
       lowSpell 那条（连着几期没球踢就不续）保留：它管的是另一种情形 ——
       能力够、但主教练不用你。 */
    var stayTeam = curTeam();
    /* 自家青训出身、23 岁以内的，不会因为「上不了场」被扫地出门。

       这一条不加的话上面那条耐心等于没写：这批人本来就是踢不上球的
       （实测 16-19 岁在曼城场均出场 1.7 场），lowSpell 攒够两期就先触发了
       「俱乐部不续约」，fired 一为真，留队和外租两条路一起被掐掉。
       而现实里「上不了场」恰恰是外租的**理由**，不是解约的理由。
       被事件逼着走（mustLeave）不在此列 —— 那是话已经说出口了。 */
    if (fired && !mustLeave && homegrownPatience(stayTeam)) { fired = false; S.lowSpell = 0; }

    /* 「这支队还想留你吗」。它决定的不再是有没有「留下」这个按钮，
       而是留下来是什么待遇（见 stayKind）—— 用户定的：留下永远得有。 */
    var welcome = !!stayTeam && !fired && !mustLeave &&
      (wantsYou(stayTeam) || homegrownPatience(stayTeam));

    /* 留下的三种谈法。「留在原队」这个选项本身永远在，代价写在这上面：
         normal    球队本来就想续，一切照旧
         cut       球队已经不想给你原来的位置了：短约、地位掉一档
         backdown  话已经说出口了又收回来：更衣室要还这笔账，关系一起扣
       为什么不再让它消失：实测 23.1% 的转会窗没有「留下」（球队看不上了 234 次、
       事件里自己说了要走 140 次、被扫地出门 38 次），而「一路留在中超」
       「一人一城」这两条路正是从这儿断的 —— 人被系统单方面从队里请出去，
       跟他自己想不想走没关系。现在改成：想留就能留，只是留得越来越难看。 */
    var stayKind = !stayTeam ? null : welcome ? "normal" : mustLeave ? "backdown" : "cut";

    /* 唯一还能把「留下」拿掉的情形：能力已经跌破 STAY_FLOOR，而且一份报价都没有。
       那不叫「你不想走」，那叫这行不要你了 —— 退役从「某支队不续约」
       改挂在这条线上（原来 92% 的退役走的是前者，留下永远有之后那条路就没了）。 */
    var canStay = !!stayTeam && !(S.ovr < stayFloor() && !offers.length);

    /* 外租：留得下来、但在这儿踢不上球的年轻人。

       三个条件缺一不可 —— 队里还想留你（不然这不叫外租，叫走人）、
       年纪还小（二十三往上就该定去留了）、在这支队确实是替补或饮水机。
       目的地由 loanTargets 挑，那条线问的是「去了能不能踢上」。 */
    var loans = [];
    if (welcome && S.age <= 23 && stayTeam &&
        D.ROLES[roleAtTeam(stayTeam)].rank <= 1) {
      loans = loanTargets(2);
    }

    // 能力跌到底，又没有任何报价：这才是真的没人要了
    if (!offers.length && !canStay) {
      S.pending = { type: "retire_forced" };
      return;
    }
    S.pending = {
      type: "transfer", fired: !!fired,
      // 界面要说清「为什么留下来是这个价」：被扫地出门和自己把话说死了
      // 是两种局面，文案不一样
      mustLeave: !!mustLeave,
      offers: offers.map(function (t) { return t.id; }),
      loans: loans.map(function (t) { return t.id; }),
      // 租约刚满、这一步是回母队之后谈的：界面要说「你回来了」而不是「转会窗」
      backFrom: S.flags._loanBack || null,
      canStay: !!canStay,
      stayKind: stayKind,
      canRetire: S.age >= 30
    };
    S.flags._loanBack = null;
  }

  /* 能力跌破这条线、又一份报价都没有，就没人要你了 —— 留下永远有之后，
     退役的最后一道闸只剩这一条，它直接决定退役年龄曲线。

     线跟着年龄抬。**这一条不能少**：一条平的 38 分线实测把 45 岁以上的退役
     从 0.4% 顶到 19.7%（p90 退役年龄 42 → 47），因为下坡段一个赛季只掉
     2.4~6.5 分（见 data.js 的 GROWTH），从五十几分跌到三十八要熬七八年，
     而现实里踢到 43 往上的一个联赛也就一两个（布冯 45、佩佩 41、郑智 41）。

     抬的理由不是数值好看：「三十八岁还剩五十能力」和「二十六岁还剩五十能力」
     在市场上根本不是一回事 —— 后者是个还能练的人，前者是个明年就跑不动的人。
     36 岁以前留在 38：那一档护的是「中甲传奇」那种能力一般但踢得久的生涯，
     不该被这条线误伤。
     37-39 抬到 50、40 往上抬到 60，退役曲线落回改动前的样子
     （40-41 20.3%、42-44 10.6%、45+ 1.6%、p90 42）。 */
  function stayFloor() { return S.age >= 40 ? 60 : S.age >= 37 ? 50 : 38; }

  /* 留下来之后是什么待遇。地位要按扣完之后算 —— 卡上写的必须是
     「留下来之后你是什么人」，不是「你现在是什么人」。
     只读不写，跟 offerBrief 同一条规矩。 */
  function stayBrief(kind) {
    var t = curTeam();
    if (!t) return null;
    var lg = leagueOfTeam(t);
    var r = roleAtTeam(t, stayRoleCut(kind));
    return {
      wage: Math.round(wageAt(t, lg, S.ovr)),
      role: r, roleName: D.ROLES[r].name,
      kind: kind || "normal"
    };
  }
  // 留下来要掉几档地位。-2 是「约等于一档」（roleAtTeam 里一档 3 分，一档间距 7）
  function stayRoleCut(kind) { return (kind === "cut" || kind === "backdown") ? -2 : 0; }

  /* 留下的代价落到状态上。工资不用另外打折 —— 地位掉下去出场就少，
     打不上球的年份本来只拿 55% 基本工资（见 simulateOneSeason 那段）。
     lowSpell 一并清零：不清的话「长期不上场」会在下一期立刻再触发一次，
     人刚留下来就又被推到转会页，等于没留。 */
  function applyStayTerms(kind) {
    S.lowSpell = 0;
    var cut = stayRoleCut(kind);
    if (cut) S.roleAdjust += cut;
    if (kind === "backdown") S.guanxi = clamp(S.guanxi - 10, 0, 100);
    // 队里不想留你的时候，给的是短约：一期，踢完再谈一次
    return (kind === "cut" || kind === "backdown") ? 2 : contractYears();
  }

  /* 这次能谈的人：没签过、而且账上够付三个赛季的年费。
     最多摆三个 —— 一次给八个选项，玩家读的是价目表不是决策。
     排序按年费从低到高，让「先请得起哪个」这件事一眼看得出来。 */
  function affordableStaff() {
    var out = [];
    for (var i = 0; i < STAFF.length; i++) {
      var x = STAFF[i];
      if (!hasStaff(x.id) && S.money >= staffPrice(x) * 3) out.push(x);
    }
    out.sort(function (a, b) { return a.fee - b.fee; });
    return out.slice(0, 3);
  }

  function originById(id) {
    for (var i = 0; i < ORIGINS.length; i++) if (ORIGINS[i].id === id) return ORIGINS[i];
    return ORIGINS[0];
  }

  /* ==================== 结算 ==================== */

  function buildProfile() {
    var top5 = 0, low = 0, i, s;
    for (i = 0; i < S.seasons.length; i++) {
      s = S.seasons[i];
      // 优先用赛季记录里存下来的联赛（老存档没这个字段，才退回按球队现在的级别算）
      var t = teamById(s.teamId);
      var lg = s.leagueId ? leagueById(s.leagueId) : leagueOfTeam(t);
      if (lg && lg.rep >= 4) top5++;
      if (lg && lg.rep <= 1) low++;
    }
    var big = S.trophies.filter(function (x) {
      return /欧冠|世界杯|世俱杯|亚冠/.test(x.name);
    }).length;
    // 单独数欧冠：bigTrophies 把亚冠也算在里面，而「大耳朵杯」跟亚冠不是一回事，
    // 「前无古人」那条要卡的是真的欧冠。
    var ucl = S.trophies.filter(function (x) { return /欧冠/.test(x.name); }).length;
    // 大赛走得最远那一届，用 NAT_RANK 折成数字：0 预选赛出局 …… 6 冠军
    var natRank = { 世界杯: -1, 亚洲杯: -1 };
    (S.natRuns || []).forEach(function (r) {
      var v = NAT_RANK[r.stage];
      if (v != null && v > natRank[r.comp]) natRank[r.comp] = v;
    });
    var awardCount = {};
    (S.awards || []).forEach(function (a) { awardCount[a.name] = (awardCount[a.name] || 0) + 1; });

    /* —— 效力最久的那家俱乐部 ——
       给「立雕像」那条结局用。刻意不往 S 上加字段：赛季记录里本来就有
       teamId / teamName / apps，奖杯记录里本来就有 team，退役时现场聚合一次
       就够了。加字段要配存档迁移，而这三个数只在结算的那一刻用得上。
       并列最久时取先遇到的那家 —— 真到了并列，说哪家都不算错。 */
    var byClub = {};
    S.seasons.forEach(function (s) {
      if (!s.teamId) return;                     // 无球可踢的赛季不算在任何一家头上
      var c = byClub[s.teamId] || (byClub[s.teamId] = { seasons: 0, apps: 0, name: s.teamName });
      c.seasons++; c.apps += s.apps;
    });
    var home = null;
    for (var k in byClub) if (!home || byClub[k].seasons > home.seasons) home = byClub[k];
    var homeTrophies = home ? S.trophies.filter(function (x) {
      return x.team === home.name;
    }).length : 0;

    /* —— 出去了，又回来了 —— 给「游子归家」那条结局用。
       起点队认两种，对应现实里的两种出身：12 岁那步选的梯队（youthTeamId），
       以及没进过梯队的人第一段有球踢的国内俱乐部。后者不能省 —— 野路子出身
       的生涯 youthTeamId 是空的，只认梯队的话这条结局对他们永远是死的。
       回归要算在留洋之后：先出去、再回来才叫归家，回来之前在原队踢的那些年
       不算数。回来后的赛季数单独数，「回来挂个名踢半年」和「回来踢到退役」
       是两回事，门槛卡在结局那边。 */
    var originTeam = S.youthTeamId || "", wentAbroad = false, backSeasons = 0;
    S.seasons.forEach(function (s) {
      if (!s.teamId) return;
      var slg = s.leagueId ? leagueById(s.leagueId) : leagueOfTeam(teamById(s.teamId));
      if (!(slg && slg.cn)) { if (slg) wentAbroad = true; return; }
      if (!originTeam) originTeam = s.teamId;
      if (wentAbroad && s.teamId === originTeam) backSeasons++;
    });
    return {
      gen: S.gen || 1,
      age: S.age, ovr: Math.round(S.ovr), maxOvr: Math.round(S.maxOvr),
      seasons: S.seasons.length, clubs: S.clubsPlayed.length,
      caps: S.caps, banned: S.banned,
      top5Seasons: top5, lowSeasons: low, bigTrophies: big, uclTrophies: ucl,
      trophies: S.trophies.length, money: S.money,
      peakAnnualWage: S.peakAnnualWage || 0,
      careerEarnings: S.careerEarnings || 0,
      /* 顶薪档次以前是拿退役时的余额倒推的，那是两件事：余额里混着签字费、
         罚款、投资亏损，还跟「踢了多少年」强相关 —— 一个混了二十五年的中甲球员
         攒下的钱能压过一个五年顶薪的中超前锋。改成看生涯最高的那一季工资，
         分档按实测的 peakAnnualWage 分布定（见 tools/career-stats.js）。 */
      // 实测 peakAnnualWage：p50 426、p90 1082、p95 1515、封顶 2455（万元/季）。
      // 1500 / 1000 / 500 分别对应最顶上的 5.2% / 12.5% / 40%。
      peakSalaryRank: S.peakAnnualWage >= 1500 ? 4 : S.peakAnnualWage >= 1000 ? 3
        : S.peakAnnualWage >= 500 ? 2 : 1,
      // —— 下面这些是给结局分支用的 ——
      apps: S.totals.apps, goals: S.totals.goals, assists: S.totals.assists,
      cs: S.totals.cs, posGroup: posById(S.pos).group,
      clean: Math.round(S.clean), fame: Math.round(S.fame),
      awards: (S.awards || []).length,
      award: function (n) { return awardCount[n] || 0; },
      wcRank: natRank["世界杯"], asiaRank: natRank["亚洲杯"],
      // 国家队的进球 / 零封。有了它们，「队史射手王」这条结局才有东西可卡；
      // 门将卡的是零封，不然那条结局对这个位置永远是死的
      natGoals: (S.natStats && S.natStats.goals) || 0,
      natCs: (S.natStats && S.natStats.cs) || 0,
      // 感情线：「家里那盏灯」那条结局卡的就是这三个
      married: !!(S.life && S.life.married),
      kids: (S.life && S.life.kids.length) || 0,
      splits: (S.life && S.life.splits) || 0,
      abroad: S.seasonsAbroad,
      // 退役的方式本身就是一种结局：主动挂靴 / 无人问津 / 年龄到了 / 终身禁足 / 青训淘汰
      reason: S.endReason || "",
      // 青训期：走的哪条路、哪一年被刷掉的（0 = 熬出来了）。tier 0 的结局按它分岔
      youthTeamId: S.youthTeamId || "",
      // 送出国那条：结局要认它（「砸锅卖铁一场空」卡的就是这个 flag）
      youthAbroad: !!(S.flags && S.flags.youthAbroad),
      youthCut: S.youthCut || 0,
      // 场均出场：踢了很多年但从没站稳过主力，和踢了很多年一直首发，是两段人生
      appsPerSeason: S.seasons.length ? S.totals.apps / S.seasons.length : 0,
      ga: S.totals.ga,
      // 效力最久那家俱乐部的赛季数 / 出场数 / 在那儿拿到的奖杯数
      homeName: home ? home.name : "",
      homeSeasons: home ? home.seasons : 0,
      homeApps: home ? home.apps : 0,
      homeTrophies: homeTrophies,
      // 留洋之后回到起点那家队，在那儿又踢了几个赛季（0 = 没回去过）
      homeReturn: backSeasons,
      flags: S.flags || {}
    };
  }

  function goSummary(reason) {
    S.phase = "summary";
    S.endReason = reason;
    var p = buildProfile();

    /* 结局分层：tier 小的先说，同一层里按 ENDINGS 的排列顺序。

       以前是「从上往下取第一个匹配的」，等于把「哪条更该说出口」整个压在
       数组顺序上。这么写有个隐蔽的后果：一条门槛偏宽的结局会闷声吃掉排在
       它后面所有更稀有的。实测「金球先生」满足 91 次、只命中 2 次，
       被「留洋天花板」吃了 —— 能拿金球的人必然早就在五大联赛站稳了，
       而后者恰好排在前面。「中国梅西」「叹息之墙」「进球机器」同理，
       条件都成立过，一次也没露过面。

       分层之后两把尺子各归各位：tier 表示这段生涯有多不一般（越小越重），
       组内顺序表示同样分量的几件事里先说哪一件 —— 后者仍然写在文件的
       排列上，那些推理过程的注释一条都没动。
       加新结局时只要标一个 tier，不用再去推它会不会踩到谁。 */
    /* endingsAll = 这一局所有够得着的结局，不只是说出口的那条。

       结算页照旧只给一条（best），这一点没变 —— 变的是图鉴：够到过的
       也在图鉴里留个记号，跟「真的以这条收场」分开显示。用户反馈说
       「最后的结局图鉴能不能同时触发几个结局」，指的就是这个。
       算它不额外掷骰、不看顺序，就是把上面这轮 test 的结果全留下来。 */
    /* tier 0 是「没走到那一步」—— 青训期就被刷掉的那一组，独占一档。
       两边互斥地挑：青训淘汰只在 tier 0 里选，正常退役一条 tier 0 都不看。

       为什么不靠优先级压过去：tier 0 最小，结算页那条确实会选对，
       可 endingsAll（图鉴要点亮的那一串）会把「英年退役」「人财两空」
       这类也记进去 —— 一个十三岁就不踢球的人，「三十岁不到就挂靴」
       在他身上不成立。与其给十几条结局逐个补 seasons > 0，不如在这儿分开。 */
    var youthOut = p.reason === "青训淘汰";
    // tier 0 是真的 0 —— `e.tier || 9` 会把它当成「没写 tier」兜到 9 去，
    // 于是青训淘汰那一组一条都匹配不上，S.ending 直接是 undefined
    function tierOf(e) { return e.tier == null ? 9 : e.tier; }
    /* 最上面那一层里再掷一次 —— 同一个 tier 的几条是「一样分量的几件事」，
       固定取写在前面的那条，等于层内顺序又变成了一把暗的优先级尺子：
       实测「留洋天花板」一条就占掉 11.2%，而同层的「虐菜王」「亿元先生」
       条件成立过几百次、一辈子露不了几次面。分量由 tier 定，
       同层里说哪一件，交给骰子 —— 两个人踢出同样的生涯，收场的那句话
       不该每次都一模一样。

       用 rnd() 而不是 Math.random()：这一掷进的是同一条 rng 序列，
       服务端重放时走一样的路、消耗一样的数，对得上（见 server/replay.js）。
       它在退役的最后一步，后面再没有别的掷骰，不会挪动任何既有的随机结果。 */
    var best = null, all = [], top = [];
    for (var i = 0; i < D.ENDINGS.length; i++) {
      var e = D.ENDINGS[i];
      if (youthOut !== (tierOf(e) === 0)) continue;
      if (!e.test(p)) continue;
      all.push(e.id);
      if (!best || tierOf(e) < tierOf(best)) { best = e; top = [e]; }
      else if (tierOf(e) === tierOf(best)) top.push(e);
    }
    if (top.length) best = top[Math.floor(rnd() * top.length)];
    if (best) S.ending = best.id;
    S.endingsAll = all;
  }

  /* ==================== 决策入口 ====================

     onOption / onContinue 原来在 game.js 里，混着抽签动画和渲染。
     逻辑部分搬到这儿：服务端重放只需要 choose() 和 cont()，
     而浏览器为了演那一下抽签，要把 choose 拆成 resolve → 演 → commit 两段。 */

  // 掷出这个选项的结果。注意 apply() 里会消耗 rng，所以这一步已经改了 rngState ——
  // 重放时服务端做同样的事，序列自然对得上。
  // 返回 null = 事件不在库里（该跳过），false = 选项号不合法（什么都别做）。
  function rechooseSnap() {
    var pd = S.pending;
    if (!LOW_ADS || S.cheat || !pd || pd.type !== "random" || pd.rechosen || pd.rsnap) return;
    var keep = S.pending, ch = S.choices;
    S.pending = null; S.choices = null;
    var s = JSON.stringify(S);
    S.pending = keep; S.choices = ch;
    pd.rsnap = { s: s, n: ch.length, p: JSON.stringify(keep) };
  }
  function canRechoose() {
    var pd = S && S.pending;
    return !!(LOW_ADS && pd && pd.type === "random" && pd.result && pd.rsnap && !pd.rechosen);
  }
  function rechoose() {
    if (!canRechoose()) return false;
    var pd = S.pending, snap = pd.rsnap, back = JSON.parse(snap.s), choices = S.choices.slice(0, snap.n);
    var pend = JSON.parse(snap.p), boost = Math.max(pd.boost || 0, pend.boost || 0);
    Object.keys(S).forEach(function (k) { delete S[k]; });
    for (var k in back) S[k] = back[k];
    S.choices = choices;
    delete pend.rsnap; pend.rechosen = true;
    if (boost) pend.boost = boost;
    S.pending = pend;
    return true;
  }

  function resolveEvent(key) {
    var pd = S.pending;
    if (!pd || pd.type !== "random" || pd.result || pd.kick) return false;
    var ev = null;
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === pd.eventId) ev = EVENTS[i];
    if (!ev) return null;
    var opt = ev.options[Number(key)];
    if (!opt) return false;
    rechooseSnap();
    note(key);
    if (S.cheat) return cheatResolve(opt);
    var tilt = ROLL_TILT ? rollTilt(opt, pd.eventId + "#" + Number(key)) : null;
    if (window.EV_ROLL) window.EV_ROLL.reset();
    if (tilt) window.EV_ROLL.tilt(tilt);
    var sn = snap();
    var res = opt.apply(sn, rnd, optOdds(opt, sn));
    if (tilt) window.EV_ROLL.tilt(null);
    return { res: res, opt: opt, roll: window.EV_ROLL ? window.EV_ROLL.last() : null };
  }

  /* ==================== 掷骰加成 / 难度（ROLL_TILT 开着才走） ====================

     rollSide：这个选项那一掷「好的是哪边」，顺带拿到没调过的原概率。
     跟 cheatResolve 一样，在同一个 rng 起点上钦定命中、没命中各跑一遍，
     resultScore 高的那边算好；跑完把 rngState 放回去 —— 只看一眼，一个随机数都不吃。
     side：1 = 命中是好事，-1 = 没命中是好事，0 = 两边打平或者压根不掷。
     事件库里每个掷骰选项正好一次 hit()，所以「这一掷」是明确的一个数。
     分数跟文案对不上的（「真融进去了」那支分反而低），在 ROLL_TILT.good 里按
     「事件 id#选项号」钉死，清单见 node tools/shaper-roll-sides.js。 */
  function rollSide(opt, id) {
    var R = window.EV_ROLL;
    if (!R || !R.tilt || !opt) return { side: 0, p: null };
    var st = S.rngState, sc = [], p = null;
    for (var i = 0; i < 2; i++) {
      S.rngState = st;
      R.reset(); R.force(i === 0);
      var sn = snap();
      var res = opt.apply(sn, rnd, optOdds(opt, sn));
      var r = R.last();
      if (!r) break;
      p = r.p;
      sc.push(resultScore(res));
    }
    R.force(null); R.reset();
    S.rngState = st;
    if (sc.length < 2 || !(p > 0 && p < 1)) return { side: 0, p: p };
    var fix = ROLL_TILT && ROLL_TILT.good && ROLL_TILT.good[id];
    if (fix === 1 || fix === -1 || fix === 0) return { side: fix, p: p };
    return { side: sc[0] > sc[1] ? 1 : sc[0] < sc[1] ? -1 : 0, p: p };
  }

  // 这一下的净挪动：看了几条广告的加成减去难度扣分
  function tiltOf(boost) {
    return ROLL_TILT.step * Math.min(Math.max(0, boost || 0), ROLL_TILT.max) - ROLL_TILT.diff;
  }

  /* 把概率 p 往上挪 t（t 可以是负的）。只在挪的那一头夹：往上不过 95%，往下不破 5%；
     本来就在界外的不往回拉 —— 97% 的事加成之后还是 97%，不会被「夹」成 95%。
     0 和 1 是写死的必然（清白够高时的反腐风险），一律不动。 */
  function tiltP(p, t) {
    if (!t || !(p > 0 && p < 1)) return p;
    var q = p + t;
    return t > 0 ? Math.min(q, Math.max(p, .95)) : Math.max(q, Math.min(p, .05));
  }

  // 好的那一边挪 t：命中是好事就挪 p，没命中是好事就挪 1 - p
  function tiltSide(p, side, t) {
    if (!side || !t) return p;
    return side > 0 ? tiltP(p, t) : 1 - tiltP(1 - p, t);
  }

  // 交给 events.js 的 hit()：它拿着原概率 p 来问，这里答真掷用的那个数
  function rollTilt(opt, id) {
    var rs = rollSide(opt, id);
    var t = tiltOf(S.pending && S.pending.boost);
    if (!rs.side || !t) return null;
    return function (p) { return tiltSide(p, rs.side, t); };
  }

  /* 界面要的：这个选项真掷的概率是多少、没看广告时是多少、好的是哪边。
     q0 = 只扣了难度（boost 0）的那个数，q = 现在真掷的那个数。
     不掷骰子、或者分不出好坏的选项返回 null。 */
  function optRoll(ev, k) {
    if (!ROLL_TILT || !S || !ev || !ev.options) return null;
    var opt = ev.options[k];
    var rs = rollSide(opt, ev.id + "#" + k);
    if (!rs.side) return null;
    var boost = (S.pending && S.pending.boost) || 0;
    return {
      side: rs.side, p0: rs.p, boost: boost,
      q0: tiltSide(rs.p, rs.side, tiltOf(0)),
      q: tiltSide(rs.p, rs.side, tiltOf(boost))
    };
  }

  /* hint 里那对「70% 这样 / 30% 那样」换成真掷的数（前一个数永远是命中那边）。
     只认两个数加起来是 100 的那一对。不要求前一个数正好等于原概率：
     事件表里有写得跟代码对不上的（「说不下去了」写 50%、代码掷 .45），
     这里一律印真掷的那个数。顺序写反的 hint 由 verify-shaper-boost 盯着（差超过 5 个点就报）。 */
  function retintHint(h, p0, q) {
    var a = Math.round(q * 100);
    return String(h).replace(/(\d+)(\s*%[^\/]*\/\s*)(\d+)(\s*%)/, function (m, x, mid, y, end) {
      if (Number(x) + Number(y) !== 100) return m;
      return a + mid + (100 - a) + end;
    });
  }

  /* 当前这一下能不能看广告加成，看了几条。
     随机事件要至少一个选项分得出好坏；关键战永远能（赢就是好）。 */
  function rollBoost() {
    var pd = S && S.pending;
    if (!ROLL_TILT || !pd || pd.result || pd.roll) return null;
    // 关键战里轮到你踢那一脚（BIG_KICK）：加的是这一脚的绿区，踢丢之后不能再加
    if (pd.type === "bigmatch" && pd.kick) {
      if (pd.kick.miss) return null;
      return { kind: "kick", boost: pd.kick.boost, max: ROLL_TILT.max, step: ROLL_TILT.step };
    }
    // 事件里的小游戏：加宽绿区用这件事的加成（选之前看的也算）
    if (pd.type === "random" && pd.kick) {
      if (pd.kick.miss) return null;
      return { kind: "kick", boost: pd.boost || 0, max: ROLL_TILT.max, step: ROLL_TILT.step };
    }
    var can = false;
    if (pd.type === "bigmatch") can = true;
    else if (pd.type === "random") {
      var ev = null;
      for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === pd.eventId) ev = EVENTS[i];
      for (var k = 0; ev && k < ev.options.length && !can; k++) can = !!optRoll(ev, k);
    }
    if (!can) return null;
    return { kind: pd.type, boost: pd.boost || 0, max: ROLL_TILT.max, step: ROLL_TILT.step };
  }

  // 看完一条广告：这一下的加成加一档。结果出来以后、或者已经满了，就不算数
  function boostRoll() {
    var b = rollBoost();
    if (!b || b.boost >= b.max) return false;
    if (b.kind === "kick" && S.pending.type === "bigmatch") S.pending.kick.boost = b.boost + 1;
    else S.pending.boost = b.boost + 1;
    return true;
  }

  /* 选项上那个跟面板挂钩的概率（见 events.js 顶上 odds() 那段说明）。
     算它要一份状态快照，而 snap() 是这一层的私事，所以界面不能自己算 ——
     game.js 想知道 hint 上该印多少，走下面的 optHint()，两边拿到的是同一个 p。 */
  function optOdds(opt, s) {
    return opt && typeof opt.p === "function" ? opt.p(s) : null;
  }

  // hint 可以写成函数 (s, p) => "72% 罚进 / 28% 被扑出"，也可以还是一句写死的话
  function optHint(ev, k) {
    var opt = ev && ev.options && ev.options[k];
    if (!opt) return "";
    // 虎扑版不印概率（hideOdds）：只留两边的结果，「70% 能力+4 / 30% 能力-2」→「能力+4 / 能力-2」
    if (ROLL_TILT && ROLL_TILT.hideOdds) return stripOdds(rawHint(opt));
    // 加成 / 难度开着时，界面上印的必须是真掷的那个数
    var rt = ROLL_TILT ? optRoll(ev, k) : null, h;
    if (typeof opt.hint !== "function") h = rt ? retintHint(opt.hint || "", rt.p0, rt.q) : opt.hint || "";
    else { var s = snap(); h = opt.hint(s, rt ? rt.q : optOdds(opt, s)) || ""; }
    return ROLL_TILT ? withOdds(opt, ev.id + "#" + k, rt, h) : h;
  }
  // 虎扑版 8.5：hint 里没写数的补一句真掷的数（build.js enableRollTilt 那段说明）
  function withOdds(opt, id, rt, h) {
    if (/\d\s*%/.test(h)) return h;
    var q = rt ? rt.q : rollSide(opt, id).p;
    if (typeof q !== "number" || q !== q) return h;            // 不掷骰的选项
    var a = Math.round(Math.min(1, Math.max(0, q)) * 100);    // 写死必中 / 必不中的（能力不到 50 时国少名额）照实印 0 / 100
    var tail = opt.odds && opt.odds.length === 2 ? a + "% " + opt.odds[0] + " / " + (100 - a) + "% " + opt.odds[1]
      : rt ? "成功率 " + (rt.side > 0 ? a : 100 - a) + "%" : "";
    return tail ? (h ? h + " · " + tail : tail) : h;
  }

  function rawHint(opt) {
    if (typeof opt.hint !== "function") return opt.hint || "";
    var s = snap();
    return opt.hint(s, optOdds(opt, s)) || "";
  }
  function stripOdds(h) { return String(h).replace(/\d+(?:\.\d+)?\s*%\s*/g, ""); }

  /* 作弊码：带概率的选项一律掷出对自己有利的那一支。

     没有做成「把 hit() 钉成 true」，因为「命中」不等于「走运」：反腐那条
     hit 掷中的就是「上了通报，终身禁足」，钉成 true 等于自己往里跳。
     事件库里这类反着写的不止一条，靠人工挑出来标注，以后新加一条就漏一条。

     所以两支都算：同一个 rng 起点上跑两遍，按 resultScore 打分留下更好的那个，
     rngState 也落到那一支跑完的位置。不掷骰子的选项两支跑出来一样，等于没变。
     服务端重放走的是同一个函数，所以作弊局照样能过重放校验。 */
  function cheatResolve(opt) {
    var st = S.rngState;
    var best = null, bestState = st, bestScore = -Infinity;
    for (var i = 0; i < 2; i++) {
      S.rngState = st;
      if (window.EV_ROLL) { window.EV_ROLL.reset(); window.EV_ROLL.force(i === 0); }
      var sn = snap();
      var res = opt.apply(sn, rnd, optOdds(opt, sn));
      var sc = resultScore(res);
      // 严格大于：两支打平时留下先跑的那个，选法不依赖遍历顺序之外的任何东西
      if (sc > bestScore) {
        bestScore = sc; bestState = S.rngState;
        best = { res: res, opt: opt, roll: window.EV_ROLL ? window.EV_ROLL.last() : null };
      }
    }
    if (window.EV_ROLL) window.EV_ROLL.force(null);
    S.rngState = bestState;
    return best;
  }

  /* 给一个事件结果打分，只有 cheatResolve 用。
     能直接终结这一局的（终身禁足、逼你挂靴）给到别的项加不回来的量级；
     出不了国单列一条 —— 欧冠是 GOAT 三件套里唯一只能在欧洲拿的那件。 */
  function resultScore(r) {
    if (!r) return -Infinity;
    var v = 0;
    if (r.banned) v -= 1e6;
    if (r.retire) v -= 1e6;
    if (r.ban) v -= r.ban * 400;
    if (r.banGames) v -= r.banGames * 8;
    if (r.stagnate) v -= 150;
    if (r.lockAbroad) v -= r.lockAbroad * 60;
    if (r.returnHome) v -= 300;
    if (r.leave) v -= 15;
    if (r.goAbroad) v += 30;
    v += (r.ovr || 0) * 10;
    v += (r.roleDelta || 0) * 20;
    v += (r.fame || 0);
    // 2 → 8：国家队改成掷骰子入选之后，一场国脚出场从「反正每季白送四场」
    // 变成了要凭主力位置换来的东西，作弊码估值得跟着涨。
    v += (r.caps || 0) * 8;
    // 清白和关系每步都被 nextStep 复位回 100，本来一分不值，
    // 留一点权重只是为了在别处打平时当个决胜。
    v += ((r.clean || 0) + (r.guanxi || 0)) * .1;
    v += (r.money || 0) * .02;
    return v;
  }

  /* 记一次选择。位置很讲究：确认这一步合法之后、消耗 rng 之前。
     序列和 rng 的推进必须严格同步，服务端才能照着重放出同一段人生。 */
  function note(key) { if (S.choices) S.choices.push(String(key)); }

  // 抽签演完（或压根没演）之后才落账：结果文案 + 属性变化
  function commitEvent(res) {
    if (!S.pending) return null;
    // 转账以可用余额为限；部分付款时按实付金额记账。
    if (isFamilyPayment(res) && S.money < res.home.back) {
      var paid = Math.max(0, S.money);
      res = Object.assign({}, res, {
        money: -paid, home: { back: paid }, spend: null,
        text: !paid ? "你联系了家里，手头暂时没有钱能转过去。"
          : res.spend ? "你先给家里转了手头能拿出来的钱，买房的事以后再商量。"
          : "你把手头能拿出来的钱先转给了家里。"
      });
    }
    S.pending.result = { text: interpolate(res.text), deltas: applyResult(res) };
    // 虎扑版：判了停赛 / 禁赛的记下来，结果卡上能看视频申诉（appeal）
    if (LOW_ADS && LOW_ADS.appeal && !S.cheat && !S.banned && (res.banGames > 0 || res.ban > 0)) {
      S.pending.result.ban = { games: res.banGames || 0, seasons: res.ban || 0 };
    }
    return S.pending.result;
  }

  /* ==================== 情绪最低点的广告位（LOW_ADS 开着才走，见文件顶上那一节） ==================== */

  // 申诉：按场的停赛减一半（向上取整），按赛季的禁赛每季改成 banSeasonGames 场。每个事件结果一次
  function appeal() {
    var pd = S && S.pending, b = pd && pd.result && pd.result.ban;
    if (!LOW_ADS || !LOW_ADS.appeal || !b || b.done || S.banned) return false;
    var cut = Math.min(S.banGames, Math.ceil(b.games * LOW_ADS.appeal));
    var seasons = Math.min(S.banLeft, b.seasons);
    S.banGames -= cut;
    S.banLeft -= seasons;
    S.banGames += seasons * LOW_ADS.banSeasonGames;
    b.done = true;
    var bits = [];
    if (cut) bits.push("停赛 −" + cut + " 场");
    if (seasons) bits.push("禁赛改成 " + seasons * LOW_ADS.banSeasonGames + " 场");
    if (!bits.length) return false;
    pd.result.deltas.push({ cls: "up", text: "申诉成功 · " + bits.join(" · ") });
    return true;
  }

  // 这张战报里伤掉了多少能力（负数）；没伤、或者已经康复过了是 0
  function rehabLoss() {
    var pd = S && S.pending;
    if (!LOW_ADS || !LOW_ADS.rehab || !pd || pd.type !== "report" || pd.rehab != null || S.cheat) return 0;
    var hurt = 0;
    (pd.recs || []).forEach(function (r) { if (r.injury < 0) hurt += r.injury; });
    return hurt;
  }
  // 康复：把伤掉的能力还回 LOW_ADS.rehab 那个比例（伤停减半）。每张战报一次
  function rehab() {
    var hurt = rehabLoss();
    if (!hurt) return 0;
    var pd = S.pending, back = Math.round(-hurt * LOW_ADS.rehab * 10) / 10;
    S.ovr = clamp(S.ovr + back, 12, 99);
    S.maxOvr = Math.max(S.maxOvr, S.ovr);
    pd.rehab = back;
    // 战报上那一季末的能力跟着改（存档来回之后 pd.recs 和 S.seasons 不是同一份，两边都改）
    var last = pd.recs[pd.recs.length - 1], s = S.seasons[S.seasons.length - 1];
    last.ovrEnd = Math.round(S.ovr);
    if (s && s.age === last.age) s.ovrEnd = last.ovrEnd;
    return back;
  }

  /* 再等一家报价（每个转会窗一次）。转会窗里从 pickOffers 再要一家没出现过的；
     没人要、只剩挂靴（retire_forced）的时候 pickOffers 一家都给不出来，就从国内最低一档里给一份，
     这一步把挂靴改成一个有报价的转会窗。返回新那家的 id，给不出来返回 null。 */
  function moreOffer() {
    var pd = S && S.pending;
    if (!LOW_ADS || !LOW_ADS.moreOffer || !pd || pd.moreUsed || S.cheat) return null;
    if (pd.type !== "transfer" && pd.type !== "retire_forced") return null;
    var have = {}, cur = curTeam();
    if (cur) have[cur.id] = 1;
    (pd.offers || []).concat(pd.loans || []).forEach(function (id) { have[id] = 1; });
    var t = null;
    if (pd.type === "transfer") {
      var more = pickOffers((pd.offers || []).length + 3).filter(function (x) { return !have[x.id]; });
      t = more[0] || null;
    }
    if (!t) {
      var low = D.TEAMS.filter(function (x) { return !have[x.id] && leagueOfTeam(x).cn && x.rep <= 0; });
      if (!low.length) low = D.TEAMS.filter(function (x) { return !have[x.id] && leagueOfTeam(x).cn && x.rep <= 1; });
      t = low.length ? rpick(low) : null;
    }
    if (!t) return null;
    if (pd.type === "retire_forced") {
      S.pending = pd = { type: "transfer", fired: false, mustLeave: false, offers: [], loans: [],
        backFrom: null, canStay: false, stayKind: null, canRetire: true, noOne: true };
    }
    pd.offers.push(t.id);
    pd.moreUsed = true;
    return t.id;
  }

  // 一步到位的决策。服务端重放走这条；浏览器只有非抽签的几种 pending 走这条。
  function choose(key) {
    var pd = S.pending;
    if (!pd) return false;

    if (pd.type === "random") {
      if (pd.kick) return evKick(key);          // 虎扑版：事件里轮到你那一下
      if (evKickStart(key)) return true;        // 选的是场上那一下：先挂小游戏，不掷
      var r = resolveEvent(key);
      if (r === null) { nextStep(); return true; }
      if (!r) return false;
      commitEvent(r.res);
      return true;
    }

    // 虎扑版：青训被刷，不再试训了（只有一个 key "end"）
    if (pd.type === "youth_cut") {
      if (key !== "end") return false;
      note(key);
      S.pending = null;
      goSummary("青训淘汰");
      return true;
    }

    /* 12 岁选青训路子。天赋在这一步掷 —— 原来是 16 岁进梯队时掷的，
       现在成长从 12 岁就开始算，天赋必须先定下来，否则青训那四年
       等于所有人同一个倍率，路子选了也看不出区别。
       遗产里的天赋照旧加在掷完之后，不参与那一掷：同一颗种子在第一世和
       第五世掷出来的是同一个底子，差的只是加成。 */
    if (pd.type === "youth_path") {
      var ytid = pd.offers[Number(key)];
      if (!ytid) return false;
      note(key);
      S.youthTeamId = ytid;
      // 送出国那条要家里掏钱。扣到负数是常事，那正是这条路的分量所在
      if (!leagueOfTeam(teamById(ytid)).cn) {
        S.money -= D.YOUTH_ABROAD_FEE;
        S.flags.youthAbroad = true;
        /* 这笔钱记在「家里」名下，不记在你名下 —— 十二岁的孩子没有钱包，
           这 45 万是父母掏的。结算页拿它跟你后来给家里的钱摆在一起，
           那两个数并排放着就是这条线要说的全部意思。 */
        if (S.life && S.life.home) S.life.home.out += D.YOUTH_ABROAD_FEE;
      }
      /* START_TALENT 打开时天赋在 newState 里已经掷好了，这儿一掷都不能补 ——
         补的话不光会把开局给玩家看过的那个百分位改掉（等于当面撒谎），
         还会多消耗一次 rnd()，后面整条随机流跟着错位。 */
      if (!START_TALENT) {
        S.talent = talentOf(rnd(), S.legacy);
      }
      S.pending = null;
      nextStep();
      return true;
    }

    if (pd.type === "academy") {
      /* 「再在梯队练一年」：不签成年队，回青训那条线上再走一年。
         phase 要拨回 youth —— makeAcademy 之前已经把它设成 career 了。 */
      if (key === "youth") {
        if (!pd.canStayYouth) return false;
        note(key);
        S.phase = "youth";
        S.pending = null;
        nextStep();
        return true;
      }
      var tid = pd.offers[Number(key)];
      if (!tid) return false;
      note(key);
      doTransfer(tid, true);
      S.pending = null;
      nextStep();
      return true;
    }

    if (pd.type === "transfer") {
      // noOne：虎扑版从「没人要」那一步看视频等来的这一家，最后还是挂靴的话照旧算无人问津
      if (key === "retire") { note(key); goSummary(pd.noOne ? "无人问津" : "主动挂靴"); return true; }
      if (key === "stay") {
        note(key);
        S.contractLeft = applyStayTerms(pd.stayKind);
        S.pending = null; nextStep(); return true;
      }
      // 外租：key 是 "loan0" / "loan1"，母队那份合同不动，只签一期租约
      if (key.indexOf("loan") === 0) {
        var lt = pd.loans && pd.loans[Number(key.slice(4))];
        if (!lt) return false;
        note(key);
        doLoan(lt);
        S.pending = null;
        nextStep();
        return true;
      }
      var t2 = pd.offers[Number(key)];
      if (!t2) return false;
      note(key);
      doTransfer(t2, true);
      S.pending = null;
      nextStep();
      return true;
    }

    if (pd.type === "staff") {
      note(key);
      // "skip" = 这次谁也不请。签下来的当季就开始收费（下一个赛季开头扣）
      if (key !== "skip" && pd.offers.indexOf(key) >= 0) {
        S.staff = S.staff || {};
        S.staff[key] = true;
      }
      S.pending = null;
      nextStep();
      return true;
    }

    if (pd.type === "bigmatch") {
      if (pd.result) return false;          // 已经踢完了，等「继续」
      if (pd.kick) return bigKick(key);     // 虎扑版：轮到你踢的那一脚
      return bigMatchResolve(key);
    }

    if (pd.type === "retire_forced") { note(key); goSummary("无人问津"); return true; }
    return false;
  }

  // 「继续」。没有分支可选，所以重放时服务端自己推，不占选择序列的位置。
  function cont() {
    var pd = S.pending;
    if (!pd) { nextStep(); return; }
    /* 还没做的决策不能靠「继续」糊弄过去。

       这儿本来有一句兜底的 `S.pending = null; nextStep();`，会把任何不认识的
       pending 直接丢掉。关键战撞上它的后果不只是少踢一场球：S.period 还挂着，
       nextStep 又会开一期新的，年表里凭空多出几个赛季；团队那次是签约被
       静默跳过，黄金样本和服务端重放对不上 293 局。两次都是同一个洞。

       所以改成白名单：只有「战报」和「已经出了结果的事件 / 关键战」能靠继续推进，
       别的一律不动。以后再加决策类型，忘了改这儿也只是卡住不动，
       不会变成「看着正常、其实少走了一步」。 */
    var advance = pd.type === "report" ||
      ((pd.type === "random" || pd.type === "bigmatch") && pd.result);
    if (!advance) return;
    if (pd.type === "random" && pd.result) {
      S.pending = null;
      // 一期里有 35% 概率连着来第二件事。事件库有 50 多个，一期只抛一个的话
      // 单局只能见到五分之一的内容，太亏了。
      if (!S.flags._double && rnd() < .35) {
        var ev2 = pickEvent();
        if (ev2) {
          S.usedEvents[ev2.id] = (S.usedEvents[ev2.id] || 0) + 1;
          S.flags._evCount = (S.flags._evCount || 0) + 1;
          if (ev2.cn) S.flags._cnCount = (S.flags._cnCount || 0) + 1;
          S.flags._double = true;
          S.pending = { type: "random", eventId: ev2.id };
          return;
        }
      }
      /* 青训期没有赛季可跑。走 doPeriod 的话 runPeriod 会把职业赛季模拟
         拉起来 —— 一期在极速模式是三个赛季，一件十二岁的事情解决完，
         年龄直接推到十五六，青训那四年被整段吞掉（实测 youthLog 里
         只剩 12 岁和 16 岁两行）。这一段的推进只能由 youthStep 管。 */
      if (S.phase === "youth") { nextStep(); return; }
      doPeriod();
      return;
    }
    if (pd.type === "report") { S.pending = null; nextStep(); return; }
    /* 关键战踢完点「继续」：这一期还没跑完（比如普通模式两个赛季，
       决赛发生在第一季末），所以回到断点接着跑，而不是从 nextStep 重来 ——
       重来的话这一期会被跑两遍，年表上凭空多出几个赛季。 */
    if (pd.type === "bigmatch" && pd.result) {
      if (pd.book) bigBookLater();          // 虎扑版输了的那场：没看视频再踢，这时候才落账
      S.pending = null;
      // 虎扑版：洲际半决赛赢了，紧接着踢决赛（同一季，一场接一场）
      if (S.bigNext) { S.bigQ = [S.bigNext]; S.bigNext = null; bigMatchOpen(); return; }
      if (S.period) {
        var recs = runPeriodStep();
        if (recs) S.pending = { type: "report", recs: recs };
        return;
      }
      nextStep();
      return;
    }
    S.pending = null;
    nextStep();
  }

  /* ==================== 导出 ====================
     game.js 用一段局部别名整个接住，所以那边几百个调用点一个字都不用改。 */

  window.SIM = {
    // —— 状态所有权 ——
    attach: function (st) { S = st; return S; },
    state: function () { return S; },
    newState: function (mode, identity, seed, legacy) {
      S = newState(mode, identity, seed, legacy);
      return S;
    },

    // —— 决策与推进 ——
    nextStep: nextStep, doPeriod: doPeriod, choose: choose, cont: cont,
    resolveEvent: resolveEvent, commitEvent: commitEvent, goSummary: goSummary,
    optHint: optHint,
    // 掷骰加成 / 难度（ROLL_TILT 关着时三个都是空操作）
    optRoll: optRoll, rollBoost: rollBoost, boostRoll: boostRoll, ROLL_TILT: ROLL_TILT,
    // 关键战自己踢的那几脚（BIG_KICK 关着时 kickInfo 恒为 null，其余三个什么都不做）
    kickInfo: kickInfo, kickOpt: kickOpt, kickMiss: kickMiss, kickRetry: kickRetry, bigAgain: bigAgain, BIG_KICK: BIG_KICK,
    KICK_KEYS: KICK_KEYS,
    // 情绪最低点的广告位（LOW_ADS 关着时全是空操作）：青训再试训、康复、申诉、再等一家报价、遗产翻倍
    rechoose: rechoose, canRechoose: canRechoose,
    youthRetry: youthRetry, rehab: rehab, rehabLoss: rehabLoss, appeal: appeal, moreOffer: moreOffer,
    legacyX2: legacyX2, LOW_ADS: LOW_ADS,
    // 关键战中场那三个选择，界面照着它渲染
    BIG_OPTS: BIG_OPTS,
    // 团队的价目表，界面和结算页都要读
    STAFF: STAFF, staffById: staffById, staffFee: staffFee, staffPrice: staffPrice,
    // 球队现在在哪个联赛（升降级之后 t.league 不再是答案，界面也得走这个）
    leagueOfTeam: leagueOfTeam,
    makeAcademy: makeAcademy, makeTransfer: makeTransfer,
    // 转会页的报价单（年薪 + 去了是什么地位），和发薪走同一个公式
    offerBrief: offerBrief, wageAt: wageAt,
    // 报价单上那笔钱：这家把你买走要付多少（欧元）
    transferFee: transferFee,
    // 「留在原队」那张卡：留下来之后的工资和地位（地位按扣完之后算）
    stayBrief: stayBrief,
    // 青训：这支队的青训营叫什么（拉玛西亚 / 卡斯蒂亚 / 「XX 梯队」）
    academyName: academyName, YOUTH_ADULT_OVR: YOUTH_ADULT_OVR,
    // 只给 tools/verify-bigmatch-conf.js 用：单独抽对手，不用跑整段生涯
    bigOpponent: bigOpponent,

    // —— 随机 ——
    rnd: rnd, rint: rint, rpick: rpick, shuffle: shuffle, rweight: rweight, hashStr: hashStr,

    // —— 查询与换算 ——
    clamp: clamp, teamById: teamById, leagueById: leagueById, posById: posById,
    curTeam: curTeam, curLeague: curLeague, inChina: inChina, originById: originById,
    isNear: isNear, isHome: isHome,
    fmtMoney: fmtMoney, fmtValue: fmtValue, valueOf: valueOf,

    // —— 事件与模拟 ——
    snap: snap, stageOf: stageOf, pickRival: pickRival, interpolate: interpolate,
    pickEvent: pickEvent, applyResult: applyResult,
    // roleAtTeam 露出来是给 tools 下的体检脚本用的（外租目的地得验「去了能踢上球」），
    // 界面上要问「去了是什么地位」走的是 offerBrief，不是这一个
    growthRange: growthRange, computeRole: computeRole, roleAtTeam: roleAtTeam,
    posRates: posRates,
    starPower: starPower, nationalOdds: nationalOdds, runTournament: runTournament,
    natBest: natBest, natResult: natResult, simulateOneSeason: simulateOneSeason,
    addAward: addAward, runPeriod: runPeriod,
    doTransfer: doTransfer, pickOffers: pickOffers, offerOption: offerOption,

    // —— 结算 ——
    buildProfile: buildProfile,

    // —— 下一世 ——
    legacyFrom: legacyFrom, normLegacy: normLegacy, LEGACY_CAP: LEGACY_CAP,

    // —— 常量 ——
    SAVE_VER: SAVE_VER, MODES: MODES, ORIGINS: ORIGINS,
    NEAR_TEAMS: NEAR_TEAMS, HOME_TEAMS: HOME_TEAMS,
    NAT_RANK: NAT_RANK, NAT_SHORT: NAT_SHORT
  };
})();
