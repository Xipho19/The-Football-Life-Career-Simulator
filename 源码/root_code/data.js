/* 绿茵人生-生涯模拟器 —— 静态数据
   球队、联赛、位置、荣誉、称号。全部挂在 window.DATA 上，game.js 直接读。

   关于队名的一条规矩：
   海外俱乐部用真名（那些事件都是转会、夺冠这类中性/正面情节）；
   中国联赛的队名全部是虚构的「城市＋中性词」——因为假球、行贿、欠薪这些桥段
   要落在具体俱乐部头上，挂真名就成了指名道姓的编排。虚构名一眼也能认出是哪座城，
   讽刺效果不打折，还顺手玩了中超「中性名」改革这个梗。
*/
(function () {
  "use strict";

  // ---------- 位置 ----------
  // group 决定用哪套统计口径：门将看零封/失球，其余看进球/助攻。
  var POSITIONS = [
    { id: "GK",  name: "门将",   group: "gk"  },
    { id: "CB",  name: "中后卫", group: "def" },
    { id: "LB",  name: "左后卫", group: "def" },
    { id: "RB",  name: "右后卫", group: "def" },
    { id: "CDM", name: "后腰",   group: "mid" },
    { id: "CM",  name: "中场",   group: "mid" },
    { id: "CAM", name: "前腰",   group: "mid" },
    { id: "LM",  name: "左前卫", group: "mid" },
    { id: "RM",  name: "右前卫", group: "mid" },
    { id: "LW",  name: "左边锋", group: "att" },
    { id: "RW",  name: "右边锋", group: "att" },
    { id: "ST",  name: "中锋",   group: "att" }
  ];

  // ---------- 联赛 ----------
  // rep 是联赛档次 0-5，和球队的 rep 一起决定夺冠概率、报价门槛、留洋难度。
  // cn=true 的联赛算「国内」，出国踢球才触发留洋线的事件。
  /* cover：这份数据覆盖了这个联赛多少「有可能夺冠的队」。夺冠概率归一时
     要乘它（见 sim.js 的 shareOf）—— 不写就是 1。

     为什么需要：归一的前提是「这个联赛的冠军一定出自这里列的队」。顶级联赛
     成立（中下游确实几乎不夺冠），二级联赛不成立：英冠真实有 24 支，这儿只列了 7 支，
     归一等于说另外 17 支永远拿不到冠军，于是利兹联每个赛季有 16.7% 夺冠升级。
     实测这一条会顺着「冠军 = 直接升上去」把人一路送进五大联赛：
     「留洋天花板」从 9.8% 涨到 12.6%，「虐菜王」从 0.4% 涨到 7.2%。
     .5 是数出来的：近六个英冠冠军里，这儿列的这六支占了三个。 */
  var LEAGUES = [
    { id: "csl",  name: "中超",     country: "CN", rep: 2, cn: true,  cup: "足协杯", cont: "亚冠" },
    { id: "cl1",  name: "中甲",     country: "CN", rep: 1, cn: true,  cup: "足协杯", cont: null  , cover: 0.5 },
    { id: "epl",  name: "英超",     country: "EN", rep: 5, cn: false, cup: "足总杯", cont: "欧冠" },
    { id: "liga", name: "西甲",     country: "ES", rep: 5, cn: false, cup: "国王杯", cont: "欧冠" },
    { id: "bund", name: "德甲",     country: "DE", rep: 4, cn: false, cup: "德国杯", cont: "欧冠" },
    { id: "seri", name: "意甲",     country: "IT", rep: 4, cn: false, cup: "意大利杯", cont: "欧冠" },
    { id: "l1",   name: "法甲",     country: "FR", rep: 4, cn: false, cup: "法国杯", cont: "欧冠" },
    { id: "ere",  name: "荷甲",     country: "NL", rep: 3, cn: false, cup: "荷兰杯", cont: "欧冠" },
    { id: "pri",  name: "葡超",     country: "PT", rep: 3, cn: false, cup: "葡萄牙杯", cont: "欧冠" },
    { id: "jup",  name: "比甲",     country: "BE", rep: 2, cn: false, cup: "比利时杯", cont: "欧联", cover: 0.8 },
    { id: "seg",  name: "西乙",     country: "ES", rep: 2, cn: false, cup: "国王杯", cont: null  , cover: 0.5 },
    { id: "b2",   name: "德乙",     country: "DE", rep: 2, cn: false, cup: "德国杯", cont: null  , cover: 0.5 },
    { id: "ch",   name: "英冠",     country: "EN", rep: 2, cn: false, cup: "足总杯", cont: null  , cover: 0.5 },
    { id: "jl",   name: "日职",     country: "JP", rep: 2, cn: false, cup: "天皇杯", cont: "亚冠", cover: 0.8 },
    { id: "kl",   name: "K联赛",   country: "KR", rep: 2, cn: false, cup: "韩国杯", cont: "亚冠", cover: 0.8 },
    { id: "spl",  name: "沙特联",   country: "SA", rep: 3, cn: false, cup: "国王杯", cont: "亚冠" },
    { id: "mls",  name: "美职联",   country: "US", rep: 2, cn: false, cup: "公开杯", cont: null  , cover: 0.8 }
  ];

  // ---------- 球队 ----------
  // rep 0-5：0 是保级队，5 是欧洲豪门。同时决定夺冠概率和它愿不愿意要你。
  // color 只用来给卡片描边和角标上色。
  var TEAMS = [
    // —— 中超（虚构队名，见文件头说明）——
    { id: "cn-jing",  name: "京城蓝盾",   league: "csl", rep: 3, color: "#1F4E9C" },
    { id: "cn-hu",    name: "沪上浦江",   league: "csl", rep: 3, color: "#C8102E" },
    { id: "cn-yue",   name: "南粤羊城",   league: "csl", rep: 3, color: "#E03A3E" },
    { id: "cn-lu",    name: "齐鲁泰岳",   league: "csl", rep: 3, color: "#F26522" },
    { id: "cn-jiang", name: "江城长江",   league: "csl", rep: 2, color: "#0F7B6C" },
    { id: "cn-rong",  name: "蓉城芙蓉",   league: "csl", rep: 2, color: "#D4373E" },
    { id: "cn-jin",   name: "津门海河",   league: "csl", rep: 2, color: "#1A6FB4" },
    { id: "cn-dl",    name: "大连星海",   league: "csl", rep: 2, color: "#2E86C1" },
    { id: "cn-changan",name:"长安古都",   league: "csl", rep: 2, color: "#8E44AD" },
    { id: "cn-peng",  name: "鹏城湾区",   league: "csl", rep: 2, color: "#E67E22" },
    { id: "cn-zhong", name: "中原绿城",   league: "csl", rep: 1, color: "#27AE60" },
    { id: "cn-qian",  name: "浙水钱塘",   league: "csl", rep: 1, color: "#16A085" },
    // —— 中甲 ——
    { id: "cn-yun",   name: "彩云高原",   league: "cl1", rep: 1, color: "#2980B9" },
    { id: "cn-gan",   name: "赣江八一",   league: "cl1", rep: 1, color: "#C0392B" },
    /* 队徽换成了「岳麓书院」那张 —— 麓山就是岳麓山，跟队名说的是同一座山。
       主色跟着从灰改成徽上的藏青。 */
    { id: "cn-xiang", name: "湘江麓山",   league: "cl1", rep: 1, color: "#1B4F72" },
    /* 河北单独立成一个出身之后，本省得有一支进得去的队 —— 没有的话，
       选河北的人青训第一步就只能往外走，而河北四面环着京津鲁豫，
       「家门口没有出路」该体现在苗子被挑走上，不该体现在连队都没有。 */
    { id: "cn-ji",    name: "河北长城",   league: "cl1", rep: 1, color: "#B03A2E" },
    { id: "cn-hei",   name: "北疆冰城",   league: "cl1", rep: 0, color: "#34495E" },
    { id: "cn-min",   name: "闽海鹭岛",   league: "cl1", rep: 0, color: "#1ABC9C" },
    { id: "cn-huai",  name: "淮上淝水",   league: "cl1", rep: 0, color: "#95A5A6" },
    // —— 英超 ——
    { id: "mci", name: "曼城",     league: "epl", rep: 5, academy: "曼城学院", color: "#6CABDD" },
    { id: "liv", name: "利物浦",   league: "epl", rep: 5, academy: "柯克比", color: "#C8102E" },
    { id: "ars", name: "阿森纳",   league: "epl", rep: 5, academy: "海布里学院", color: "#EF0107" },
    { id: "mun", name: "曼联",     league: "epl", rep: 4, academy: "卡灵顿", color: "#DA291C" },
    { id: "che", name: "切尔西",   league: "epl", rep: 4, academy: "科巴姆", color: "#034694" },
    { id: "tot", name: "热刺",     league: "epl", rep: 4, academy: "恩菲尔德学院", color: "#132257" },
    { id: "new", name: "纽卡斯尔", league: "epl", rep: 3, color: "#241F20" },
    { id: "avl", name: "阿斯顿维拉",league:"epl", rep: 3, color: "#670E36" },
    { id: "bha", name: "布莱顿",   league: "epl", rep: 3, color: "#0057B8" },
    { id: "ful", name: "富勒姆",   league: "epl", rep: 2, color: "#000000" },
    { id: "bre", name: "布伦特福德",league:"epl", rep: 2, color: "#E30613" },
    { id: "eve", name: "埃弗顿",   league: "epl", rep: 2, color: "#003399" },
    { id: "cry", name: "水晶宫", league: "epl", rep: 2, color: "#1B458F" },
    { id: "nfo", name: "诺丁汉森林", league: "epl", rep: 2, color: "#E53233" },
    { id: "whu", name: "西汉姆联", league: "epl", rep: 3, color: "#7A263A" },
    { id: "wol", name: "狼队", league: "epl", rep: 2, color: "#FDB913" },
    // —— 西甲 ——
    { id: "rma", name: "皇家马德里",league:"liga", rep: 5, academy: "卡斯蒂亚", color: "#FEBE10" },
    { id: "bar", name: "巴塞罗那", league: "liga", rep: 5, academy: "拉玛西亚", color: "#A50044" },
    { id: "atm", name: "马竞",     league: "liga", rep: 4, academy: "马竞青训营", color: "#CB3524" },
    { id: "ath", name: "毕尔巴鄂", league: "liga", rep: 3, academy: "莱萨梅", color: "#EE2523" },
    { id: "rso", name: "皇家社会", league: "liga", rep: 3, color: "#0067B1" },
    { id: "vil", name: "比利亚雷亚尔",league:"liga",rep: 3, color: "#FFE667" },
    { id: "bet", name: "皇家贝蒂斯",league:"liga", rep: 2, color: "#00954C" },
    { id: "sev", name: "塞维利亚", league: "liga", rep: 2, color: "#D8112B" },
    { id: "gir", name: "赫罗纳",   league: "liga", rep: 2, color: "#CD2534" },
    { id: "val", name: "瓦伦西亚", league: "liga", rep: 3, color: "#F18E00" },
    { id: "cel", name: "塞尔塔", league: "liga", rep: 2, color: "#8AC3EE" },
    { id: "osa", name: "奥萨苏纳", league: "liga", rep: 2, color: "#CC0C0C" },
    // —— 德甲 ——
    { id: "bay", name: "拜仁慕尼黑",league:"bund", rep: 5, academy: "拜仁校园", color: "#DC052D" },
    { id: "bvb", name: "多特蒙德", league: "bund", rep: 4, academy: "多特青训营", color: "#FDE100" },
    { id: "lev", name: "勒沃库森", league: "bund", rep: 4, color: "#E32219" },
    { id: "rbl", name: "莱比锡",   league: "bund", rep: 3, color: "#DD0741" },
    { id: "sge", name: "法兰克福", league: "bund", rep: 3, color: "#E1000F" },
    { id: "vfb", name: "斯图加特", league: "bund", rep: 2, color: "#E32219" },
    { id: "fcu", name: "柏林联合", league: "bund", rep: 2, color: "#EB1923" },
    { id: "wob", name: "沃尔夫斯堡",league:"bund", rep: 2, color: "#65B32E" },
    { id: "bmg", name: "门兴格拉德巴赫", league: "bund", rep: 3, color: "#00A94F" },
    { id: "svw", name: "云达不莱梅", league: "bund", rep: 2, color: "#1D9053" },
    { id: "scf", name: "弗赖堡", league: "bund", rep: 3, color: "#C4021F" },
    // —— 意甲 ——
    { id: "int", name: "国际米兰", league: "seri", rep: 5, academy: "国米青训营", color: "#0068A8" },
    { id: "acm", name: "AC米兰",   league: "seri", rep: 4, academy: "米兰内洛", color: "#FB090B" },
    { id: "juv", name: "尤文图斯", league: "seri", rep: 4, academy: "尤文青训营", color: "#000000" },
    { id: "nap", name: "那不勒斯", league: "seri", rep: 4, color: "#12A0D7" },
    { id: "rom", name: "罗马",     league: "seri", rep: 3, academy: "特里贡尼亚", color: "#8E1F2F" },
    { id: "ata", name: "亚特兰大", league: "seri", rep: 3, academy: "扎宁盖拉", color: "#1D71B8" },
    { id: "laz", name: "拉齐奥",   league: "seri", rep: 3, color: "#87D8F7" },
    { id: "tor", name: "都灵",     league: "seri", rep: 2, color: "#881600" },
    { id: "fio", name: "佛罗伦萨", league: "seri", rep: 3, color: "#582C83" },
    /* 博洛尼亚 rep3 → rep2。rep3 在这套数里是「争冠队」，跟波尔图、阿贾克斯、
       本菲卡同一档 —— 那三支是真拿过欧冠、年年争本国联赛冠军的，博洛尼亚不是
       （上一次意甲冠军 1964 年）。用户报的「博洛尼亚也有欧冠冠军」「甚至有意甲冠军」
       有一半出在这儿：档次给高了，概率表再准也白搭。
       rep2 之后它的欧冠概率是 0，意甲冠军落到 0.9%/赛季。
       同一档里佛罗伦萨、布莱顿、西汉姆联也偏高，先只动被点名的这一支。 */
    { id: "bol", name: "博洛尼亚", league: "seri", rep: 2, color: "#9C2424" },
    { id: "udi", name: "乌迪内斯", league: "seri", rep: 2, color: "#1A1A1A" },
    // —— 法甲 ——
    { id: "psg", name: "巴黎圣日耳曼",league:"l1", rep: 5, academy: "普瓦西训练营", color: "#004170" },
    { id: "mar", name: "马赛",     league: "l1", rep: 3, color: "#2FAEE0" },
    { id: "lyo", name: "里昂",     league: "l1", rep: 3, academy: "里昂青训营", color: "#083D77" },
    { id: "mon", name: "摩纳哥",   league: "l1", rep: 3, academy: "摩纳哥学院", color: "#E63312" },
    { id: "lil", name: "里尔",     league: "l1", rep: 3, color: "#E01E13" },
    { id: "ren", name: "雷恩",     league: "l1", rep: 2, color: "#E23838" },
    { id: "nic", name: "尼斯", league: "l1", rep: 3, color: "#E01C3C" },
    { id: "len", name: "朗斯", league: "l1", rep: 3, color: "#9C2424" },
    { id: "rcs", name: "斯特拉斯堡", league: "l1", rep: 2, color: "#0C9CE4" },
    // —— 荷甲 / 葡超 / 比甲：留洋跳板 ——
    { id: "aja", name: "阿贾克斯", league: "ere", rep: 3, academy: "阿贾克斯青训营", color: "#D2122E" },
    { id: "psv", name: "埃因霍温", league: "ere", rep: 3, academy: "埃因霍温青训营", color: "#EE2223" },
    { id: "fey", name: "费耶诺德", league: "ere", rep: 3, academy: "瓦尔哈拉", color: "#DA020E" },
    { id: "az",  name: "阿尔克马尔",league:"ere", rep: 2, color: "#DC052D" },
    { id: "utr", name: "乌得勒支", league: "ere", rep: 1, color: "#E2001A" },
    { id: "ben", name: "本菲卡",   league: "pri", rep: 3, academy: "海鸥巢", color: "#E30613" },
    { id: "por", name: "波尔图",   league: "pri", rep: 3, academy: "波尔图龙穴", color: "#00428C" },
    { id: "spo", name: "葡萄牙体育",league:"pri", rep: 3, academy: "阿尔科舍特", color: "#008057" },
    { id: "bra", name: "布拉加",   league: "pri", rep: 2, color: "#B01B2E" },
    { id: "vit", name: "吉马良斯", league: "pri", rep: 1, color: "#FFFFFF" },
    { id: "clb", name: "布鲁日",   league: "jup", rep: 2, color: "#005AA0" },
    { id: "and", name: "安德莱赫特",league:"jup", rep: 2, color: "#89179A" },
    { id: "gnk", name: "亨克",     league: "jup", rep: 1, color: "#005BA9" },
    { id: "eup", name: "欧本",     league: "jup", rep: 0, color: "#000000" },
    // —— 欧洲二级联赛：留洋最常见的落点 ——
    { id: "spo2", name: "希洪竞技", league: "seg", rep: 1, color: "#E30613" },
    { id: "hue",  name: "韦斯卡",   league: "seg", rep: 0, color: "#003DA5" },
    { id: "eib",  name: "埃瓦尔",   league: "seg", rep: 1, color: "#0C4CA3" },
    { id: "zar", name: "萨拉戈萨", league: "seg", rep: 1, color: "#1B4F9C" },
    { id: "dep", name: "拉科鲁尼亚", league: "seg", rep: 1, color: "#0067B2" },
    { id: "hsv",  name: "汉堡",     league: "b2",  rep: 1, color: "#0A2D6B" },
    { id: "s04",  name: "沙尔克04", league: "b2",  rep: 1, color: "#004D9D" },
    { id: "kar",  name: "卡尔斯鲁厄",league:"b2",  rep: 0, color: "#0055A5" },
    { id: "pau", name: "圣保利", league: "b2", rep: 1, color: "#A02B22" },
    { id: "boc", name: "波鸿", league: "b2", rep: 1, color: "#0C549C" },
    { id: "lee",  name: "利兹联",   league: "ch",  rep: 1, color: "#FFCD00" },
    { id: "sou",  name: "南安普顿", league: "ch",  rep: 1, color: "#D71920" },
    { id: "sto",  name: "斯托克城", league: "ch",  rep: 0, color: "#E03A3E" },
    { id: "sun", name: "桑德兰", league: "ch", rep: 1, color: "#E40C24" },
    { id: "mid", name: "米德尔斯堡", league: "ch", rep: 1, color: "#CC0C3C" },
    { id: "wba", name: "西布罗姆维奇", league: "ch", rep: 1, color: "#122F67" },
    { id: "nor", name: "诺维奇", league: "ch", rep: 1, color: "#FFF200" },
    // —— 亚洲 / 其他 ——
    { id: "kaw", name: "川崎前锋", league: "jl", rep: 2, color: "#009FE8" },
    { id: "yok", name: "横滨水手", league: "jl", rep: 2, color: "#004098" },
    { id: "urw", name: "浦和红钻", league: "jl", rep: 2, color: "#E60012" },
    { id: "kob", name: "神户胜利船", league: "jl", rep: 2, color: "#862633" },
    { id: "ulh", name: "蔚山现代", league: "kl", rep: 2, color: "#0C4DA2" },
    { id: "jbh", name: "全北现代", league: "kl", rep: 2, color: "#005A2B" },
    { id: "hil", name: "利雅得新月",league:"spl", rep: 3, color: "#0055A5" },
    { id: "nsr", name: "利雅得胜利",league:"spl", rep: 3, color: "#FFD100" },
    { id: "ahl", name: "吉达联合", league: "spl", rep: 3, color: "#000000" },
    { id: "itt", name: "吉达国民", league: "spl", rep: 2, color: "#009639" },
    { id: "iam", name: "迈阿密国际",league:"mls", rep: 2, color: "#F7B5CD" },
    { id: "lfc", name: "洛杉矶FC",  league: "mls", rep: 2, color: "#C39E6D" },
    { id: "nyc", name: "纽约城", league: "mls", rep: 2, color: "#6CABDD" }
  ];

  // ---------- 荣誉 ----------
  // 俱乐部荣誉的基础概率按球队 rep 取值（下标就是 rep）。
  // 下标就是球队 rep。这组数调过一轮：原来 cont 给 rep3 的球队 8%/赛季，
  // 意味着在波尔图踢五年有三分之一的机会捧欧冠 —— 现实里葡超球队的欧冠夺冠率
  // 是百分之一二。欧冠只有真豪门才有实质机会，所以整条曲线往下压，
  // 亚冠另有倍率（见 game.js 的 contMultiplier），那边的竞争弱得多。
  /* ---------- 俱乐部荣誉 ----------

     国内的两项（联赛、杯赛）给的是**权重**不是概率：真正的概率由
     sim.js 的 shareOf 按「同场竞争的所有队」现算出来，w / Σw。

     为什么必须归一：一个赛季只有一个冠军，而原来这两行给的是各掷各的绝对概率，
     谁也没管加起来是不是一个。实测下来英超一季期望产出 3.19 个联赛冠军、
     意甲 2.25 个、西甲 2.09 个，而中甲只有 0.08 个 —— 用户报的
     「博洛尼亚甚至有意甲冠军」就是从这儿来的（rep3 一律 16%，
     不管它头上压着几支更强的队）。归一之后分配比例一点没变（豪门照旧最可能夺冠），
     变的只是总量：每个联赛每个赛季恰好产出一个冠军，中甲那种全是弱队的
     联赛也照样每年有冠军，二级联赛的升级路因此才走得通。

     权重比原来陡得多，因为归一会把差距压平：照老比例归一，博洛尼亚反而
     从 16% 涨到 17.6%（意甲总量 2.25 摊回 1）。现在这套跑出来 ——
       英超  曼城 22% · 曼联 8.5% · 纽卡 1.3% · 富勒姆 0.5%
       意甲  国米 40% · 尤文 15.5% · 博洛尼亚 2.3%
       法甲  巴黎 72% · 马赛 4.1%          荷甲  阿贾克斯 28%
     跟现实里那几个联赛的垄断程度对得上。rep0 拿不到冠军是有意的：
     保级队本来就不夺冠，它们要升级走的是附加赛那条路。 */
  var TROPHIES = {
    league:  { name: "联赛冠军",   share: "league", w: [0, .02, .06, .15, 1, 2.6] },
    cup:     { name: "国内杯赛",   share: "cup",    w: [.02, .04, .08, .15, .22, .28] },
    /* 洲际冠军不归一 —— 它跟国内赛事不一样，这份数据里的球队不等于参赛面
       （亚冠的真实参赛面比这 22 支大得多，归一等于把整个亚洲的冠军摊给它们，
       中超豪门会变成两年一个亚冠）。所以这一行还是绝对概率，
       只是整体按「欧冠一季就一个冠军」重新校准过。

       校准的依据：这份数据里 69 支欧洲球队打欧冠，老那套
       [.004, .07, .18] 加起来一季期望产出 **2.19 个**欧冠冠军 ——
       多出来的那一个多，就是用户看见「博洛尼亚也有欧冠冠军」的原因。
       收到 [.0015, .032, .082] 之后总量落回 0.99。

       比例本身没动多少，对得上现实：近十二年的欧冠冠军 11 座出自 rep5
       （皇马一家就六座），rep4 一座，rep3 三十年只有阿贾克斯 95、波尔图 04。
       rep5 一支队 8.2%/赛季，八支加起来 66%，正是那个垄断程度。

       亚冠那道系数跟着从 3.5 抬到 9：收紧的是欧冠的绝对值，
       中超豪门够得着亚冠这件事不该被顺手一起收掉（见 sim.js 那一行）。 */
    cont:    { name: "洲际冠军",   p: [0, 0, 0, .0015, .032, .082] },
    world:   { name: "世俱杯",     p: [0, 0, 0, .004, .012, .03] }
  };

  // 国家队荣誉：中国队的基础概率是另一套（见 game.js 的 nationalOdds）。
  var NATIONAL = {
    asia:  { name: "亚洲杯冠军" },
    wc:    { name: "世界杯冠军" },
    wcq:   { name: "打进世界杯" }
  };

  // 个人奖项的**唯一**名字来源：game.js 发奖用它，下面 ENDINGS 的判定也用它。
  // 以前这张表没人引用，两边各写各的中文字符串 —— game.js 发出去的是
  // 「欧洲金靴」，这表里写的是「金靴奖」，而「金靴」那条结局判的又是
  // 「金靴奖 + 中超金靴」。结果是：真拿到欧洲金靴的人，结局判定里一次也没被认出来。
  // 名字只写一遍，才不会再漂。
  var AWARDS = {
    ballon:  "金球奖",
    boot:    "欧洲金靴",
    glove:   "金手套",
    cslmvp:  "中超最佳球员",
    cslboot: "中超金靴",
    afcpoy:  "亚洲足球先生"
  };

  // ---------- 角色 ----------
  // 影响出场数、统计倍率，也是「连续 N 期低出场 → 不续约」的判定依据。
  // apps 是一个赛季的出场数。中超一年 30 轮，加上足协杯和亚冠，
  // 绝对主力封顶也就三十出头 —— 原来给到 [30,36] 偏高，一路累计下来
  // 二十五六岁就能刷到一百六七十场，不像话。
  // 后来又往回抬了两场：[24,30] 的上沿意味着「一年不缺阵」也才三十场，
  // 而绝对核心本来就该踢满联赛再加几场杯赛。真正让人觉得「怎么才踢十几场」的
  // 不是这个区间，是 computeRole 里 star 的门槛（见 game.js），那边一并改了。
  /* apps 是一个赛季的**总**出场，联赛 + 国内杯 + 洲际赛事都算在里面 ——
     以前只按联赛的量给（核心 26~32），于是整段生涯封顶在六百多场，
     而现实里那是个普通主力的数：普通职业球员 500~800，长青主力 800~1000，
     梅西 C 罗 1100~1400（C 罗 23 个赛季场均 54）。

     现在按真实构成拆：
       绝对核心  联赛 34 + 洲际 10 + 杯赛 6  ≈ 50
       主力      联赛 30 + 杯赛 5           ≈ 38
       轮换      两条线加起来打个对折
     没有按联赛级别区分轮数（中超 30 轮、五大联赛 38 轮），差的那几场
     由 rint 的区间吸收掉了。

     动这里会连带动进球、助攻、零封 —— 它们全是 apps × 系数 算出来的，
     所以金靴、金手套和 sniper/poacher/maestro/shutout/ironman 那几条门槛
     必须跟着一起抬，否则全部塌方。tools/career-stats.js 就是量这个的。 */
  var ROLES = {
    star:   { name: "绝对核心", apps: [44, 56], mult: 1.25, rank: 4 },
    starter:{ name: "主力",     apps: [34, 46], mult: 1.00, rank: 3 },
    rot:    { name: "轮换",     apps: [18, 30], mult: .62,  rank: 2 },
    sub:    { name: "替补",     apps: [6, 17],  mult: .30,  rank: 1 },
    bench:  { name: "饮水机",   apps: [0, 6],   mult: .08,  rank: 0 }
  };
  var ROLE_ORDER = ["bench", "sub", "rot", "starter", "star"];

  /* ---------- 青训梯队（12-15 岁）----------

     12 岁那一步选的是一支真球队的梯队，不是抽象的「路子」——
     用户原话：「12岁就要加入青训（先选一个中国梯队），16岁再选成年队，
     送出国踢就去其他小球队梯队或者大球队梯队」。
     所以选项是带队徽的球队卡，落点写进 S.youthTeamId，跟成年队共用同一份
     TEAMS / CRESTS，不另立一套数据，也不用再画一批队徽。

     梯队强不强直接由那支一线队的 rep 决定（见 sim.js 的 youthGrow / youthCut）：
     豪门梯队练得快、也刷得狠；保级队的梯队反过来。不写成表是有意的 ——
     写表就得给 122 支队各配一行，而 rep 已经把「这是什么级别的青训」说清楚了。

     YOUTH_ABROAD_FEE 是送出国那条的开销（万元）。出身给的家底大多几万到几十万，
     扣完通常是负的 —— 这不是数值失衡，这就是那条路的样子：砸锅卖铁送出去，
     成了是留洋捷径，没成是人财两空。 */
  var YOUTH_ABROAD_FEE = 45;

  // ---------- 伤病 ----------
  var INJURIES = [
    { name: "腘绳肌拉伤",   w: 24, ovr: -2 },
    { name: "半月板损伤",   w: 16, ovr: -3 },
    { name: "十字韧带断裂", w: 10, ovr: -6 },
    { name: "胫腓骨骨折",   w: 6,  ovr: -8 },
    { name: "跟腱断裂",     w: 3,  ovr: -11 },
    { name: "踝关节扭伤",   w: 18, ovr: -1 },
    { name: "小腿肌肉撕裂", w: 9,  ovr: -2 },
    { name: "跖骨骨折",     w: 6,  ovr: -4 },
    { name: "肩关节脱位",   w: 4,  ovr: -3 },
    { name: "腰椎间盘突出", w: 4,  ovr: -5 }
  ];

  // ---------- 成长曲线 ----------
  // 每个年龄段每赛季的能力增减区间 [min,max]，天赋档在此基础上加权（见 game.js）。
  // 这组数值调过两轮。第一轮往下压：原来 16-19 岁给到 [3,8]，跑 200 局下来人均最高能力 86，
  // 三成球员打到「中国梅西」，讽刺全没了。
  // 第二轮把人均从 74 抬到 76，抬的是**下沿**不是上沿 —— 上沿一动，
  // 天赋好又留洋的那批直接飞到 90 往上，88+ 会从 1% 涨到 6%；
  // 抬下沿只把「怎么练都不长个」的那批捞起来，中位数上去、天花板不动。
  // 顶上那一档另外靠 game.js 里的天花板阻尼（分子 102）按着。
  // 现在起步 45 左右的球员到 27 岁大概停在 76，85+ 仍然要天赋和留洋一起兑现。
  var GROWTH = [
    /* 12-15 岁是青训期（开局年龄从 16 提前到 12 之后才有的一段）。
       给得比 16-18 那档还高一点：这四年是长身体、定动作的年纪，
       现实里也是差距拉开得最快的时候。校准的目标是「16 岁那年的能力
       落回原来的开局分布」—— 原来直接从 42~47 起步，现在要靠这四年
       自己长上去，长歪了整条平衡线都得跟着重来。见 tools/youth-stats.js。 */
    { age: 12, d: [2.2, 5.2] },
    { age: 16, d: [4, 7.4] },
    { age: 18, d: [4, 7.4] },
    { age: 20, d: [2.6, 5.9] },
    { age: 22, d: [2.4, 5.1] },
    { age: 24, d: [1.4, 3.7] },
    { age: 26, d: [.35, 2.3] },
    { age: 28, d: [-.5, 1.4] },
    { age: 30, d: [-1.5, .7] },
    // 下坡这几档整体放缓了两成。原来 35 岁一个赛季就掉 1~4.5 分，
    // 普通模式一期两个赛季就是 -2 到 -9 —— 老将期任何「能力+」的选择都被压死，
    // 选什么都是往下掉。放缓之后一次好的选择能扛住一期的衰减，坏的还是扛不住。
    // 巅峰均值不受影响：峰值在 26~30 岁就定了，这几档只管峰值之后怎么落。
    { age: 32, d: [-2.4, -.4] },
    { age: 34, d: [-3.6, -.8] },
    { age: 36, d: [-5, -1.6] },
    { age: 38, d: [-6.5, -2.4] }
  ];

  // 能力 → 身价（欧元）。中间线性插值。
  // 身价整体下调过一轮：原来 ovr 74 就值两千多万欧，而中国球员的真实身价
  // 巅峰也就一千万欧上下。现在 70 分约 600 万、80 分约 2800 万，
  // 上亿要 90 分往上 —— 那已经是几代人一个的水平。
  /* 顶上那三档抬过一次（用户嫌 99 分只有 2.2 亿封顶）。
     现实的锚是：转会费纪录内马尔 2.22 亿欧，transfermarkt 的身价峰值
     姆巴佩 / 哈兰德 2 亿欧上下 —— 也就是说老表的 99 分正好压在现实纪录上。
     现在 90 分 1.5 亿、95 分 2.5 亿、99 分 3 亿：能到 90 的已经是
     世界级，那一档就该压着现实纪录走，99 分明确站到纪录之上。
     85 分往下一个数都没动，中段是这游戏绝大多数人待的地方，
     动了等于整体通胀。 */
  var VALUE_TABLE = [
    [40, 30000], [50, 150000], [55, 400000], [60, 1000000], [65, 2500000],
    [70, 6000000], [75, 13000000], [80, 28000000], [85, 55000000],
    [90, 150000000], [95, 250000000], [99, 300000000]
  ];

  // ---------- 结局称号 ----------
  // 从上往下匹配，第一个 test 通过的就是你的称号。fallback 放最后。
  // p = 玩家档案，见 game.js 的 buildProfile。
  /* 结局：从上往下匹配，第一个 test 通过的就是结局，所以顺序即优先级。
     写在前面的是「这段生涯最先该被人记住的那件事」，兜底的 plain 放最后。
     p 的字段见 game.js 的 buildProfile()。 */
  /* 顺序即优先级，一条生涯只会命中最上面那一条。分档的思路是：
       一 被抹掉的（污点盖过一切）
       二 国家队大赛（对中国球员来说，这是最先被人记住的事）
       三 个人荣誉与豪门履历
       四 位置专属的「一辈子做成了一件事」
       五 走过的路的形状（留洋、辗转、一人一城……）
       六 退役以后去了哪儿
       七 兜底
     每加一条都要往上放得够高才吃得到人 —— 放在「国足大腿」下面的分支，
     绝大多数会被那条 caps>=55 先截走。 */
  var ENDINGS = [
    /* ---- 零、没走到那一步（青训期就被刷掉）----

       开局年龄提前到 12 岁之后才有的一档。tier 0 跟别的档是互斥的：
       青训淘汰的生涯只在这一组里挑结局，正常退役的一条都不看
       （见 sim.js 的 goSummary）—— 「三十岁不到就挂靴」这种话
       放在一个十三岁就不踢球的孩子身上不成立。

       组内顺序 = 优先级：先看是不是送出国那条（欠着债、或者只是没留下来，
       这比年龄更该说出口），再看是哪一年被刷的。
       cut12 卡 <=12、cut13 卡 >=13、cut15 卡 >=15、cut_pro 卡 >=20，
       几条把 12 岁到 21 岁全覆盖，这一组一定有一条命中，
       不需要再挂一条恒真的兜底（挂了它也永远轮不到，在图鉴里就是一条点不亮的条目）。 */
    { id: "cut_debt", tier: 0, title: "卖房换来的机票",
      desc: "存折见底了，合同还是没签下来。落地那天没人来接，箱子里那双新鞋一次也没上过脚。",
      hint: "家里凑钱送你出国，没踢出来，还背上了债",
      test: function (p) { return p.youthAbroad && p.money < 0; } },
    { id: "cut_abroad", tier: 0, title: "名字被叫错了两年",
      desc: "青训营里没人记得住你。教练点名总跳过去，续约的表格从来没发到你手上，签证倒是先到期了。",
      hint: "出国试训，最后没能留下",
      test: function (p) { return p.youthAbroad; } },
    /* 门槛从 21 降到 18：16 岁之后的选材线放缓以后，能熬到十九二十的人
       几乎都长上去转正了，「撑到 21 岁还没转正」实测 4000 局一次没出现。
       18 岁还困在梯队里，本身就已经是这条结局要说的那件事。 */
    { id: "cut_pro", tier: 0, title: "梯队的最后一排",
      desc: "比你晚来的孩子一个个被叫上一队，你还在这块场地重复同样的折返跑。十八岁生日过后，没人再提合同的事。",
      hint: "在梯队待到 18 岁以上，始终没进成年队",
      test: function (p) { return p.youthCut >= 18; } },
    { id: "cut15", tier: 0,   title: "名单上没有你",
      desc: "十五岁，再挺一年就能谈职业合同。公示栏前你从头看到尾，看了三遍，确认那个位置空着。",
      hint: "15 岁以后被淘汰 —— 离成年队只差一步",
      test: function (p) { return p.youthCut >= 15; } },
    { id: "cut13", tier: 0,   title: "骨头不帮忙",
      desc: "同龄人一个夏天拔高半头，你没有。十三四岁的筛选不看你多努力，只看你还能长多少。",
      hint: "13 到 14 岁之间被淘汰",
      test: function (p) { return p.youthCut >= 13; } },
    { id: "cut12", tier: 0,   title: "十二岁，收队",
      desc: "第一轮就没留下。多年以后有人问你会不会踢，你说小时候练过一阵。",
      hint: "12 岁那年被刷下来",
      test: function (p) { return p.youthCut <= 12; } },

    /* ---- 一、被抹掉的 ---- */
    { id: "banned", tier: 1,  title: "通报上的名字",
      desc: "那场风暴查到了你头上。纪录里你的成绩被一条条删掉，只剩一纸通报。",
      hint: "被反赌扫黑查出问题，终身禁足",
      test: function (p) { return p.banned; } },

    /* ---- 一点五、全都拿到了 ----
       世界杯、金球、欧冠三样齐全。排在「被抹掉的」后面、所有其他分支前面：
       真被抓了那条压得过一切，除此之外没有任何一段生涯比这段更该被先说出来。
       三个条件本身就是全站最稀有的三件事，不用再叠能力门槛 —— 叠了只会把它
       从「极小概率」变成「永远不触发」。 */
    { id: "goat", tier: 2,    title: "历史第一人",
      desc: "世界杯、金球、欧冠，三样都齐了。往后谁再排历史最佳，第一行先写你，第二行才开始有人吵。",
      hint: "世界杯、金球、欧冠，全都拿过",
      test: function (p) {
        return p.wcRank >= 6 && p.award(AWARDS.ballon) >= 1 && p.uclTrophies >= 1;
      } },

    /* ---- 二、国家队大赛 ---- */
    { id: "wcchamp", tier: 2, title: "举起那座杯",
      desc: "中国队把大力神杯抱回了家。在这天之前，没人敢把这句话写进稿子里。",
      hint: "随中国队夺得世界杯",
      test: function (p) { return p.wcRank >= 6; } },
    { id: "wcfinal", tier: 2, title: "决赛夜跪在草上",
      desc: "世界杯决赛，你打满全场。终场哨响后你跪在草皮上，很久没站起来。那一夜全国没几个人睡着。",
      hint: "打进世界杯决赛",
      test: function (p) { return p.wcRank >= 5; } },
    { id: "wchero", tier: 3,  title: "那个夏天",
      desc: "国家队闯进了八强。多年以后聊起中国足球，人们第一个提起的还是那个夏天。",
      hint: "世界杯进入八强",
      test: function (p) { return p.wcRank >= 3; } },
    /* 在五大联赛站住六个赛季比打三场世界杯小组赛难得多（实测 0.8% 对 20%），
       所以插在「八强」和「十六强」之间：一次深远的世界杯之旅压得过它，一次小组游不行。 */
    /* 游子归家。现实里的样子是郑智从查尔顿回广州、武磊从西班牙人回海港、
       孙继海回大连 —— 出去的时候是本地球迷送走的，回来的时候还是那批人接。
       三个条件缺一不可：出过去（abroad）、在外头踢出了名堂（下面那组或关系）、
       回的是最开始那家队（homeReturn，见 sim.js 的 buildProfile）。
       回归后卡两个赛季：踢半年就挂靴的那种是「回来退役」，不是「回来效力」。
       「名堂」认三条任意一条 —— 五大联赛站住过、当过国脚、或者带着奖杯回来，
       只认一条的话留洋踢低级别联赛的那批人全被挡在外面，而他们回来一样是英雄。

       tier 3 而不是跟「留洋天花板」并排在 4：tier 量的是这段生涯有多不一般，
       实测 3000 局里这条满足 46 次、留洋天花板 608 次，差着一个数量级。
       放 4 的话它会被同层那几条宽门槛的（常青树 573、留洋天花板 608）
       在层内掷骰时稀释掉，46 次里只说得出 13 次 —— 一条要绕半个地球
       才凑得齐的生涯，不该跟「踢满六个五大联赛赛季」掷同一把骰子。 */
    { id: "homecoming", tier: 3, title: "转一圈还是这里",
      desc: "从这块草皮出发，绕了半个地球，最后又踩回同一片草地。主场首秀那天，看台举着你十八岁的号码。",
      hint: "从出道的球队留洋，在外面踢出名堂后回来再踢两个赛季以上",
      test: function (p) {
        return p.homeReturn >= 2 && p.abroad >= 3
          && (p.top5Seasons >= 2 || p.caps >= 15 || p.trophies >= 2);
      } },
    { id: "euro", tier: 4,    title: "五大联赛的老面孔",
      desc: "在五大联赛站住了脚。国内的解说提到你，语气像在介绍一件馆藏。",
      hint: "在五大联赛踢满六个赛季，能力曾达到 74",
      test: function (p) { return p.top5Seasons >= 6 && p.maxOvr >= 74; } },
    { id: "wc16", tier: 4,    title: "第一次走出去",
      desc: "小组出线。十六强加时被绝杀，但你们已经站到了此前没人到过的地方。",
      hint: "世界杯小组出线",
      test: function (p) { return p.wcRank >= 2; } },
    { id: "wcgroup", tier: 4, title: "踢过那三场",
      desc: "你登上过世界杯正赛的草皮。小组赛三场打完就回国，可那三场，几代人一直在等。",
      hint: "参加过世界杯正赛",
      test: function (p) { return p.wcRank >= 1; } },
    { id: "asiacup", tier: 3, title: "亚洲杯冠军",
      desc: "亚洲杯夺冠。落地那天首都机场人挤得走不动，接机的人里有一半在哭。",
      hint: "亚洲杯夺冠",
      test: function (p) { return p.asiaRank >= 6; } },
    /* 队史射手王。这条是国家队产出（natStats）做出来之后才有可能存在的 ——
       在那之前引擎里根本没有「国家队进了几个球」这个数。

       门槛 22 球：现实里郝海东 41 球是队史第一，李金羽、杨旭那一档 20 出头。
       第一版写的 30 —— 实测 2000 局只满足 1 次，还被「决赛英雄」抢走，
       等于这条结局不存在（用户的规矩是「每条结局都得有可能被看到」）。
       按分布回推：国家队进球 p90 是 11、p99 是 25，22 球落在 p97 上下，
       稀有但够得着，而且只有前锋和进攻中场走得到。

       tier 3 而不是 2：它压不过大力神杯和世界杯决赛（那是一代人的事），
       但压得过「亚洲杯决赛输了」和留洋天花板 —— 在国家队进三十个球，
       比在五大联赛站住脚更难，也更该被先说出来。 */
    { id: "natscorer", tier: 3, title: "国家队射手榜第一",
      desc: "国家队射手榜最上面那行是你。球分散在十几个年头里，对手强弱都有，" +
        "但没有一个不是在国歌声之后打进的。",
      pos: { gk: { title: "国家队零封纪录",
        desc: "国家队不失球的场次纪录写着你的名字。那些比赛横跨十几年，" +
          "其中有几场一球未失，全国球迷都记得。" } },
      // 门将走零封（实测国家队零封 p90 是 19、最高 31，22 场跟 22 球同一个稀有度）——
      // 不分岔的话 natGoals 对门将永远是 0，上面那个 gk 皮肤一辈子露不了面
      hint: "国家队打进 22 球以上（门将：22 场零封）",
      test: function (p) {
        return p.posGroup === "gk" ? p.natCs >= 22 : p.natGoals >= 22;
      } },
    { id: "asiafinal", tier: 4, title: "半夜还会想起那个球",
      desc: "亚洲杯决赛输了。很多年以后，你仍会在深夜里复盘那一脚该怎么处理。",
      hint: "打进亚洲杯决赛",
      test: function (p) { return p.asiaRank >= 5; } },

    /* ---- 二点五、身上的污点 ----
       放在国家队后面：真被抓了是第一条（banned），没被抓的这两条压不过一届世界杯。
       还要求「清白确实塌了」，否则一次赌球就盖掉整段生涯，太重。 */
    { id: "fixer", tier: 4,   title: "名单上没有你",
      desc: "那几场球你心里清楚。通报出来那天你从头看到尾，没有你的名字，可你也高兴不起来。",
      hint: "沾过赌球或假球，清白值低于 45",
      test: function (p) { return (p.flags.fixed || p.flags.gambled) && p.clean < 45; } },
    { id: "agefraud", tier: 4, title: "户口本上的年龄",
      desc: "那个改过的年份跟了你一辈子。真正退役那年，按实际年龄算你还能再踢两个赛季。",
      hint: "年龄改过",
      test: function (p) { return p.flags.ageFraud; } },

    /* ---- 三、个人荣誉与豪门履历 ---- */
    /* 「中国梅西」对一个门将不成立 —— 拿来当尺子的那个人得跟你踢同一个位置。
       所以这条按位置换名字，说的还是同一件事：以后小孩都会被拿来跟你比。
       文案本身跟位置无关，只换标题。 */
    { id: "legend", tier: 2,  title: "下一个被比较的人",
      desc: "往后每个踢球的孩子都会被拉来跟你比，然后被一句「你不是他」打回去。",
      pos: { gk: { title: "球门前的标尺" }, def: { title: "后防的教科书" } },
      hint: "能力曾达到 88、三座大赛级奖杯、五大联赛五个赛季",
      test: function (p) { return p.maxOvr >= 88 && p.bigTrophies >= 3 && p.top5Seasons >= 5; } },
    /* 「中国C罗」：前面牛逼过，而且踢到了很晚。用户点名要的一条。

       排在「中国梅西」后面，不在前面。第一版摆前面、门槛写成
       (maxOvr 88 / 900 场 / 39 岁)，实测 2.55% —— 比金球还常见，
       而且把梅西那条从 0.5% 压到了 0.05%：能到 88 分的人几乎都踢得久，
       于是「晚退役」根本没起到筛选作用。现在三个数一起往上提
       （90 分 / 1000 场 / 40 岁），要的是「巅峰够高、还扛到了四十岁」，
       这两件事同时做到才算 C 罗。它也压得住「常青树」(tier 4)：
       同样是退得晚，这条说的是退得晚的那个人还是个巨星。

       位置皮肤照 legend 的规矩 —— 尺子得跟你踢同一个位置，而且换的这
       几个人都得同时满足「前面很牛逼」和「退得很晚」：范德萨 40 岁在
       曼联踢欧冠决赛、佩佩 41 岁还在国家队、莫德里奇快 40 还是皇马中场。 */
    { id: "cr7", tier: 2,     title: "三十五岁还在加练",
      desc: "别人三十五岁开始办告别赛，你三十五岁开始加练。最后那几年没人再谈天赋，只谈自律。",
      pos: {
        gk:  { title: "门线常青" },
        def: { title: "后防老将" },
        mid: { title: "中场的老派手艺" }
      },
      hint: "能力曾达到 90、生涯出场 1000 以上、40 岁之后才退役",
      test: function (p) { return p.maxOvr >= 90 && p.apps >= 1000 && p.age >= 40; } },
    { id: "ballon", tier: 2,  title: "金球在手里",
      desc: "颁奖礼上你用中文说了谢谢。台下有人没听懂，但全场都站了起来。",
      hint: "拿过金球奖",
      test: function (p) { return p.award(AWARDS.ballon) >= 1; } },
    /* 「整个亚洲的中场都在研究你怎么转身」原来是写死的一句，
       于是拿了两次亚洲足球先生的门将也被夸转身好看。四个位置各给一句。 */
    { id: "asiaking", tier: 3, title: "亚洲的门面",
      desc: "亚洲足球先生不止拿过一次。整个亚洲的中场都在琢磨你怎么转身。",
      pos: {
        gk:  { desc: "亚洲足球先生不止拿过一次。整个亚洲的前锋，赛前都要翻你的扑点录像。" },
        def: { desc: "亚洲足球先生不止拿过一次。整个亚洲的中锋都记得，被你贴身盯满九十分钟是什么感觉。" },
        att: { desc: "亚洲足球先生不止拿过一次。整个亚洲的后卫都在研究你第一步怎么起速。" }
      },
      hint: "两次亚洲足球先生",
      test: function (p) { return p.award(AWARDS.afcpoy) >= 2; } },
    { id: "asiabest", tier: 3, title: "亚洲足球先生",
      desc: "亚洲足球先生拿过一次。那年你觉得还能更好，后来才明白那已经是顶点。",
      hint: "拿过一次亚洲足球先生",
      test: function (p) { return p.award(AWARDS.afcpoy) >= 1; } },
    { id: "bigears", tier: 3, title: "欧冠合影里有你",
      desc: "欧冠决赛那张全队合影里能找到你。照片挂在老家墙上，挂的时间比任何一份合同都长。",
      /* 卡 uclTrophies 不卡 bigTrophies：后者把亚冠、世俱杯也算进去，
         而「大耳朵杯」这四个字指的就是欧冠那一座。实测满足率 3.93% → 3.20%，
         收得动但不会让这条结局消失。 */
      hint: "拿过欧冠，且在五大联赛待过两个赛季",
      test: function (p) { return p.uclTrophies >= 1 && p.top5Seasons >= 2; } },
    { id: "boots", tier: 4,   title: "射手榜第一",
      desc: "整个赛季你排在射手榜最前面。有人说你运气好，可那一年的每个进球你都记得。",
      hint: "拿过金靴（欧洲或中超）",
      test: function (p) { return p.award(AWARDS.boot) + p.award(AWARDS.cslboot) >= 1; } },
    { id: "uncrowned", tier: 3, title: "柜子是空的",
      desc: "能力从来不是问题，问题是你柜子里一座奖杯都没有。有些人一辈子没遇上一支好队。",
      hint: "能力到过 82，却一座奖杯都没有",
      test: function (p) { return p.maxOvr >= 82 && p.trophies === 0; } },

    /* ---- 四、位置专属 ---- */
    { id: "wall", tier: 3,    title: "国家队的最后一道门",
      desc: "十年国家队主力门将。中国队输掉的每一场，你都是最后一个走出球场的人。",
      // 70 → 30：国家队改成掷骰子入选之后 caps 整体降了一档，门将本来又只占
      // 九分之一的样本，卡 70 场的话 2000 局里只剩十几段够得着、四段命中。
      // 30 场接回原来那个稀有度。
      hint: "门将，国家队出场 30 次以上",
      test: function (p) { return p.posGroup === "gk" && p.caps >= 30; } },
    /* 下面这几条卡的都是生涯累计数，全部跟着 ROLES 的出场数抬过一轮 ——
       门槛不动的话，出场翻了一倍七，「三百多个进球」就从万里挑一变成人手一个。
       抬的目标是保住原来的稀有度（实测达成率），desc 里的数字也跟着改，
       否则又是「门将进了十一个」那种文案对不上数值的事。 */
    { id: "shutout", tier: 3, title: "零封三百场",
      desc: "三百多场零封。进球集锦里找不到你，丢球集锦里也找不到。",
      hint: "门将，生涯 301 场零封",
      test: function (p) { return p.posGroup === "gk" && p.cs >= 301; } },
    { id: "sniper", tier: 3,  title: "五百多个进球",
      desc: "五百多个球。大部分你自己都记不清了，但总有人替你记得一清二楚。",
      /* 560 → 500：非门将生涯进球实测 p99 才 520，2000 局里只有一段够得着，
         等于把一条位置专属结局写成了数学上的偶然。500 之后满足率 1.49%，
         仍然是「一辈子只做成了这一件事」的量级，desc 的「五百多个」照旧成立。 */
      hint: "非门将，生涯 524 球",
      test: function (p) { return p.posGroup !== "gk" && p.goals >= 524; } },
    { id: "poacher", tier: 3, title: "门前那半步",
      desc: "四百多个球，远射没几个。球会落在哪儿，你比谁都清楚。",
      hint: "前锋，生涯 467 球",
      test: function (p) { return p.posGroup === "att" && p.goals >= 467; } },
    { id: "maestro", tier: 3, title: "传球的那个人",
      desc: "助攻榜上你的名字挂了很多年。进球的人被举起来，你在后面鼓掌。",
      hint: "中场，生涯 289 次助攻",
      test: function (p) { return p.posGroup === "mid" && p.assists >= 289; } },
    { id: "stopper", tier: 4, title: "八百场后卫",
      desc: "八百多场后卫。没有集锦，没有热搜，只有对面的前锋记得你贴得有多紧。",
      hint: "后卫，生涯 838 场",
      test: function (p) { return p.posGroup === "def" && p.apps >= 838; } },

    /* ---- 五、走过的路 ---- */
    /* 立雕像：一家俱乐部的队史级人物。跟「一人一城」不是一回事 ——
       后者只问穿过几件球衣，这条问的是在那一家踢成了什么样。

       三个数不往 S 上加字段，退役时在 buildProfile 里现场聚合（见 sim.js）。

       门槛是跑出来的，不是照抄建议稿的。建议稿给的 7 赛季 / 220 场
       在这套数值下几乎不筛人（单条满足率都是 78%），最后卡人的全是奖杯和名气，
       于是这条结局会变成「拿过三座奖杯的名人」，跟「效力最久」半点关系没有。
       按实测中位数抬到 10 赛季 / 400 场之后，五条一起的满足率 1.35%，
       跟「大耳朵杯」「进球机器」同一档，且够格的人里有一半只穿过一两件球衣。

       tier 3 是必须的：tier 4 的话会被「世界杯初体验」「金靴」这些排在前面的
       先截走一大半，实测只剩零点三个点。放在 tier 3 之后，它压得过金靴和
       国足大腿，仍然让位给金球、亚洲杯冠军和世界杯八强 —— 队史第一人
       是俱乐部的事，那几条是全国的事。 */
    { id: "statue", tier: 3, title: "球场外那尊铜像",
      desc: "球场外那尊铜像是你。揭幕那天人很多，你站在自己旁边，觉得那个姿势有点傻。",
      hint: "33 岁以后退役，在同一家踢满 10 季 400 场、拿 3 座奖杯",
      test: function (p) {
        return p.age >= 33 && p.homeSeasons >= 10 && p.homeApps >= 400
          && p.homeTrophies >= 3 && p.fame >= 55;
      } },
    { id: "onetrip", tier: 6, title: "出去过两年",
      desc: "在外面踢了两年，没站住，回来了。后来总有人问起，你每次都说「值」。",
      hint: "出去踢过一到四个赛季，没在五大联赛站住",
      test: function (p) { return p.abroad >= 1 && p.abroad <= 4 && p.top5Seasons <= 2; } },
    { id: "bigfish", tier: 4, title: "奖杯柜很满",
      desc: "柜子塞得满满当当。只是那些联赛的名字，欧洲那边没人念得出来。",
      /* 六座 → 九座。夺冠概率归一之后（见 TROPHIES 那段注释），荷甲、葡超、
         沙特联、日职这些「就那么几支强队」的联赛终于每年都有冠军了，
         在那儿踢的人奖杯柜是真的会塞满 —— 六座这条线是按「小联赛几乎不产生
         冠军」那会儿定的，实测这条结局从 0.4% 涨到 4.8%，还把「一人一城」
         从 7.8% 压到 6.3%（它 tier 4，压得过 tier 6）。九座接回 1.5%。 */
      hint: "九座奖杯，但五大联赛不超过两个赛季",
      test: function (p) { return p.trophies >= 9 && p.top5Seasons <= 2; } },
    { id: "gone", tier: 6,    title: "二十岁那年",
      desc: "二十岁那年所有人都说你是未来。后来，「未来」这两个字再没人对你用过。",
      hint: "能力到过 78，退役时比巅峰掉了 14 分以上",
      test: function (p) { return p.maxOvr >= 78 && p.ovr <= p.maxOvr - 14 && p.trophies <= 3; } },
    { id: "cutshort", tier: 5, title: "状态最好时退了",
      desc: "状态最好的时候退了。所有人都说可惜，只有你自己知道身上哪儿在疼。",
      hint: "能力到过 78，29 岁前退役",
      test: function (p) { return p.maxOvr >= 78 && p.age <= 29; } },
    /* 这条名字改过两轮。老工资线（封顶年薪 259 万、累计 4159 万）撑不起
       「亿元」两个字，一度改叫「顶薪先生」；后来把整条工资线抬到了现实量级
       （见 sim.js 的工资公式），生涯累计收入 p90 就是 1.13 亿，这个称号
       才第一次名副其实。

       卡的是**生涯累计收入**不是退役余额：后者混着签字费、罚款和投资亏损，
       还会被「支出按身家放大」那条修正吃掉一大块，倒推不出合同金额。
       再叠一条「没在五大联赛待过」—— 在欧洲挣到一个亿是另一个故事，
       这条说的是国内那种「数据一般、合同惊人」的标王。 */
    { id: "money", tier: 4,   title: "合同比数据有名",
      desc: "顶薪那几年，你的合同金额比任何一项数据都出名。加起来过亿，人们记住的也只有这个数。",
      hint: "生涯收入过亿，且几乎没在五大联赛踢过",
      test: function (p) { return p.careerEarnings >= 10000 && p.top5Seasons <= 1; } },
    { id: "iron", tier: 4,    title: "输球时全是你",
      desc: "赢球时没人提你的名字，输球时满屏都是。下一次征召，你还是去了。",
      // 55 → 30：国家队改成掷骰子入选之后，够得着 55 场的只剩最顶尖那一小撮，
      // 而那批人几乎人人有金球或亚洲足球先生，这条结局 2000 局一次都没露过面。
      // 30 场（十年里断断续续进过几次名单）才是「国足大腿」该说的那个人。
      hint: "国家队出场 30 次以上",
      test: function (p) { return p.caps >= 30; } },
    /* 下面这两条原来一条在 tier 5、一条在 tier 6，实测都被更平淡的分支截走了，
       所以一起提到 tier 4，并且钱排在板凳前面 —— 「退役时是负数」比
       「一直没打上主力」更该先说出口。
       broke：靠「退役时账是负的」触发，全站最难够着的两条之一。
       bench：满足 18 次、命中 0 次，被「清流」（tier 5）和「一人一城」
       「短暂留洋」全数截走 —— 而这三条说的都是别人也有的经历，
       「十几年职业合同、一个赛季踢不满十六场」是只有他自己走过的那条路。 */
    /* 取消退役年龄之后才有可能出现的一条：四十岁往上还在正经踢球。
       现实里够得着的没几个 —— 布冯 45 岁在意乙挂靴、三浦知良五十多还在日丙、
       郑智 41 岁退。所以门槛卡在「41 岁之后才收工」，且得真在踢
       （最后那几年场均出场不能是零），不然长期养伤挂着合同也能混到。
       门将那份说法单列：这个位置踢到四十本来就不算稀奇，稀奇的是还在扑。

       maxOvr < 85 那一条是实测加的：不加的话这条 41 次满足、0 次命中，
       全被金球 / 中国梅西 / 中国C罗抢走 —— 能踢到四十一岁的人几乎都是巨星。
       而这条说的恰恰是另一种人：没什么天赋，就是没停下来。
       巨星那一版的长青已经由「中国C罗」（tier 2）说了。 */
    { id: "evergreen", tier: 4, title: "更衣室里最老的那个",
      desc: "同届的人早当了教练、开了饭馆。你还在更衣室，年纪最大，位置还是自己的。",
      pos: { gk: { title: "四十岁还在门前",
        desc: "手套换了几十副，队友换了几茬。四十岁往上还能站在门前的，全国数不出几个。" } },
      hint: "41 岁之后才挂靴、最后还在上场，而且从来不是天才那一挂",
      test: function (p) { return p.age >= 41 && p.appsPerSeason >= 8 && p.maxOvr < 85; } },
    { id: "broke", tier: 4,   title: "球踢完了，钱没了",
      desc: "球是踢完了，钱一分没剩。有人劝你别再碰那些项目，你说你知道。",
      hint: "退役时账上是负数",
      test: function (p) { return p.money < 0; } },
    { id: "bench", tier: 4,   title: "热身当比赛踢",
      desc: "十几年职业合同，没有一个赛季踢满十六场。每次热身你都当成正式比赛在跑。",
      hint: "踢满 10 个赛季，场均出场不到 16 场",
      test: function (p) { return p.seasons >= 10 && p.appsPerSeason < 16; } },
    /* 光卡钱数没用：实测身家 >= 3000 万的那 5% 全被上面的国家队和荣誉分支截走了
       （24 局里 9 局是「世界杯初体验」），因为在这个模拟里能挣到钱的基本都踢得不错。
       所以这条卡的是「钱是真的，柜子是空的」，而且要排在「国足大腿」后面 ——
       那些年进出国家队的日子比银行卡上的数字更该被先说出来。 */
    { id: "rich", tier: 5,    title: "账上的数字",
      desc: "退役时账上的钱比大多数同龄人一辈子挣的还多，履历上却没有别的。有人问值不值，你没回答。",
      // 2000 → 5000：工资线抬到现实量级之后，退役余额的中位数就是 3435 万，
      // 卡在 2000 等于人人达标。试过 8000，满足数只剩 68、命中 0.4% ——
      // 够得着八千万的那批人基本都有别的说法，轮不到这条。5000 万接回原位。
      hint: "退役时身家 5000 万以上，奖杯不超过两座",
      test: function (p) { return p.money >= 5000 && p.trophies <= 2; } },
    { id: "ironman", tier: 6, title: "首发名单上一直在",
      desc: "八百多场比赛，队医档案里几乎没有你。教练换了六个，首发名单上一直有你的名字。",
      hint: "生涯 780 场、17 个赛季",
      test: function (p) { return p.apps >= 780 && p.seasons >= 17; } },
    { id: "journey", tier: 6, title: "六座城市",
      desc: "六家俱乐部，六座城市。每次搬家你都以为是最后一次。",
      hint: "效力过五家以上俱乐部",
      test: function (p) { return p.clubs >= 5; } },
    /* 感情线做出来之后才有可能存在的一条。放 tier 6 是有意的：
       这一层说的本来就是「没什么荣誉，但这段日子是这么过的」——
       家庭恰好是这一类里最具体的一种，也是唯一一条不看球踢得怎么样的。
       卡「从头到尾是同一个人」（splits === 0），不然离过两次婚
       也能拿到「家里那盏灯」，那就成反话了。

       实测 2500 局满足 259 次、命中 3 次（0.12%）—— 遮蔽它的不是同层的
       「一人一城」（排到它前面也只多一个），是上面那五层：在这个模拟里
       能安稳成家的人，多半球也踢得不差，于是先被荣誉那几条接走了。
       0.12% 跟 tier 3 的「队史射手王」是一个量级，够得着，就留在这儿。 */
    { id: "familyman", tier: 6, title: "家长会一次没缺",
      desc: "球踢得算不上多好，日子过得不错。孩子的家长会你一次没落下，" +
        "这在队里找不出第二个。",
      hint: "结了婚、有孩子，而且从头到尾是同一个人",
      test: function (p) { return p.married && p.kids >= 1 && p.splits === 0; } },

    { id: "onetown", tier: 6, title: "只穿过一件球衣",
      desc: "从青训到退役只穿过一件球衣。看台上有球迷从小学看你，一直看到自己当爹。",
      /* 国家队一收紧，原来被「国足脊梁」（caps>=55）接走的那批人全落到这条上，
         占比从 11% 涨到 15%，成了全站最大的一条。试过把赛季门槛抬到 15：
         满足数从 786 掉到 621，命中数一个没动 —— 被砍掉的那批本来就在被
         前面的分支遮蔽。说明这 15% 不是门槛松，是结构性的：
         没有荣誉、没进过国家队、也没有拿得出手的累计数，又在一两家队里
         踢满了十几年 —— 那本来就是最常见的一段中国球员生涯。
         所以门槛留在 12，不做假动作。 */
      hint: "最多两家俱乐部，踢满 12 个赛季",
      test: function (p) { return p.clubs <= 2 && p.seasons >= 12; } },
    { id: "grind", tier: 6,   title: "低级别联赛的一辈子",
      desc: "在低级别联赛踢了一辈子，工资条上的数字有一半从没到过账。",
      hint: "在低级别联赛踢满 8 个赛季",
      test: function (p) { return p.lowSeasons >= 8; } },
    /* ---- 六、退役以后 ----
       这三条靠事件里明确选过的 flag 触发，是玩家自己按下去的按钮，
       所以要排在「国脚」（caps>=12，接住 8% 的人）**上面** ——
       放下面等于永远不触发：有教练证的人多半也够得着十二场国家队。 */
    { id: "coach", tier: 5,   title: "从球衣到西装",
      desc: "球衣换成西装，站的位置只往前挪了五米。你说这五米比看上去远得多。",
      hint: "事件里考下了教练证",
      test: function (p) { return p.flags.coachCert; } },
    /* 助教和球探排在「少帅」后面：三条都是留在足球圈里，但拿了教练证的那条
       是奔着主教练去的，更该先说。两条都卡在 coachCert 之后自然生效 ——
       同时有教练证和助教邀请的人，说他是少帅没错。 */
    { id: "assistant", tier: 5, title: "边线外的那个人",
      desc: "你没走。训练还是那几堂课，只是现在拿着本子站在边线外，喊的是别人的名字。",
      hint: "答应退役后留队当助教",
      test: function (p) { return p.flags.assistant; } },
    { id: "scout", tier: 5,   title: "一年三万公里",
      desc: "一年跑三万公里，看的都是没人看的比赛。你签下的那个孩子后来进了国家队，名单里没有你。",
      hint: "接下了球探那份差事",
      test: function (p) { return p.flags.scout; } },
    /* 上面三条是进了别人的体系（主教练 / 助教 / 球探），这一条是自己开张。
       凭据只认「投钱做青训、第一批招满了」那一支 —— 原来「回母队上一堂课」
       也写这个 flag，一次客串换一条结局太便宜，2026-08-14 把那处去掉了。 */
    { id: "youthcoach", tier: 5, title: "场地续到了第三年",
      desc: "第一批学员招满的时候你还在踢。等你真的退役，场地已经续到第三年 —— 孩子们不知道你踢过哪儿，只知道下雨也得跑完最后一组。",
      hint: "退役前投钱办起了青训",
      test: function (p) { return p.flags.academy; } },
    { id: "student", tier: 5, title: "那张文凭",
      desc: "当年请假去考的那张文凭，后来派上了用场。同届队友里，只有你不用从头学起。",
      hint: "事件里把书念完了",
      test: function (p) { return p.flags.degree; } },
    { id: "system", tier: 5,  title: "靠窗的工位",
      desc: "退役手续办得很顺，因为早几年就有人替你打点好了。工位靠窗，抬头能看见球场。",
      hint: "事件里拿到了编制",
      test: function (p) { return p.flags.bianzhi; } },

    { id: "clean", tier: 5,   title: "一样没接",
      desc: "十几年里递到手上的东西，你一样没接。没人给你发过奖，队里人都知道你是谁。",
      hint: "清白 70 以上，踢满 14 个赛季",
      test: function (p) { return p.clean >= 70 && p.seasons >= 14; } },
    { id: "capped", tier: 7,  title: "穿过那件球衣",
      desc: "披过国家队的球衣。没赢下什么，也没输掉自己。名单上有过你，这件事改不掉。",
      // 12 → 5：国家队一收紧，12 场从「98.9% 的人都够得着」变成了一道真门槛，
      // 而这条是兜底档，要的是「名单上有过你」而不是「你是主力」。
      hint: "国家队出场 5 次以上",
      test: function (p) { return p.caps >= 5; } },
    { id: "noone", tier: 5,   title: "自己收拾柜子",
      desc: "没有告别赛，没有公告。你自己把柜子收拾干净，球鞋留给了队里的小孩。",
      hint: "悄无声息地退役",
      test: function (p) { return p.reason === "无人问津"; } },
    { id: "quit", tier: 5,    title: "三十岁前退了",
      desc: "三十岁不到就退了。后来在朋友圈卖球鞋，个人简介写着「前职业球员」。",
      hint: "30 岁之前主动退役",
      test: function (p) { return p.age <= 30; } },

    /* ---- 七、兜底 ---- */
    { id: "plain", tier: 7,   title: "踢完了",
      desc: "没有纪录可写，也没有旧账可查。一整段职业生涯踢到头，这件事本身就不容易。",
      hint: "以上都没有轮到你",
      test: function () { return true; } }
  ];

  /* 结局的位置皮肤。

     有几条结局的说法只对某些位置成立（「中国梅西」之于门将、
     「都在研究你怎么转身」之于门将），但它们描述的是同一件事，
     不该为此拆成四条独立结局 —— 拆了以后 tier 排序、图鉴条目、
     达成率统计都要跟着分裂成四份。

     所以在结局上挂一个可选的 pos 表：键是 posGroup（gk/def/mid/att），
     值里写要覆盖的 title / desc，没写的那一项照用外面那份。
     渲染结局的地方一律走这个函数，别直接读 e.title / e.desc。 */
  function endingView(e, posGroup) {
    var o = e && e.pos && e.pos[posGroup];
    return {
      id: e.id, tier: e.tier,
      title: (o && o.title) || e.title,
      desc: (o && o.desc) || e.desc
    };
  }

  window.DATA = {
    endingView: endingView,
    POSITIONS: POSITIONS,
    LEAGUES: LEAGUES,
    TEAMS: TEAMS,
    TROPHIES: TROPHIES,
    NATIONAL: NATIONAL,
    AWARDS: AWARDS,
    ROLES: ROLES,
    ROLE_ORDER: ROLE_ORDER,
    YOUTH_ABROAD_FEE: YOUTH_ABROAD_FEE,
    INJURIES: INJURIES,
    GROWTH: GROWTH,
    VALUE_TABLE: VALUE_TABLE,
    ENDINGS: ENDINGS
  };
})();
