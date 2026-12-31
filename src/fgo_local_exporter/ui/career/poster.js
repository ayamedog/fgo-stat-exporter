"use strict";

// 5 套完全独立骨架与排版架构的《御主纪念册》长图引擎（绝非换色套模板）：
// 1. chaldea   《迦勒底星海画报》：斜切电影封面 · 左立绘右 3×3 职阶阵 · 主次卡池画报 · 阶梯素材台
// 2. newspaper 《迦勒底人理特刊》：复古号外报头 · 三栏头版新闻 · 竖排职阶速报 · 社评与财经双栏豆腐块
// 3. dossier   《人理机密档案卷》：拍立得证件照 · 全图左 62% 主卷宗 + 右 38% 侧边批注栏双轨贯穿
// 4. gallery   《星穹策展画册》  ：纯白美术馆居中大竖幅画展 · 全宽横幅长卷卡池 · 大留白艺术陈列
// 5. finale    《终章冠位纪念碑》：居中对称剧场海报 · 鎏金中轴线 · 历年与今年卡池左右双列同屏对决
window.CareerPoster=(()=>{
  const width=1080;
  // 所有普通文字与数字统一使用 FGO 原版字体 + 思源宋体（100% 等高齐平基线，彻底弃用不等高跳动的 Georgia）
  const face='"FgoGame","Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif';
  const bodySerif='"FgoGame","Noto Serif SC","Source Han Serif SC","Songti SC",sans-serif';
  const serif='"FgoGame","Noto Serif SC","Source Han Serif SC","Songti SC",sans-serif';
  const displayNum='"FgoGame","Noto Serif SC","Noto Sans SC",sans-serif';
  const brush='"FgoBrush","STXingkai","Xingkai SC","STKaiti","KaiTi",serif';
  const classes=[
    ["saber",1,"剑"],["archer",2,"弓"],["lancer",3,"枪"],
    ["rider",4,"骑"],["caster",5,"术"],["assassin",6,"杀"],
    ["berserker",7,"狂"],["extra1",1004,"EXⅠ"],["extra2",1005,"EXⅡ"],
  ];
  const classLabels={
    saber:"剑阶收藏家",archer:"弓阶领航员",lancer:"枪阶先锋",rider:"骑阶远征者",
    caster:"术阶大魔术师",assassin:"杀阶隐秘行者",berserker:"狂阶猛士",
    extra1:"特殊职阶观测者",extra2:"异星职阶同行者",
  };
  const supportClassIds={
    all:1001,saber:1,archer:2,lancer:3,rider:4,caster:5,assassin:6,berserker:7,extra:1002
  };
  const supportNames={
    all:"ALL",saber:"SABER",archer:"ARCHER",lancer:"LANCER",
    rider:"RIDER",caster:"CASTER",assassin:"ASSASSIN",berserker:"BERSERKER",extra:"EXTRA"
  };

  // 严格按 > 阈值映射的 7 档幸运评级与原创 FGO 文案（避开用户明确禁用的例词）
  const luckMeta={
    EX:["冠位天选大欧皇","彩圈像不要钱一样降临，全迦勒底的欧气都让你吸干了！"],
    "A++":["金光护体大欧皇","每次下池几乎都能笑着走出来，呼符都自带彩圈音效。"],
    A:["顺风金光欧皇","五星出率稳稳跑赢期待值，召唤阵常年对你敞开金光。"],
    B:["微微发黑的御主","出率在期望线附近徘徊，距离稳稳吃金还差临门一脚。"],
    C:["资深黑脸非酋","金光常年迷路，绿方块倒是攒得飞快，非酋血统正式觉醒。"],
    D:["重度沉船大非酋","九百石见底是常态，连召唤阵都黑得发亮，全迦勒底都替你心疼圣晶石。"],
    E:["冠位暗黑大非酋","黑到连圣杯都沉默，出率低到近乎都市传说，能坚持至今全靠真爱发电！"],
  };

  const STYLES=[
    {id:"chaldea",short:"星海画卷",name:"星海典藏画卷",desc:"毛笔烫金 · 全幅原画融景 · 实景卡背与三宝箱"},
    {id:"newspaper",short:"人理特刊",name:"复古新闻特刊",desc:"复古旧报头 · 三栏头版 · 虚线剪报与前线急电"},
    {id:"dossier",short:"机密档案",name:"实体绝密档案袋",desc:"拉绳牛皮纸袋 · 拍立得回形针 · 蓝图回执单"},
    {id:"gallery",short:"魔导手卷",name:"羊皮纸魔导手卷",desc:"做旧羊皮古卷 · 哥特拱门 · 立体红火漆封缄"},
    {id:"finale",short:"星海剧场",name:"35mm 剧场胶片",desc:"胶片齿孔分镜 · 演职员表海报 · 横向胶片卡池带"},
  ];

  const num=v=>typeof v==="number"&&Number.isFinite(v);
  const id=v=>Number.isInteger(v)&&v>0;
  const rows=v=>Array.isArray(v)?v:[];
  const str=v=>typeof v==="string"?v.trim():"";
  const fmt=v=>num(v)?v.toLocaleString("zh-CN"):"—";
  const percent=v=>num(v)?v.toFixed(3)+"%":"—";
  const day=v=>str(v).replaceAll("-",".");
  const pad=n=>String(n).padStart(2,"0");

  // 严格按官方大于阈值推导参考幸运档位（供老号含历史未收录池时做透明参考评定，不篡改后端字段）
  function gradeFromRate(rate){
    if(!num(rate))return null;
    if(rate>1.45)return "EX";
    if(rate>1.25)return "A++";
    if(rate>1.07)return "A";
    if(rate>0.9)return "B";
    if(rate>0.8)return "C";
    if(rate>0.65)return "D";
    return "E";
  }

  function resolveLuck(s){
    if(str(s?.grade))return {grade:str(s.grade),estimated:false};
    if(num(s?.effective_pulls)&&s.effective_pulls>=1000&&num(s?.rate_after)){
      return {grade:gradeFromRate(s.rate_after),estimated:true};
    }
    return {grade:null,estimated:false};
  }

  // 全章节专属趣味称号计算器：每个模块都按玩家真实数据生成独一无二的 FGO 文化称号印章
  function sectionHonors(data,{pullsAllowed,resolvedGrade,beatPct}){
    const a=data?.account||{},s=data?.summon||{},r=data?.roster||{},cost=r.costs||{};
    const collection=data?.collection,album=data?.bond,quests=data?.quests,raid=data?.finale_raid;
    const jp=data?.region==="JP";
    const out={};

    // 1. 岁月陪伴区称号
    if(num(a.tenure_days)&&a.tenure_days>=3200)out.tenure="人理开服见证者";
    else if(num(a.total_login_days)&&a.total_login_days>=3000)out.tenure="三千日守望者";
    else if(num(a.total_login_days)&&a.total_login_days>=2000)out.tenure="两千日契约老兵";
    else if(num(a.consecutive_login_days)&&a.consecutive_login_days>=365)out.tenure="全年不断签铁人";
    else if(num(a.total_login_days)&&a.total_login_days>=1000)out.tenure="千日之约守灯人";
    else if(num(a.tenure_days)&&a.tenure_days>=365)out.tenure="迦勒底常驻御主";
    else out.tenure="星海初启旅人";

    // 2. 灵基图鉴区称号
    const ratio=collection?.released_types>0&&num(collection?.owned_types)?collection.owned_types/collection.released_types:0;
    if(data?.collection_complete&&collection?.owned_types===collection?.released_types&&collection?.released_types>0)out.archive="全图鉴万象星主";
    else if(ratio>=0.90)out.archive="迦勒底全席博物家";
    else if(num(r.np5_level120)&&r.np5_level120>=5)out.archive="满配百二殿堂主";
    else if(num(r.np5_level120)&&r.np5_level120>=1)out.archive="极致偏爱铸造师";
    else if(num(r.ssr_np5)&&r.ssr_np5>=10)out.archive="五星满宝大收藏家";
    else if(num(r.grand)&&r.grand>=5)out.archive="冠位圆桌统领";
    else if(num(collection?.owned_ssr_types)&&collection.owned_ssr_types>=100)out.archive="百星齐聚召集官";
    else out.archive="群星缔约旅人";

    // 3. 圣晶石召唤与幸运区称号（避开禁用词）
    if(resolvedGrade&&luckMeta[resolvedGrade])out.luck=luckMeta[resolvedGrade][0];
    else if(s.grade_reason==="few_pulls")out.luck="静待千抽启封";
    else out.luck="星辉召唤旅人";

    if(pullsAllowed){
      if(num(s.pulls)&&s.pulls>=30000)out.summon="圣晶石星海主宰";
      else if(num(s.pulls)&&s.pulls>=15000)out.summon="万抽传说召唤师";
      else if(num(s.pulls)&&s.pulls>=5000)out.summon="召唤阵星辉常客";
      else if(num(s.friend_pulls)&&s.friend_pulls>=100000)out.summon="友情池考古巨匠";
      else if(num(s.bags)&&s.bags>=15)out.summon="福袋全勤许愿官";
      else out.summon="圣晶石契约使";
    }else{
      out.summon=num(s.bags)&&s.bags>=10?"福袋全勤许愿官":out.luck;
    }

    // 4. 达·芬奇工房与仓库素材区称号（绝不使用禁用词）
    const bronze0=rows(cost.bronze)[0],silver0=rows(cost.silver)[0],gold0=rows(cost.gold)[0];
    if(num(cost.qp)&&cost.qp>=2e10)out.workshop="达·芬奇工房终身股东";
    else if(num(cost.qp)&&cost.qp>=1e10)out.workshop="百亿 QP 炼成财阀";
    else if(num(cost.qp)&&cost.qp>=5e9)out.workshop="工房头号尊享 VIP";
    else if(num(cost.qp)&&cost.qp>=1e9)out.workshop="达·芬奇亲的常客";
    else if(num(r.grailed)&&r.grailed>=15)out.workshop="圣杯挥洒艺术家";
    else out.workshop="勤恳炼成御主";

    if(bronze0?.name==="凶骨")out.materials="冬木凶骨清道夫";
    else if(bronze0?.name==="英雄之证")out.materials="英雄之证无底洞";
    else if(bronze0?.name==="虚影之尘")out.materials="虚影之尘收割机";
    else if(gold0?.name&&num(gold0.count)&&gold0.count>=200)out.materials=gold0.name+"大管家";
    else if(silver0?.name&&num(silver0.count)&&silver0.count>=400)out.materials=silver0.name+"扫货王";
    else out.materials="迦勒底仓库管理员";

    // 5. 助战编成区称号
    const grands=rows(data?.grand_supports),decks=rows(data?.supports);
    if(grands.length>=7)out.supports="冠位战力展示柜";
    else if(decks.length>=2)out.supports="好友列表核心大腿";
    else out.supports="信赖支援编成官";

    // 6. 羁绊长廊区称号
    if(jp&&num(r.bond16)&&r.bond16>=3)out.bond="羁绊新篇领航员";
    else if(num(album?.currently_held_bond_ces)&&album.currently_held_bond_ces>=80)out.bond="礼装博物馆馆长";
    else if(num(album?.currently_held_bond_ces)&&album.currently_held_bond_ces>=30)out.bond="满绊心意典藏家";
    else if(num(r.bond15)&&r.bond15>=15)out.bond="百绊长情同行者";
    else if(num(r.bond15)&&r.bond15>=1)out.bond="长情契约见证者";
    else out.bond="并肩而行的伙伴";

    // 7. 周回与支柱七树战区称号
    const topQuest=Math.max(0,...["permanent_free","event_free","repeat_raid"].map(k=>rows(quests?.[k])[0]?.count||0));
    if(num(raid?.total)&&raid.total>=1000)out.battle="终章七树讨伐战神";
    else if(num(raid?.total)&&raid.total>=300)out.battle="支柱讨伐先锋官";
    else if(topQuest>=2000)out.battle="周回永动引擎";
    else if(topQuest>=500)out.battle="特异点常驻劳模";
    else out.battle="百战特异点行者";

    if(beatPct!=null&&beatPct>=80)out.peerBadge="前 "+(100-beatPct).toFixed(0)+"% 欧气梯队";
    return out;
  }

  // 42+ 种真实数据触发的 FGO 玩家文化称号库（严格依据玩家真实数据解锁，绝不随机编造）
  function allHonors(data, opts={}){
    const a=data?.account||{},s=data?.summon||{},r=data?.roster||{},cost=r.costs||{};
    const collection=data?.collection,album=data?.bond,quests=data?.quests,raid=data?.finale_raid;
    const jp=data?.region==="JP",pullsAllowed=opts.pulls===true;
    const {grade:rGrade,estimated:rEst}=resolveLuck(s);
    const list=[],seen=new Set();
    const push=(cond,name,why,icon=2,tag="御主")=>{
      if(!cond||seen.has(name))return;
      seen.add(name);list.push({name,why,id:icon,tag});
    };

    // 1. 幸运与同服对比
    const overall=opts.peer?.overall;
    const smoothPct=num(opts.peer?.smooth_pct)?opts.peer.smooth_pct:null;
    const beatPct=smoothPct!=null&&rGrade?smoothPct:(overall&&!overall.small&&overall.n>=100&&rGrade?(overall.lower/overall.n)*100:null);
    const beatDesc=beatPct!=null?(smoothPct!=null?"约超过 "+beatPct.toFixed(1)+"% 的御主（按同服分档估算）":"击败了至少 "+beatPct.toFixed(1)+"% 的御主（仅限于统计范围）"):"";
    if(rGrade&&luckMeta[rGrade]){
      const suffix=beatDesc?"，"+beatDesc:"";
      push(true,luckMeta[rGrade][0],"幸运等级达到 "+rGrade+suffix+"。",2,"幸运");
    }
    push(beatPct!=null&&beatPct>=85,"人理欧气标杆","五星出率"+beatDesc+"。",2,"幸运");
    push(beatPct!=null&&beatPct>=65&&beatPct<85,"迦勒底幸运星","五星出率"+beatDesc+"。",2,"幸运");
    push(beatPct!=null&&beatPct<20,"非洲大陆名誉酋长","黑气浓郁得连圣杯都忍不住多看你两眼，真正的逆风真爱党。",2,"幸运");
    push(rGrade==="EX","圣杯本杯","扣除福袋保底后的五星出率突破 1.45%。",7999,"幸运");

    // 2. 召唤规模与卡池执念（仅授权抽数时解锁含抽数称号）
    if(pullsAllowed){
      push(num(s.pulls)&&s.pulls>=30000,"圣晶石星海主宰","累计圣晶石召唤高达 "+fmt(s.pulls)+" 抽，堪称人理顶梁柱。",2,"召唤");
      push(num(s.pulls)&&s.pulls>=15000&&s.pulls<30000,"万抽传说召唤师","累计圣晶石召唤高达 "+fmt(s.pulls)+" 抽。",2,"召唤");
      push(num(s.pulls)&&s.pulls>=5000&&s.pulls<15000,"五千抽星辉老兵","累计在召唤阵里投入了 "+fmt(s.pulls)+" 抽。",2,"召唤");
      push(num(s.pulls)&&s.pulls>=1000&&s.pulls<5000,"千抽契约召唤师","累计圣晶石召唤已有 "+fmt(s.pulls)+" 抽。",2,"召唤");
      push(num(s.year_pulls)&&s.year_pulls>=1500,"今年抽到手软","光是今年就已经至少抽了 "+fmt(s.year_pulls)+" 抽。",2,"召唤");
      push(num(s.year_pulls)&&s.year_pulls>=300&&s.year_pulls<1500,"年度活跃召唤师","今年在召唤阵留下了至少 "+fmt(s.year_pulls)+" 抽的足迹。",2,"召唤");
      push(num(s.friend_pulls)&&s.friend_pulls>=100000,"友情池考古巨匠","累计抽了 "+fmt(s.friend_pulls)+" 次友情召唤，手速惊人。",4001,"召唤");
      push(num(s.friend_pulls)&&s.friend_pulls>=10000&&s.friend_pulls<100000,"友情池挖矿达人","累计进行了 "+fmt(s.friend_pulls)+" 次友情召唤。",4001,"召唤");
      const topPool=rows(s.top)[0];
      push(topPool&&num(topPool.pulls)&&topPool.pulls>=1000,"千抽孤注一掷","单个卡池一口气投入高达 "+fmt(topPool?.pulls)+" 抽。",2,"召唤");
      push(topPool&&num(topPool.pulls)&&topPool.pulls>=300&&topPool.pulls<1000,"单池深情御主","最难忘的那个卡池一共抽了 "+fmt(topPool?.pulls)+" 抽。",2,"召唤");
    }
    push(num(s.bags)&&s.bags>=15,"福袋全勤许愿官","累计开启 "+fmt(s.bags)+" 个福袋池，几乎没缺席过庆典。",4001,"福袋");
    push(num(s.bags)&&s.bags>=5&&s.bags<15,"福袋常客","一共打开过 "+fmt(s.bags)+" 个福袋池。",4001,"福袋");
    push(num(s.bags)&&s.bags>=1&&s.bags<5,"新年许愿人","在 "+fmt(s.bags)+" 个福袋池里许下过心愿。",4001,"福袋");

    // 3. 灵基图鉴、顶配与职阶偏爱
    push(data?.collection_complete&&collection?.owned_types===collection?.released_types&&collection?.released_types>0,
      "全图鉴万象星主","每一位从者，你都见过了。",4001,"图鉴");
    const ratio=collection?.released_types>0&&num(collection?.owned_types)?collection.owned_types/collection.released_types:0;
    push(ratio>=.90&&ratio<1,"迦勒底全席博物家","图鉴收集率高达 "+(ratio*100).toFixed(1)+"%，群星几乎齐聚。",4001,"图鉴");
    push(ratio>=.65&&ratio<.90,"群星召集者","已与 "+fmt(collection?.owned_types)+" 位从者缔结契约。",4001,"图鉴");
    push(num(collection?.owned_ssr_types)&&collection.owned_ssr_types>=100,"百星满堂红","已有 "+fmt(collection?.owned_ssr_types)+" 位五星从者回应召唤。",2,"图鉴");
    push(num(collection?.owned_ssr_types)&&collection.owned_ssr_types>=40&&collection.owned_ssr_types<100,"五星收藏家","迦勒底汇聚了 "+fmt(collection?.owned_ssr_types)+" 位五星伙伴。",2,"图鉴");
    push(num(r.np5_level120)&&r.np5_level120>=5,"满配百二殿堂主","有 "+fmt(r.np5_level120)+" 位从者同时做到了五宝与 120 级！",7999,"养成");
    push(num(r.np5_level120)&&r.np5_level120>=1&&r.np5_level120<5,"极致的偏爱",fmt(r.np5_level120)+" 位从者既是五宝，也到了 120 级。",7999,"养成");
    push(num(r.level120)&&r.level120>=5,"百二殿堂领主","把 "+fmt(r.level120)+" 位从者一路喂到了 120 级巅峰。",7999,"养成");
    push(num(r.level120)&&r.level120>=1&&r.level120<5,"百二攀登者","已有 "+fmt(r.level120)+" 位从者突破到了 120 级。",7999,"养成");
    push(num(r.ssr_np5)&&r.ssr_np5>=15,"五星五宝大豪门","坐拥 "+fmt(r.ssr_np5)+" 位满宝具的五星从者。",2,"养成");
    push(num(r.ssr_np5)&&r.ssr_np5>=3&&r.ssr_np5<15,"满宝五星持有者","有 "+fmt(r.ssr_np5)+" 位五星从者达到了宝具 5 级。",2,"养成");
    push(num(r.np5)&&r.np5>=60,"满宝军团统帅","共有 "+fmt(r.np5)+" 位五宝从者整装待发。",6999,"养成");
    push(num(r.max8)&&r.max8>=3,"全技能完美主义者",fmt(r.max8)+" 位从者的八个技能全部练到了 10 级。",6999,"养成");
    push(num(r.max8)&&r.max8>=1&&r.max8<3,"八技能毕业生",fmt(r.max8)+" 位从者的八个技能全都练到了 10 级。",6999,"养成");
    push(num(r.grand)&&r.grand>=5,"冠位圆桌统领","已有 "+fmt(r.grand)+" 位从者戴上了冠位指定。",7999,"冠位");
    push(num(r.grand)&&r.grand>=1&&r.grand<5,"冠位见证者",fmt(r.grand)+" 位伙伴已经戴上了属于你的冠位。",7999,"冠位");
    if(collection?.by_class){
      const topCls=Object.entries(collection.by_class).filter(([k,v])=>classLabels[k]&&num(v)&&v>0).sort((a,b)=>b[1]-a[1])[0];
      if(topCls&&topCls[1]>=10)push(true,classLabels[topCls[0]],"该职阶已有 "+fmt(topCls[1])+" 位从者，是你的主力阵容。",4001,"职阶");
    }

    // 4. 工房、素材与珍贵资源（避开禁用词）
    push(num(r.grailed)&&r.grailed>=20,"圣杯挥洒艺术家","你给 "+fmt(r.grailed)+" 位从者献过圣杯，爱意满溢。",7999,"资源");
    push(num(r.grailed)&&r.grailed>=5&&r.grailed<20,"圣杯馈赠者","把圣杯托付给了 "+fmt(r.grailed)+" 位珍视的伙伴。",7999,"资源");
    const resMap=Object.fromEntries(rows(data?.resources).map(v=>[v.resource,v]));
    push(num(resMap.crystal?.represented_consumed)&&resMap.crystal.represented_consumed>=50,
      "结晶流水线厂长","累计投入约 "+fmt(resMap.crystal?.represented_consumed)+" 枚传承结晶，毫不手软。",6999,"资源");
    push(num(resMap.lantern?.represented_consumed)&&resMap.lantern.represented_consumed>=25,
      "梦火守夜人","点亮了 "+fmt(resMap.lantern?.represented_consumed)+" 盏迦勒底梦火，延续长久陪伴。",1000,"资源");
    push(num(resMap.unregistered_spirit?.exchange_count)&&resMap.unregistered_spirit.exchange_count>=1,
      "无记名鉴赏家","已经用无记名灵基兑换过 "+fmt(resMap.unregistered_spirit?.exchange_count)+" 次从者。",17,"资源");
    push(num(cost.qp)&&cost.qp>=2e10,"达·芬奇工房终身股东","养成累计耗费高达 "+fmt(cost.qp)+" QP，达·芬奇亲笑开了花。",1,"工房");
    push(num(cost.qp)&&cost.qp>=5e9&&cost.qp<2e10,"工房头号尊享 VIP","养成累计耗费 "+fmt(cost.qp)+" QP，工房常年为你亮灯。",1,"工房");
    push(num(cost.qp)&&cost.qp>=1e9&&cost.qp<5e9,"达·芬奇亲的常客","光是再临和练技能，估计就花了 "+fmt(cost.qp)+" QP。",1,"工房");
    push(num(data?.qp)&&data.qp>=1e9,"十亿 QP 金库管家","仓库里还稳稳躺着 "+fmt(data?.qp)+" QP，底气十足。",1,"工房");
    const bronze0=rows(cost.bronze)[0],silver0=rows(cost.silver)[0],gold0=rows(cost.gold)[0];
    if(bronze0?.name==="英雄之证")push(true,"英雄之证无底洞","你用得最多的铜素材是英雄之证（"+fmt(bronze0.count)+" 个）。",bronze0.id,"素材");
    else if(bronze0?.name==="凶骨")push(true,"冬木凶骨清道夫","你用得最多的铜素材是凶骨（"+fmt(bronze0.count)+" 个）。",bronze0.id,"素材");
    else if(bronze0?.name==="虚影之尘")push(true,"虚影之尘收割机","你用得最多的铜素材是虚影之尘（"+fmt(bronze0.count)+" 个）。",bronze0.id,"素材");
    else if(bronze0?.name&&num(bronze0.count))push(true,bronze0.name+"大户","一共消耗了 "+fmt(bronze0.count)+" 个"+bronze0.name+"。",bronze0.id,"素材");
    if(gold0?.name&&num(gold0.count)&&gold0.count>=200)push(true,"金素材大管家",gold0.name+"累计用掉了 "+fmt(gold0.count)+" 个。",gold0.id,"素材");
    if(silver0?.name&&num(silver0.count)&&silver0.count>=400)push(true,"仓库扫货王",silver0.name+"一路消耗了 "+fmt(silver0.count)+" 个。",silver0.id,"素材");

    // 5. 羁绊、周回、终章与陪伴时长
    push(jp&&num(r.bond16)&&r.bond16>0,"羁绊新篇领航员",fmt(r.bond16)+" 位从者和你走到了羁绊 16 级。",1001,"羁绊");
    push(num(r.bond15)&&r.bond15>=15,"百绊长情同行者","已有 "+fmt(r.bond15)+" 位从者与你并肩走到羁绊 15 级。",1000,"羁绊");
    push(num(r.bond15)&&r.bond15>=1&&r.bond15<15,"长情契约见证者",fmt(r.bond15)+" 位从者和你携手到达了羁绊 15 级。",1000,"羁绊");
    push(num(album?.currently_held_bond_ces)&&album.currently_held_bond_ces>=60,"礼装博物馆馆长","珍藏着 "+fmt(album?.currently_held_bond_ces)+" 张来自从者的羁绊礼装。",1000,"羁绊");
    push(num(album?.currently_held_bond_ces)&&album.currently_held_bond_ces>=15&&album.currently_held_bond_ces<60,"满绊心意典藏家","已经收下 "+fmt(album?.currently_held_bond_ces)+" 份满羁绊礼装。",1000,"羁绊");
    const topQuest=Math.max(0,...["permanent_free","event_free","repeat_raid"].map(k=>rows(quests?.[k])[0]?.count||0));
    push(topQuest>=2000,"周回永动引擎","单关最高通关高达 "+fmt(topQuest)+" 次，当之无愧的周回战神。",2,"周回");
    push(topQuest>=500&&topQuest<2000,"特异点常驻劳模","单关最高通关 "+fmt(topQuest)+" 次，脚步从未停歇。",2,"周回");
    const grandDuel=data?.grand_duel;
    push(num(grandDuel?.total)&&grandDuel.total>=1000,"冠位钻研大师","九大职阶冠位钻研战累计通关高达 "+fmt(grandDuel?.total)+" 次！",7999,"冠位");
    push(num(grandDuel?.total)&&grandDuel.total>=100&&grandDuel.total<1000,"冠位研钻先锋","在冠位钻研战中累计通关 "+fmt(grandDuel?.total)+" 次。",7999,"冠位");
    push(num(raid?.total)&&raid.total>=1000,"终章七树讨伐战神","第二部终章支柱七树战出击高达 "+fmt(raid?.total)+" 次！",7999,"终章");
    push(num(raid?.total)&&raid.total>=100&&raid.total<1000,"支柱讨伐先锋官","在支柱七树战中出击了 "+fmt(raid?.total)+" 次。",7999,"终章");
    push(num(a.tenure_days)&&a.tenure_days>=3200,"人理开服见证者","成为御主已满 "+fmt(a.tenure_days)+" 天，见证了整段人理传奇。",1000,"陪伴");
    push(num(a.total_login_days)&&a.total_login_days>=3000,"三千日守望者","累计回到迦勒底 "+fmt(a.total_login_days)+" 天，风雨无阻。",1000,"陪伴");
    push(num(a.total_login_days)&&a.total_login_days>=1000&&a.total_login_days<3000,"千日之约守灯人","你已经来过迦勒底 "+fmt(a.total_login_days)+" 天。",1000,"陪伴");
    push(num(a.consecutive_login_days)&&a.consecutive_login_days>=365,"全年不断签铁人","当前连续登录已达 "+fmt(a.consecutive_login_days)+" 天，断签是什么？",1000,"陪伴");
    push(num(a.consecutive_login_days)&&a.consecutive_login_days>=100&&a.consecutive_login_days<365,"百日连登达人","连续登录 "+fmt(a.consecutive_login_days)+" 天不间断。",1000,"陪伴");
    push(true,"迦勒底的御主","故事从你来到这里的那一天开始。",2,"初心");
    return list;
  }

  function draw(data, options={}){
    const validIds=new Set(STYLES.map(s=>s.id));
    const styleId=validIds.has(options.style)?options.style:"chaldea";
    const sheet=document.createElement("canvas");
    sheet.width=width;
    const c=sheet.getContext("2d");
    if(!c)throw new Error("CAREER_CANVAS_UNAVAILABLE");

    const a=data.account||{},s=data.summon||{},r=data.roster||{},cost=r.costs||{};
    const jp=data.region==="JP", collection=data.collection, album=data.bond;
    const favorites=rows(data.favorites).filter(f=>f.roles?.includes("favorite")).slice(0,1);
    const memories=rows(r.bond_ces);
    const portrait=favorites[0];
    const portraitKey=portrait&&id(portrait.servant_id)?options.portraitKey||"status-"+portrait.servant_id+(portrait.ascension?"-"+portrait.ascension:""):"";
    const nameAllowed=options.name===true, pullsAllowed=options.pulls===true, supportsAllowed=options.supports===true;
    const friendAllowed=options.friend===true, friendCode=friendAllowed?str(options.friendCode):"";
    const nickname=str(a.master_name);
    const {grade:luckGrade,estimated:luckEstimated}=resolveLuck(s);
    const overall=options.peer?.overall;
    const smoothPct=num(options.peer?.smooth_pct)?options.peer.smooth_pct:null;
    const beatPct=smoothPct!=null&&luckGrade?smoothPct:(overall&&!overall.small&&overall.n>=100&&luckGrade?(overall.lower/overall.n)*100:null);
    const beatText=beatPct!=null?(smoothPct!=null?"约超过 "+beatPct.toFixed(1)+"% 的御主（按同服分档估算）":"击败了至少 "+beatPct.toFixed(1)+"% 的御主（仅限于统计范围）"):"";
    const samePct=overall&&!overall.small&&overall.n>=100&&luckGrade?(overall.same/overall.n)*100:null;
    const secBadges=sectionHonors(data,{pullsAllowed,resolvedGrade:luckGrade,beatPct});

    // 严格隐私守卫：未授权的昵称与抽数绝不通过留念句或称号泄漏
    function selected(value){
      const line=str(value);
      if(!nameAllowed&&nickname&&line.includes(nickname))return "";
      if(!pullsAllowed&&/抽|召唤.{0,12}次|次.{0,12}召唤/.test(line))return "";
      return line;
    }
    const answer=selected(options.answer), badge=selected(options.badge);
    const remembrances=Array.isArray(options.facts)?options.facts.map(selected).filter(Boolean):[];
    const paint=[], pictures=new Map(), metricCache=new Map();

    // 基础安全绘图原语（绝对保证零越界、零重叠、原始宽高比无拉伸）
    const photo=key=>{
      if(!key)return null;
      if(!pictures.has(key))pictures.set(key,typeof options.image==="function"?options.image(key):null);
      const img=pictures.get(key);
      return img&&img.complete!==false&&img.naturalWidth>0&&img.naturalHeight>0?img:null;
    };
    const sceneCache=new Map();
    const scenePic=name=>{
      if(!name||typeof options.sceneImage!=="function")return null;
      if(!sceneCache.has(name))sceneCache.set(name,options.sceneImage(name));
      const img=sceneCache.get(name);
      return img&&img.complete!==false&&img.naturalWidth>0&&img.naturalHeight>0?img:null;
    };
    const font=(size,weight=500,family=face)=>`${weight} ${size}px ${family}`;
    const gradient=(x1,y1,x2,y2,...stops)=>{
      const g=c.createLinearGradient(x1,y1,x2,y2);
      stops.forEach((color,i)=>g.addColorStop(stops.length>1?i/(stops.length-1):0,color));
      return g;
    };
    // 9 段真实金属烫金渐变（复刻「达·芬奇工房 / 仓库里的常客」金属反光质感）
    const goldFoil=(y1,y2)=>{
      const g=c.createLinearGradient(0,y1,0,y2);
      g.addColorStop(0,"#964c0d");
      g.addColorStop(0.16,"#f6bd4c");
      g.addColorStop(0.30,"#ffebb0");
      g.addColorStop(0.42,"#fffef5");
      g.addColorStop(0.50,"#d29038");
      g.addColorStop(0.55,"#8c410a");
      g.addColorStop(0.67,"#f8ba3d");
      g.addColorStop(0.82,"#fff4bf");
      g.addColorStop(1,"#cc7220");
      return g;
    };
    const silverFoil=(y1,y2)=>gradient(0,y1,0,y2,"#7f9bb8","#e2f2ff","#ffffff","#96b3d1","#eff8ff");
    const rect=(x,y,w,h,fill)=>paint.push(()=>{c.fillStyle=fill;c.fillRect(x,y,w,h);});
    const strokeRect=(x,y,w,h,stroke,lineWidth=2)=>paint.push(()=>{
      c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y);c.lineTo(x+w,y+h);c.lineTo(x,y+h);c.closePath();
      c.strokeStyle=stroke;c.lineWidth=lineWidth;c.stroke();
    });
    const poly=(pts,fill)=>paint.push(()=>{
      c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
      c.closePath();c.fillStyle=fill;c.fill();
    });
    const line=(x1,y1,x2,y2,stroke,w=2)=>paint.push(()=>{
      c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.strokeStyle=stroke;c.lineWidth=w;c.stroke();
    });
    const ring=(x,y,rad,stroke,w=2,fill=null)=>paint.push(()=>{
      c.beginPath();c.arc(x,y,rad,0,Math.PI*2);
      if(fill){c.fillStyle=fill;c.fill();}
      if(stroke&&w>0){c.strokeStyle=stroke;c.lineWidth=w;c.stroke();}
    });
    const arcGauge=(x,y,rad,ratio,stroke,w=7)=>paint.push(()=>{
      if(!c.save)return;
      c.save();c.beginPath();
      c.arc(x,y,rad,-Math.PI/2,-Math.PI/2+Math.PI*2*Math.min(1,Math.max(0,ratio)));
      c.strokeStyle=stroke;c.lineWidth=w;c.lineCap="round";c.stroke();
      c.restore();
    });
    const diamond=(cx,cy,rad,fill)=>poly([[cx,cy-rad],[cx+rad,cy],[cx,cy+rad],[cx-rad,cy]],fill);
    const radialGlow=(cx,cy,rad,innerColor,outerColor="rgba(0,0,0,0)")=>paint.push(()=>{
      if(!c.createRadialGradient||!c.save)return;
      c.save();
      const m=innerColor.match(/rgba\(([^,]+),([^,]+),([^,]+),([\d.]+)\)/);
      const mid1=m?`rgba(${m[1]},${m[2]},${m[3]},${(Number(m[4])*0.42).toFixed(3)})`:innerColor;
      const mid2=m?`rgba(${m[1]},${m[2]},${m[3]},${(Number(m[4])*0.10).toFixed(3)})`:outerColor;
      const g=c.createRadialGradient(cx,cy,0,cx,cy,rad);
      g.addColorStop(0,innerColor);g.addColorStop(0.45,mid1);g.addColorStop(0.78,mid2);g.addColorStop(1,outerColor);
      c.beginPath();c.arc(cx,cy,rad,0,Math.PI*2);c.fillStyle=g;c.fill();
      c.restore();
    });
    // 原画全幅融景铺底（严格保持原画宽高比 cover 裁切，绝不拉伸，自动上下暗角羽化无缝衔接）
    function sceneBand(name,x,y,w,h,opts={}){
      const {alpha=0.58,tint="rgba(6,16,38,0.56)",fadeTop=96,fadeBottom=110,focusY=0.5,blend=null}=opts;
      const img=scenePic(name);
      paint.push(()=>{
        if(!c.save||!c.rect||!c.clip||!img)return;
        c.save();
        c.beginPath();c.rect(x,y,w,h);c.clip();
        if(blend)c.globalCompositeOperation=blend;
        c.globalAlpha=alpha;
        const scale=Math.max(w/img.naturalWidth,h/img.naturalHeight);
        const dw=img.naturalWidth*scale,dh=img.naturalHeight*scale;
        const dx=x+(w-dw)/2,dy=y+(h-dh)*focusY;
        c.drawImage(img,dx,dy,dw,dh);
        c.restore();
        if(tint){c.fillStyle=tint;c.fillRect(x,y,w,h);}
        if(fadeTop>0){
          const gt=c.createLinearGradient(0,y,0,y+fadeTop);
          gt.addColorStop(0,"#061126");gt.addColorStop(1,"rgba(6,17,38,0)");
          c.fillStyle=gt;c.fillRect(x,y,w,fadeTop);
        }
        if(fadeBottom>0){
          const gb=c.createLinearGradient(0,y+h-fadeBottom,0,y+h);
          gb.addColorStop(0,"rgba(6,17,38,0)");gb.addColorStop(1,"#061126");
          c.fillStyle=gb;c.fillRect(x,y+h-fadeBottom,w,fadeBottom);
        }
      });
    }
    // 星门法阵 / 星轨 / 星芒叠加原语
    function sceneOverlay(name,cx,cy,w,h,alpha=0.45,blend="screen",angle=0){
      const img=scenePic(name);
      if(!img)return false;
      paint.push(()=>{
        if(!c.save)return;
        c.save();
        c.globalAlpha=alpha;
        if(blend)c.globalCompositeOperation=blend;
        c.translate(cx,cy);
        if(angle)c.rotate(angle);
        const scale=Math.min(w/img.naturalWidth,h/img.naturalHeight);
        const dw=img.naturalWidth*scale,dh=img.naturalHeight*scale;
        c.drawImage(img,-dw/2,-dh/2,dw,dh);
        c.restore();
      });
      return true;
    }
    // 扇形展开游戏原版实体职阶卡背
    function drawFannedCards(cx,cy,cardW,cardH){
      const backs=[
        ["gallery-a-ruler",-0.30,-cardW*0.42,18,0.82],
        ["gallery-a-berserker",0.26,cardW*0.36,14,0.84],
        ["gallery-a-saber",0.04,0,-6,0.92],
      ];
      for(const [name,rot,ox,oy,alpha] of backs){
        const img=scenePic(name);
        if(!img)continue;
        paint.push(()=>{
          if(!c.save)return;
          c.save();
          c.globalAlpha=alpha;
          c.translate(cx+ox,cy+oy);
          c.rotate(rot);
          c.shadowColor="rgba(0,6,20,0.68)";c.shadowBlur=22;c.shadowOffsetY=10;
          const sc=Math.min(cardW/img.naturalWidth,cardH/img.naturalHeight);
          const dw=img.naturalWidth*sc,dh=img.naturalHeight*sc;
          c.drawImage(img,-dw/2,-dh/2,dw,dh);
          c.restore();
        });
      }
    }
    // 直接调用第 10 幕 treasure.js 原生 3D 后铰链敞开宝箱 + 羽化无边光柱渲染器（严丝合缝、零漏角、零矩形光框！）
    function drawRealChest(kind,cx,baseY,scale=0.62){
      paint.push(()=>{
        if(!c.save)return;
        if(typeof window!=="undefined"&&window.CareerTreasure?.drawOpenChest?.(c,kind,cx,baseY,scale))return;
      });
    }
    // 缺卡池图时的官方剧情召唤卡池横幅回退（有场景图画原版剧情池，无场景图时回退呼符）
    function drawPoolFallback(x,y,w,h,iconSize=80,bg="rgba(22,48,92,0.7)"){
      const storyImg=scenePic(jp?"story-banner-jp":"story-banner-cn");
      if(storyImg){
        paint.push(()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(x,y,w,h);c.clip();
          const sc=Math.max(w/storyImg.naturalWidth,h/storyImg.naturalHeight);
          const dw=storyImg.naturalWidth*sc,dh=storyImg.naturalHeight*sc;
          c.drawImage(storyImg,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
          c.restore();
        });
        return;
      }
      rect(x,y,w,h,bg);
      art("item-4001",x+(w-iconSize)/2,y+(h-iconSize)/2,iconSize,iconSize);
    }
    // 雕花透景画框（取代冰冷的平涂白框+1px细线，四角带金线角花与菱钉）
    function ornatePanel(x,y,w,h,opts={}){
      const {bg="rgba(8,21,46,0.72)",border="#e4be7068",accent="#f6d27e",corner=16,topBar=false}=opts;
      rect(x,y,w,h,bg);
      strokeRect(x,y,w,h,border,1.5);
      strokeRect(x+5,y+5,w-10,h-10,"rgba(246,210,126,0.18)",1);
      if(topBar)rect(x,y,w,4,gradient(x,0,x+w,0,"rgba(246,210,126,0.2)",accent,"rgba(246,210,126,0.2)"));
      // 四角 L 形鎏金角花与菱钻
      const cL=corner;
      line(x,y,x+cL,y,accent,2.5);line(x,y,x,y+cL,accent,2.5);
      line(x+w,y,x+w-cL,y,accent,2.5);line(x+w,y,x+w,y+cL,accent,2.5);
      line(x,y+h,x+cL,y+h,accent,2.5);line(x,y+h,x,y+h-cL,accent,2.5);
      line(x+w,y+h,x+w-cL,y+h,accent,2.5);line(x+w,y+h,x+w,y+h-cL,accent,2.5);
      diamond(x+4,y+4,3.5,accent);diamond(x+w-4,y+4,3.5,accent);
      diamond(x+4,y+h-4,3.5,accent);diamond(x+w-4,y+h-4,3.5,accent);
    }
    // FGO 棱翼装饰纹（复刻达·芬奇工房标题两侧的矛尖金翼）
    function spearWing(x,y,w,h,flip=false){
      const dir=flip?-1:1;
      const sx=flip?x+w:x;
      const p=(rx,ry)=>[sx+dir*rx*w,y+(ry-0.5)*h];
      poly([
        p(0,0.49),p(0.68,0.44),p(0.76,0.22),p(0.83,0.40),p(0.91,0.06),p(1.0,0.50),
        p(0.91,0.94),p(0.83,0.60),p(0.76,0.78),p(0.68,0.56),p(0,0.51)
      ],gradient(x,y-h/2,x+w,y+h/2,flip?"#fff7cc":"#c98234","#ffda82",flip?"#c98234":"#fff7cc"));
    }
    // 真·烫金浮雕毛笔艺术字（MaShanZheng 真毛笔体 + 9 段金属烫金渐变 + 深棕立体浮雕外描边 + 浅金高光内边，全程仅调用 1 次 fillText 严守零重叠！）
    function calligraphyArt(value,x,y,maxW,size,opts={}){
      const {align="center",family=brush,foil="gold",wings=false,skew=true,weight=400}=opts;
      const valueText=str(value);
      if(!valueText||maxW<=8)return 0;
      const n=fitSize(valueText,maxW,size,weight,family,18);
      const tw=measure(valueText,n,weight,family);
      let leftX=align==="center"?x+(maxW-tw)/2:align==="right"?x+maxW-tw:x;
      leftX=Math.max(6,Math.min(width-tw-6,leftX));
      if(wings){
        const wingW=Math.max(48,Math.min(138,(maxW-tw)/2-22));
        if(wingW>=44){
          spearWing(leftX-wingW-18,y,wingW,n*0.42,false);
          spearWing(leftX+tw+18,y,wingW,n*0.42,true);
          sceneOverlay("star",leftX-10,y-n*0.18,40,40,0.85,"screen");
          sceneOverlay("star",leftX+tw+10,y+n*0.16,34,34,0.75,"screen");
        }
      }
      paint.push(()=>{
        c.font=font(n,weight,family);
        c.textBaseline="middle";c.textAlign="left";
        const fillStyle=foil==="silver"?silverFoil(y-n*0.55,y+n*0.55):goldFoil(y-n*0.55,y+n*0.55);
        if(c.save&&c.strokeText){
          c.save();
          if(skew){c.translate(leftX+tw/2,y);c.transform(1,0,-0.09,1,0,0);c.translate(-(leftX+tw/2),-y);}
          // 1. 深棕立体厚度外描边
          c.lineJoin="round";c.lineWidth=Math.max(4,n*0.10);c.strokeStyle="#260c03";
          c.strokeText(valueText,leftX+2,y+3.5);
          // 2. 浅金高光锐边
          c.lineWidth=Math.max(1.5,n*0.032);c.strokeStyle="#fff5c4";
          c.strokeText(valueText,leftX,y);
          // 3. 9 段金属烫金填充 + 暖金光晕（唯一一次 fillText）
          c.shadowColor="rgba(255,186,66,0.48)";c.shadowBlur=18;c.shadowOffsetX=0;c.shadowOffsetY=4;
          c.fillStyle=fillStyle;
          c.fillText(valueText,leftX,y);
          c.restore();
        }else{
          c.fillStyle=fillStyle;
          c.fillText(valueText,leftX,y);
        }
      });
      return n;
    }
    // 雕刻朱红金印铭牌（取代平涂圆角 CSS 标签！）
    function carvedSeal(label,x,y,maxW,align="center",size=22){
      const txt=str(label);
      if(!txt)return 0;
      const n=fitSize(txt,maxW-48,size,400,serif,15);
      const tw=measure(txt,n,400,serif);
      const pw=Math.min(maxW,tw+56),ph=n+20;
      const px=align==="right"?x+maxW-pw:align==="center"?x+(maxW-pw)/2:x;
      // 削角朱红漆底 + 双金框 + 左右金菱钉
      const ch=8;
      poly([[px+ch,y],[px+pw-ch,y],[px+pw,y+ch],[px+pw,y+ph-ch],[px+pw-ch,y+ph],[px+ch,y+ph],[px,y+ph-ch],[px,y+ch]],
        gradient(px,y,px,y+ph,"#7a181e","#450b10","#5e1117"));
      strokeRect(px+3,y+3,pw-6,ph-6,"#f2c972cc",1.4);
      diamond(px+14,y+ph/2,4.5,"#ffe7a8");
      diamond(px+pw-14,y+ph/2,4.5,"#ffe7a8");
      text(txt,px+22,y+ph/2,pw-44,n,"#fff2ca",400,"center",serif,{color:"rgba(0,0,0,0.65)",blur:6,oy:1});
      return ph;
    }
    // 复古新闻纸 / 档案牛皮纸纤维纹理（确定性轻量点纹 + 暖旧边缘晕影，绝非单调纯色块）
    function paperTexture(x,y,w,h,opts={}){
      const {base="#f3ead8",edge="rgba(128,98,58,0.14)",speck="rgba(96,72,42,0.065)",fiber="rgba(148,118,76,0.045)",seed=7331}=opts;
      paint.push(()=>{
        c.fillStyle=base;
        c.fillRect(x,y,w,h);
        if(!c.save||!c.rect||!c.clip)return;
        c.save();
        c.beginPath();c.rect(x,y,w,h);c.clip();
        // 左右柔旧泛黄书口阴影
        const gx=c.createLinearGradient(x,0,x+w,0);
        gx.addColorStop(0,edge);gx.addColorStop(0.06,"rgba(0,0,0,0)");
        gx.addColorStop(0.94,"rgba(0,0,0,0)");gx.addColorStop(1,edge);
        c.fillStyle=gx;c.fillRect(x,y,w,h);
        // 确定性纸纤维细纹与油墨微粒
        let sVal=seed;
        const rnd=()=>{sVal=(sVal*1664525+1013904223)>>>0;return sVal/4294967296;};
        c.fillStyle=fiber;
        const fiberCount=Math.min(420,Math.max(60,Math.floor((w*h)/18000)));
        for(let i=0;i<fiberCount;i++){
          const fx=x+rnd()*w,fy=y+rnd()*h,fw=18+rnd()*72;
          c.fillRect(fx,fy,fw,1);
        }
        c.fillStyle=speck;
        const speckCount=Math.min(720,Math.max(90,Math.floor((w*h)/10500)));
        for(let i=0;i<speckCount;i++){
          const sx=x+rnd()*w,sy=y+rnd()*h,sz=1+rnd()*1.6;
          c.fillRect(sx,sy,sz,sz);
        }
        c.restore();
      });
    }
    // 纸面复古棕褐/铜版 FGO 原画淡印底纹（让浅色特刊与牛皮纸卷宗自带迦勒底实景气息，同时保持文字高对比）
    function sepiaWash(name,x,y,w,h,opts={}){
      const {alpha=0.14,tint="rgba(126,90,46,0.18)",paperColor="#f3ead8",fadeTop=44,fadeBottom=56,focusY=0.45}=opts;
      const img=scenePic(name);
      paint.push(()=>{
        if(!c.save||!c.rect||!c.clip||!img)return;
        c.save();
        c.beginPath();c.rect(x,y,w,h);c.clip();
        c.globalAlpha=alpha;
        const sc=Math.max(w/img.naturalWidth,h/img.naturalHeight);
        const dw=img.naturalWidth*sc,dh=img.naturalHeight*sc;
        c.drawImage(img,x+(w-dw)/2,y+(h-dh)*focusY,dw,dh);
        if(tint){c.globalAlpha=1;c.fillStyle=tint;c.fillRect(x,y,w,h);}
        if(fadeTop>0){
          const gt=c.createLinearGradient(0,y,0,y+fadeTop);
          gt.addColorStop(0,paperColor);gt.addColorStop(1,"rgba(243,234,216,0)");
          c.fillStyle=gt;c.fillRect(x,y,w,fadeTop);
        }
        if(fadeBottom>0){
          const gb=c.createLinearGradient(0,y+h-fadeBottom,0,y+h);
          gb.addColorStop(0,"rgba(243,234,216,0)");gb.addColorStop(1,paperColor);
          c.fillStyle=gb;c.fillRect(x,y+h-fadeBottom,w,fadeBottom);
        }
        c.restore();
      });
    }
    // 活字雕版毛笔艺术字（FgoBrush 真毛笔体 + 纸面压印浮雕感，仅 1 次 fillText 严守零重叠）
    function pressArt(value,x,y,maxW,size,opts={}){
      const {align="center",color="#1d1713",emboss="#fff8e8",family=brush,weight=400,ornament=false}=opts;
      const txt=str(value);
      if(!txt||maxW<=8)return 0;
      const n=fitSize(txt,maxW,size,weight,family,18);
      const tw=measure(txt,n,weight,family);
      let leftX=align==="center"?x+(maxW-tw)/2:align==="right"?x+maxW-tw:x;
      leftX=Math.max(6,Math.min(width-tw-6,leftX));
      if(ornament){
        const sideW=Math.min(118,(maxW-tw)/2-24);
        if(sideW>=34){
          line(leftX-sideW-16,y-5,leftX-18,y-5,"#3a2d22",2);
          line(leftX-sideW-16,y+5,leftX-18,y+5,"#9e2a22",1.2);
          diamond(leftX-12,y,4.5,"#9e2a22");
          line(leftX+tw+18,y-5,leftX+tw+sideW+16,y-5,"#3a2d22",2);
          line(leftX+tw+18,y+5,leftX+tw+sideW+16,y+5,"#9e2a22",1.2);
          diamond(leftX+tw+12,y,4.5,"#9e2a22");
        }
      }
      paint.push(()=>{
        c.font=font(n,weight,family);
        c.textBaseline="middle";c.textAlign="left";
        if(c.save&&c.strokeText){
          c.save();
          c.lineJoin="round";c.lineWidth=Math.max(2.2,n*0.045);c.strokeStyle=emboss;
          c.strokeText(txt,leftX+1.5,y+2);
          c.shadowColor="rgba(40,26,12,0.16)";c.shadowBlur=4;c.shadowOffsetY=2;
          c.fillStyle=color;
          c.fillText(txt,leftX,y);
          c.restore();
        }else{
          c.fillStyle=color;
          c.fillText(txt,leftX,y);
        }
      });
      return n;
    }
    // 手盖朱红/海军蓝倾斜橡皮印章（利用对称 translate/rotate，在真画布倾斜盖印，同时保持世界坐标精准校验）
    function rubberStamp(label,x,y,maxW,opts={}){
      const {color="#a3221c",bg="rgba(163,34,28,0.08)",align="center",size=20,angle=-0.042,prefix="◆ "}=opts;
      const raw=str(label);
      if(!raw)return 0;
      const txt=prefix+raw;
      const n=fitSize(txt,maxW-36,size,700,serif,14);
      const tw=measure(txt,n,700,serif);
      const pw=Math.min(maxW,tw+36),ph=n+18;
      const px=align==="right"?x+maxW-pw:align==="center"?x+(maxW-pw)/2:x;
      const cx=px+pw/2,cy=y+ph/2;
      const leftX=Math.max(4,Math.min(width-tw-4,cx-tw/2));
      const boxPath=(bx,by,bw,bh)=>{c.beginPath();c.moveTo(bx,by);c.lineTo(bx+bw,by);c.lineTo(bx+bw,by+bh);c.lineTo(bx,by+bh);c.closePath();c.stroke();};
      paint.push(()=>{
        if(c.save&&c.rotate){
          c.save();
          c.translate(cx,cy);c.rotate(angle);c.translate(-cx,-cy);
          c.fillStyle=bg;c.fillRect(px,y,pw,ph);
          c.strokeStyle=color;c.lineWidth=2.4;boxPath(px,y,pw,ph);
          c.lineWidth=1;boxPath(px+4,y+4,pw-8,ph-8);
          c.font=font(n,700,serif);c.fillStyle=color;c.textBaseline="middle";c.textAlign="left";
          c.fillText(txt,leftX,cy);
          c.restore();
        }else{
          c.fillStyle=bg;c.fillRect(px,y,pw,ph);
          c.strokeStyle=color;c.lineWidth=2;boxPath(px,y,pw,ph);
          c.font=font(n,700,serif);c.fillStyle=color;c.textBaseline="middle";c.textAlign="left";
          c.fillText(txt,leftX,cy);
        }
      });
      return ph;
    }
    // 胶带拍立得相纸框（背后露一角 FGO 职阶实体卡背 + 四角半透明和纸胶带条 + 相纸底注）
    function tapedPolaroid(x,y,w,h,imgKey,caption,subText){
      const backImg=scenePic("gallery-a-saber");
      paint.push(()=>{
        if(!c.save)return;
        // 底层露出倾斜卡背角，强化 FGO 实感
        if(backImg){
          c.save();
          c.translate(x+w*0.60,y+h*0.48);c.rotate(0.11);
          c.shadowColor="rgba(0,0,0,0.45)";c.shadowBlur=16;c.shadowOffsetY=8;
          const sc=Math.min((w*0.92)/backImg.naturalWidth,(h*0.94)/backImg.naturalHeight);
          const dw=backImg.naturalWidth*sc,dh=backImg.naturalHeight*sc;
          c.drawImage(backImg,-dw/2,-dh/2,dw,dh);
          c.restore();
        }
        // 拍立得白底与投影
        c.save();
        c.shadowColor="rgba(0,4,14,0.55)";c.shadowBlur=22;c.shadowOffsetY=10;
        c.fillStyle="#f7f2e6";c.fillRect(x,y,w,h);
        c.restore();
        c.strokeStyle="#d6ccb6";c.lineWidth=1.4;
        c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y);c.lineTo(x+w,y+h);c.lineTo(x,y+h);c.closePath();c.stroke();
        // 照片内窗深海底
        c.fillStyle="#0d1c33";c.fillRect(x+14,y+16,w-28,h-76);
      });
      const chImg=scenePic("chaldea");
      if(chImg){
        paint.push(()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(x+14,y+16,w-28,h-76);c.clip();
          c.globalAlpha=0.52;
          const sc=Math.max((w-28)/chImg.naturalWidth,(h-76)/chImg.naturalHeight);
          c.drawImage(chImg,x+14+((w-28)-chImg.naturalWidth*sc)/2,y+16,chImg.naturalWidth*sc,chImg.naturalHeight*sc);
          c.restore();
        });
      }
      if(imgKey)art(imgKey,x+18,y+20,w-36,h-84);
      else art("class-1001",x+(w-96)/2,y+(h-172)/2,96,96);
      // 顶部左右两片斜贴半透明米黄和纸胶带
      paint.push(()=>{
        if(!c.save||!c.rotate)return;
        const drawTape=(tx,ty,ang)=>{
          c.save();c.translate(tx,ty);c.rotate(ang);
          c.fillStyle="rgba(235,214,162,0.78)";c.fillRect(-34,-10,68,20);
          c.strokeStyle="rgba(160,132,78,0.35)";c.lineWidth=1;
          c.beginPath();c.moveTo(-34,-10);c.lineTo(34,-10);c.lineTo(34,10);c.lineTo(-34,10);c.closePath();c.stroke();
          c.restore();
        };
        drawTape(x+26,y+10,-0.46);
        drawTape(x+w-26,y+10,0.44);
      });
      text(caption||"中意从者留影",x+14,y+h-40,w-28,21,"#1c1814",750,"center",serif);
      if(subText)text(subText,x+14,y+h-16,w-28,15,"#635748",600,"center");
    }
    // 活页档案左侧装订孔 + 纸折痕线
    function binderHoles(x,yStart,yEnd){
      paint.push(()=>{
        if(!c.save)return;
        c.save();
        c.strokeStyle="rgba(122,102,72,0.22)";c.lineWidth=1.2;
        c.beginPath();c.moveTo(x+20,yStart);c.lineTo(x+20,yEnd);c.stroke();
        for(let hy=yStart+76;hy<yEnd-50;hy+=146){
          c.beginPath();c.arc(x,hy,10,0,Math.PI*2);
          c.fillStyle="#243146";c.fill();
          c.lineWidth=2;c.strokeStyle="rgba(130,108,74,0.55)";c.stroke();
          c.beginPath();c.arc(x-1,hy-1,8,Math.PI*0.9,Math.PI*1.9);
          c.strokeStyle="rgba(255,250,238,0.45)";c.lineWidth=1.2;c.stroke();
        }
        c.restore();
      });
    }
    // 迦勒底战术终端全息框（深蓝半透明 + 青金四角准星 + 极淡扫描线）
    function tacticalPanel(x,y,w,h,opts={}){
      const {bg="rgba(10,22,42,0.68)",border="rgba(126,184,236,0.34)",accent="#f0c86d"}=opts;
      paint.push(()=>{
        c.fillStyle=bg;c.fillRect(x,y,w,h);
        if(c.save){
          c.save();
          c.fillStyle="rgba(134,212,255,0.035)";
          for(let sy=y+6;sy<y+h-4;sy+=8)c.fillRect(x+2,sy,w-4,1);
          c.restore();
        }
      });
      strokeRect(x,y,w,h,border,1.2);
      const tL=12;
      line(x,y,x+tL,y,accent,2);line(x,y,x,y+tL,accent,2);
      line(x+w,y,x+w-tL,y,accent,2);line(x+w,y,x+w,y+tL,accent,2);
      line(x,y+h,x+tL,y+h,accent,2);line(x,y+h,x,y+h-tL,accent,2);
      line(x+w,y+h,x+w-tL,y+h,accent,2);line(x+w,y+h,x+w,y+h-tL,accent,2);
    }
    // 复古虚线框与虚线（老报剪报、行情表、档案证物线；兼容无 setLineDash 的 mock ctx）
    function dashedRect(x,y,w,h,stroke,lineWidth=1.4,dash=[7,5]){
      paint.push(()=>{
        if(c.save){
          c.save();
          if(c.setLineDash)c.setLineDash(dash);
          c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y);c.lineTo(x+w,y+h);c.lineTo(x,y+h);c.closePath();
          c.strokeStyle=stroke;c.lineWidth=lineWidth;c.stroke();
          c.restore();
        }else{
          c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y);c.lineTo(x+w,y+h);c.lineTo(x,y+h);c.closePath();
          c.strokeStyle=stroke;c.lineWidth=lineWidth;c.stroke();
        }
      });
    }
    function dashedLine(x1,y1,x2,y2,stroke,lineWidth=1.2,dash=[4,4]){
      paint.push(()=>{
        if(c.save){
          c.save();
          if(c.setLineDash)c.setLineDash(dash);
          c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);
          c.strokeStyle=stroke;c.lineWidth=lineWidth;c.stroke();
          c.restore();
        }else{
          c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);
          c.strokeStyle=stroke;c.lineWidth=lineWidth;c.stroke();
        }
      });
    }
    // 实体金属回形针（别在机密档案纸片上沿）
    function paperClip(x,y,angle=-0.12){
      paint.push(()=>{
        if(!c.save)return;
        c.save();c.translate(x,y);if(c.rotate)c.rotate(angle);
        c.strokeStyle="rgba(0,0,0,0.28)";c.lineWidth=4.2;c.lineCap="round";
        c.beginPath();c.moveTo(-6,18);c.lineTo(-6,-16);c.arc(2,-16,8,Math.PI,0,false);c.lineTo(10,16);c.arc(3,16,7,0,Math.PI,false);c.lineTo(-4,-10);c.stroke();
        c.strokeStyle="#cfd8e3";c.lineWidth=2.6;
        c.beginPath();c.moveTo(-7,17);c.lineTo(-7,-17);c.arc(1,-17,8,Math.PI,0,false);c.lineTo(9,15);c.arc(2,15,7,0,Math.PI,false);c.lineTo(-5,-11);c.stroke();
        c.restore();
      });
    }
    // 牛皮纸绝密档案袋拉绳双圆扣 + 红棉线缠绕
    function stringTie(cx,cy){
      paint.push(()=>{
        if(!c.save)return;
        c.save();
        // 上下两颗纸扣的红色拉绳
        c.strokeStyle="#a62620";c.lineWidth=2.2;
        c.beginPath();c.moveTo(cx-6,cy-22);c.lineTo(cx+6,cy+22);c.moveTo(cx+6,cy-22);c.lineTo(cx-6,cy+22);c.stroke();
        c.beginPath();c.moveTo(cx,cy-22);c.lineTo(cx,cy+22);c.stroke();
        for(const dy of [-22,22]){
          c.shadowColor="rgba(0,0,0,0.35)";c.shadowBlur=6;c.shadowOffsetY=2;
          c.beginPath();c.arc(cx,cy+dy,13,0,Math.PI*2);c.fillStyle="#c99f68";c.fill();
          c.shadowBlur=0;c.strokeStyle="#6e4b23";c.lineWidth=1.5;c.stroke();
          c.beginPath();c.arc(cx,cy+dy,4.5,0,Math.PI*2);c.fillStyle="#5a3b1a";c.fill();
        }
        c.restore();
      });
    }
    // 机密文件黑墨涂黑保密条（REDACTION BAR）
    function redactedBar(x,y,w,h){
      paint.push(()=>{
        c.fillStyle="#181614";c.fillRect(x,y,w,h);
        if(c.save){
          c.save();c.fillStyle="rgba(255,255,255,0.06)";c.fillRect(x+2,y+2,w-4,2);c.restore();
        }
      });
    }
    // 平铺在暗色桌面上的实体公文纸件（真实纸阴影 + 纤维微纹 + 可选顶部梯形页签）
    function dossierSheet(x,y,w,h,opts={}){
      const {bg="#f3ecdc",border="#c7b89c",tab=null,tabW=250,tabBg="#dfd3bc",seed=31337,holes=false}=opts;
      paint.push(()=>{
        if(c.save){
          c.save();
          c.shadowColor="rgba(0,4,12,0.52)";c.shadowBlur=22;c.shadowOffsetX=0;c.shadowOffsetY=8;
          if(tab){
            c.beginPath();
            c.moveTo(x,y-30);c.lineTo(x+tabW-20,y-30);c.lineTo(x+tabW,y);
            c.lineTo(x+w,y);c.lineTo(x+w,y+h);c.lineTo(x,y+h);c.closePath();
            c.fillStyle=tabBg;c.fill();
          }
          c.fillStyle=bg;c.fillRect(x,y,w,h);
          c.restore();
        }else{
          c.fillStyle=bg;c.fillRect(x,y,w,h);
        }
        if(c.save&&c.rect&&c.clip){
          c.save();c.beginPath();c.rect(x,y,w,h);c.clip();
          let sv=seed;
          const rnd=()=>{sv=(sv*1664525+1013904223)>>>0;return sv/4294967296;};
          c.fillStyle="rgba(130,104,68,0.042)";
          for(let i=0;i<110;i++)c.fillRect(x+rnd()*w,y+rnd()*h,22+rnd()*68,1);
          c.fillStyle="rgba(82,64,40,0.045)";
          for(let i=0;i<180;i++)c.fillRect(x+rnd()*w,y+rnd()*h,1.3,1.3);
          c.restore();
        }
        c.strokeStyle=border;c.lineWidth=1.4;
        c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y);c.lineTo(x+w,y+h);c.lineTo(x,y+h);c.closePath();c.stroke();
        if(holes&&c.save){
          c.save();
          for(const hy of [y+84,y+h-84]){
            c.beginPath();c.arc(x+22,hy,8.5,0,Math.PI*2);
            c.fillStyle="#182330";c.fill();
            c.strokeStyle="rgba(116,96,68,0.55)";c.lineWidth=1.4;c.stroke();
          }
          c.restore();
        }
      });
      if(tab){
        text(tab,x+16,y-15,tabW-38,15,"#3a2f24",800);
      }
    }
    // 立体朱红滴蜡火漆印章（魔导手卷专属：波浪不规则蜡边 + 立体内环凹槽 + 金星纹章）
    function waxSeal(cx,cy,rad=36,label="★"){
      paint.push(()=>{
        if(!c.save)return;
        c.save();
        c.shadowColor="rgba(38,10,8,0.45)";c.shadowBlur=12;c.shadowOffsetY=4;
        c.beginPath();
        const lobes=16;
        for(let i=0;i<=lobes*3;i++){
          const ang=(i/(lobes*3))*Math.PI*2;
          const r=rad*(0.92+0.08*Math.sin(ang*7)+0.04*Math.cos(ang*11));
          const px=cx+Math.cos(ang)*r,py=cy+Math.sin(ang)*r;
          if(i===0)c.moveTo(px,py);else c.lineTo(px,py);
        }
        c.closePath();
        const g=c.createRadialGradient(cx-rad*0.28,cy-rad*0.28,rad*0.1,cx,cy,rad*1.05);
        g.addColorStop(0,"#d63a2f");g.addColorStop(0.55,"#9e1d18");g.addColorStop(1,"#5c0d0a");
        c.fillStyle=g;c.fill();
        c.shadowBlur=0;
        // 内凹双圈压痕
        c.beginPath();c.arc(cx,cy,rad*0.72,0,Math.PI*2);
        c.strokeStyle="rgba(255,210,160,0.48)";c.lineWidth=1.8;c.stroke();
        c.beginPath();c.arc(cx,cy,rad*0.60,0,Math.PI*2);
        c.strokeStyle="rgba(64,8,6,0.55)";c.lineWidth=1.4;c.stroke();
        c.restore();
      });
      if(label)text(label,cx-rad*0.56,cy,rad*1.12,Math.round(rad*0.56),"#ffe1a6",800,"center",serif);
    }
    // 纯矢量精雕铜版炼金星盘环（100% 透明底、零方块边缘，专为浅色羊皮纸手卷打造！）
    function alchemyAstrolabe(cx,cy,rad,color="rgba(166,114,28,0.28)"){
      paint.push(()=>{
        if(!c.save)return;
        c.save();
        c.strokeStyle=color;
        c.lineWidth=1.4;c.beginPath();c.arc(cx,cy,rad,0,Math.PI*2);c.stroke();
        c.lineWidth=0.9;c.beginPath();c.arc(cx,cy,rad*0.88,0,Math.PI*2);c.stroke();
        c.lineWidth=1.1;c.beginPath();c.arc(cx,cy,rad*0.64,0,Math.PI*2);c.stroke();
        // 12 宫辐射刻度线
        for(let i=0;i<24;i++){
          const ang=(i/24)*Math.PI*2;
          const rIn=i%2===0?rad*0.64:rad*0.88;
          c.beginPath();
          c.moveTo(cx+Math.cos(ang)*rIn,cy+Math.sin(ang)*rIn);
          c.lineTo(cx+Math.cos(ang)*rad,cy+Math.sin(ang)*rad);
          c.stroke();
        }
        // 双旋转正方形构成经典炼金八芒星几何
        for(const offset of [0,Math.PI/4]){
          c.beginPath();
          for(let k=0;k<4;k++){
            const a=offset+k*Math.PI/2;
            const px=cx+Math.cos(a)*rad*0.88,py=cy+Math.sin(a)*rad*0.88;
            if(k===0)c.moveTo(px,py);else c.lineTo(px,py);
          }
          c.closePath();c.stroke();
        }
        c.restore();
      });
    }
    // 哥特尖顶鎏金拱门画框（中世纪羊皮手抄书专用）
    function gothicArch(cx,topY,w,h,fill="#141e33",stroke="#b5832c"){
      paint.push(()=>{
        if(!c.save)return;
        const x0=cx-w/2,x1=cx+w/2,archH=w*0.36,midY=topY+archH,botY=topY+h;
        const trace=(inset)=>{
          const lx=x0+inset,rx=x1-inset,ty=topY+inset,my=midY+inset*0.5,by=botY-inset;
          c.beginPath();
          c.moveTo(lx,by);c.lineTo(lx,my);
          c.quadraticCurveTo(lx,ty+archH*0.22,cx,ty);
          c.quadraticCurveTo(rx,ty+archH*0.22,rx,my);
          c.lineTo(rx,by);c.closePath();
        };
        c.save();
        c.shadowColor="rgba(46,28,12,0.34)";c.shadowBlur=18;c.shadowOffsetY=8;
        trace(0);c.fillStyle=fill;c.fill();
        c.shadowBlur=0;
        c.strokeStyle=stroke;c.lineWidth=3.2;c.stroke();
        trace(7);c.strokeStyle="rgba(235,200,126,0.65)";c.lineWidth=1.2;c.stroke();
        c.restore();
      });
    }
    // 35mm 电影胶片左右齿孔轨道（星海剧场专属，贯穿整卷不遮文字区）
    function filmSprockets(yStart,yEnd){
      paint.push(()=>{
        if(!c.save)return;
        c.save();
        c.fillStyle="#05060a";
        c.fillRect(0,yStart,36,yEnd-yStart);
        c.fillRect(width-36,yStart,36,yEnd-yStart);
        c.fillStyle="rgba(255,255,255,0.16)";
        c.fillRect(36,yStart,1.2,yEnd-yStart);
        c.fillRect(width-37.2,yStart,1.2,yEnd-yStart);
        c.fillStyle="rgba(220,230,245,0.22)";
        for(let hy=yStart+18;hy<yEnd-24;hy+=44){
          c.fillRect(9,hy,18,24);
          c.fillRect(width-27,hy,18,24);
        }
        c.restore();
      });
    }

    function measure(value,size,weight=500,family=face){
      const key=font(size,weight,family)+"|"+value;
      if(!metricCache.has(key)){
        c.font=font(size,weight,family);
        const m=c.measureText(value);
        metricCache.set(key,Math.max(m.width,(m.actualBoundingBoxLeft||0)+(m.actualBoundingBoxRight||0)));
      }
      return metricCache.get(key);
    }
    function fitSize(value,maxW,size,weight,family,min=14){
      let n=size;
      while(n>min&&measure(value,n,weight,family)>maxW)n--;
      return n;
    }
    function text(value,x,y,maxW,size,color,weight=500,align="left",family=face,shadow=null){
      const valueText=str(value);
      if(!valueText||maxW<=4)return 0;
      const n=fitSize(valueText,maxW,size,weight,family);
      const w=measure(valueText,n,weight,family);
      let leftX=align==="center"?x+(maxW-w)/2:align==="right"?x+maxW-w:x;
      leftX=Math.max(2,Math.min(width-w-2,leftX));
      paint.push(()=>{
        c.font=font(n,weight,family);c.fillStyle=color;c.textBaseline="middle";c.textAlign="left";
        if(shadow&&c.save){
          c.save();c.shadowColor=shadow.color;c.shadowBlur=shadow.blur||10;
          c.shadowOffsetX=shadow.ox||0;c.shadowOffsetY=shadow.oy||2;
          c.fillText(valueText,leftX,y);c.restore();
        }else{
          c.fillText(valueText,leftX,y);
        }
      });
      return n;
    }
    function wrap(value,maxW,size,weight=500,family=face){
      const valueText=str(value);
      if(!valueText||maxW<=8)return [];
      const noHead=/^[。，、；：！？）》】」』.,;:!?)]$/;
      const result=[];
      let current="";
      for(const ch of valueText){
        if(current&&measure(current+ch,size,weight,family)>maxW){
          if(noHead.test(ch)&&current.length>2){
            const tail=current.slice(-1);
            result.push(current.slice(0,-1));
            current=tail+ch;
          }else{
            result.push(current);current=ch;
          }
        }else current+=ch;
      }
      if(current)result.push(current);
      return result;
    }
    function wrapTokens(tokens,sep,maxW,size,weight=500,family=face){
      const result=[];
      let current="";
      for(const tok of tokens){
        const candidate=current?current+sep+tok:tok;
        if(current&&measure(candidate,size,weight,family)>maxW){result.push(current);current=tok;}
        else current=candidate;
      }
      if(current)result.push(current);
      return result;
    }
    function block(lines,x,top,w,size,leading,color,weight=600,align="left",family=face,shadow=null){
      lines.forEach((v,n)=>text(v,x,top+(n+.5)*leading,w,size,color,weight,align,family,shadow));
    }
    function art(key,x,y,w,h){
      const img=photo(key);
      if(!img)return false;
      const scale=Math.min(w/img.naturalWidth,h/img.naturalHeight);
      const dw=img.naturalWidth*scale, dh=img.naturalHeight*scale;
      paint.push(()=>c.drawImage(img,x+(w-dw)/2,y+(h-dh)/2,dw,dh));
      return true;
    }
    // 章节专属趣味称号印章胶囊
    function stampPill(label,x,y,maxW,bg,border,fg,size=20,align="left"){
      const txt="◆ "+str(label);
      if(!str(label))return 0;
      const n=fitSize(txt,maxW-26,size,700,face,14);
      const tw=measure(txt,n,700,face);
      const pw=Math.min(maxW,tw+28),ph=n+16;
      const px=align==="right"?x+maxW-pw:align==="center"?x+(maxW-pw)/2:x;
      rect(px,y,pw,ph,bg);
      if(border)strokeRect(px,y,pw,ph,border,1.5);
      text(txt,px+12,y+ph/2,pw-24,n,fg,700,"center");
      return ph;
    }

    // 预提炼共享业务数据切片（5 套独立排版消费完全一致的真实统计，不丢不造任何一项！）
    const serverLabel=jp?"日服":"国服";
    const annivLabel=(jp?"日服十一周年":"国服十周年")+"  ·  御主生涯纪念";
    const heroTitle=badge||secBadges.tenure;
    const subHonor=secBadges.tenure!==heroTitle?secBadges.tenure:secBadges.archive;
    const stampPrefix=jp?"banner-jp-image-":"banner-image-";
    const yearStr=num(s.year)?String(s.year)+" 年":"今年";
    const headerTag=serverLabel+(data.as_of?"   /   "+day(data.as_of):"")+(data.demo&&!data.local_preview?"   ·   演示数据":"");
    const ownedText=collection?fmt(collection.owned_types)+(num(collection.released_types)?" / "+fmt(collection.released_types):""):"";
    const collectRatio=collection?.released_types>0&&num(collection.owned_types)?collection.owned_types/collection.released_types:null;
    const rarityRows=rows(collection?.by_rarity)
      .filter(item=>item&&num(item.rarity)&&(num(item.owned)||num(item.released)))
      .sort((a,b)=>b.rarity-a.rarity)
      .map(item=>{
        const owned=num(item.owned)?item.owned:0;
        const released=num(item.released)?item.released:0;
        const miss=released>0?Math.max(0,released-owned):null;
        return {rarity:item.rarity,label:item.rarity+"★",owned,released,miss};
      });
    const marks=[
      ["五宝",r.np5],["五星五宝",r.ssr_np5],["120 级",r.level120],["八技能全满",r.max8]
    ].filter(([,v])=>num(v));
    const hasCollection=Boolean(collection||marks.length||favorites.length);

    const poolsAll=rows(s.top).slice(0,3),poolsYear=rows(s.year_top).slice(0,3),bags=rows(s.recent_bags);
    const ssrAfter=pullsAllowed&&num(s.ssr_after)?s.ssr_after:null;
    const ssrBefore=pullsAllowed&&num(s.ssr_before)?s.ssr_before:null;
    const ssrTotal=ssrBefore!=null?ssrBefore:ssrAfter;
    const ssrSummary=ssrBefore!=null&&ssrAfter!=null&&ssrBefore!==ssrAfter
      ?fmt(ssrBefore)+" 五星（扣保底 "+fmt(ssrAfter)+" 五星）"
      :ssrTotal!=null?fmt(ssrTotal)+" 五星":"";
    const hasSummon=Boolean(poolsAll.length||poolsYear.length||bags.length||[s.rate_after,s.rate_before,s.bags].some(num)||(pullsAllowed&&[s.pulls,s.ssr_before,s.ssr_after].some(num)));
    const luckNotes=[];
    if(beatText){
      luckNotes.push(beatText);
    }
    if(luckGrade&&luckMeta[luckGrade]){
      luckNotes.push(luckMeta[luckGrade][1]);
    }else if(s.grade_reason==="few_pulls"){
      luckNotes.push("有效抽数满 1,000 抽后自动解锁正式幸运评级。");
    }

    const resList=[
      ["grail",7999,"圣杯"],["crystal",6999,"传承结晶"],["lantern",1000,"梦火"],
      ...(jp?[["great_lantern",1001,"大梦火"]]:[]),["unregistered_spirit",17,"无记名灵基"]
    ].map(([key,n,label])=>{
      const v=rows(data.resources).find(item=>item.resource===key);
      return v&&(num(v.represented_total)||num(v.current_inventory)||num(v.represented_consumed)||num(v.exchange_count))?[key,n,label,v]:null;
    }).filter(Boolean);
    function resTotal(v){
      if(num(v?.represented_total))return v.represented_total;
      if(num(v?.represented_consumed)&&num(v?.current_inventory))return v.represented_consumed+v.current_inventory;
      return null;
    }
    function resDetail(key,v){
      const left=num(v?.current_inventory)?"余 "+fmt(v.current_inventory):"";
      if(key==="unregistered_spirit"&&num(v?.exchange_count)){
        return ["换 "+fmt(v.exchange_count)+" 次",left].filter(Boolean).join(" · ");
      }
      const used=num(v?.represented_consumed)?"用 "+fmt(v.represented_consumed):"";
      return [used,left].filter(Boolean).join(" · ")||"—";
    }
    const matGroups=[
      [rows(cost.gold).filter(m=>m&&id(m.id)&&num(m.count)).slice(0,3),"金素材","#a16a10","gold"],
      [rows(cost.silver).filter(m=>m&&id(m.id)&&num(m.count)).slice(0,3),"银素材","#4c6782","silver"],
      [rows(cost.bronze).filter(m=>m&&id(m.id)&&num(m.count)).slice(0,3),"铜素材","#944d28","bronze"],
    ].filter(([list])=>list.length>0);
    const matLeaders=matGroups.map(([list,label,fg])=>[list[0],label,fg]);
    const hasWorkshop=Boolean(num(cost.qp)||num(data.qp)||resList.length||matGroups.length);

    const supportDecks=supportsAllowed?rows(data.supports).slice(0,2):[];
    const grandSupports=supportsAllowed?rows(data.grand_supports).slice(0,9):[];
    const gpImg=supportsAllowed&&options.grandPanelImage?options.grandPanelImage:null;
    const gpW=gpImg?(gpImg.naturalWidth||gpImg.width||0):0,gpH=gpImg?(gpImg.naturalHeight||gpImg.height||0):0;
    const grandPanel=gpImg&&gpImg.complete!==false&&gpW>0&&gpH>0?gpImg:null;
    const hasSupports=supportDecks.length>0||grandSupports.length>0||Boolean(grandPanel);

    const bondYears=rows(album?.by_acquired_year);
    const bondShown=memories.length>1?[memories[0],memories.at(-1)]:memories.slice(0,1);
    const hasBond=Boolean(album||memories.length||num(r.bond15)||(jp&&num(r.bond16)));

    const questRows=[["常驻关卡","permanent_free"],["活动关卡","event_free"],["讨伐战","repeat_raid"]]
      .map(([label,key])=>[label,rows(data.quests?.[key])[0]]).filter(([,v])=>v&&num(v.count));
    const raid=data.finale_raid;
    const hasRaid=Boolean(raid&&num(raid.total)&&raid.total>0);
    const grandDuel=data.grand_duel;
    const hasGrandDuel=Boolean(grandDuel&&num(grandDuel.total)&&grandDuel.total>0);
    const hasBattle=questRows.length>0||hasRaid||hasGrandDuel;

    const unlockedHonors=options.showSeals!==false?allHonors(data,{pulls:pullsAllowed,peer:options.peer}).slice(0,6):[];

    function poolRankLabel(p,j){
      const label=(p.tied?"并列":"")+"第 "+fmt(p.rank||j+1)+" 名";
      return pullsAllowed&&num(p.pulls)?label+" · "+fmt(p.pulls)+" 抽":label;
    }

    // 通用助战编成模块（随每套主题适配明暗配色，保证清晰无交叠）
    function drawSupportsBlock(y,theme){
      if(!hasSupports)return y;
      const L=theme.left,R=theme.right,W=R-L;
      y=theme.header("助战编成","SUPPORT LINEUP",secBadges.supports,y,"class-1001");
      for(const deck of supportDecks){
        const kindLabel=deck.kind==="event"?"活动助战":"普通助战";
        text(kindLabel+"  ·  编组 "+pad(deck.index||1),L,y+18,W,26,theme.accent,700,"left",serif);
        y+=44;
        const slots=rows(deck.slots).slice(0,9);
        const cols=3,gap=14,cell=(W-gap*(cols-1))/cols,cardH=184;
        for(let j=0;j<slots.length;j++){
          const slot=slots[j];
          const x=L+(j%cols)*(cell+gap),v=y+Math.floor(j/cols)*(cardH+gap);
          rect(x,v,cell,cardH,theme.cardBg);
          if(theme.cardBorder)strokeRect(x,v,cell,cardH,theme.cardBorder,1.2);
          const cid=supportClassIds[slot.position]||1002;
          art("class-"+cid,x+10,v+8,28,28);
          text(supportNames[slot.position]||"SLOT",x+44,v+22,120,17,theme.muted,700);
          if(slot.grand)text("冠位",x+cell-66,v+22,56,17,theme.gold,750,"right");
          line(x+10,v+40,x+cell-10,v+40,theme.rule,1);
          if(slot.state!=="ready"){
            text(slot.state==="empty"?"空位":"未提供",x+10,v+112,cell-20,21,theme.muted,500,"center");
            continue;
          }
          const svtPic=id(slot.servant_id)&&art("status-"+slot.servant_id,x+10,v+50,68,68);
          const sx=x+(svtPic?86:12),sw=cell-(svtPic?96:24);
          text(slot.name||"从者",sx,v+58,sw,19,theme.ink,700);
          const skills=Array.isArray(slot.skill_levels)?slot.skill_levels.join("/"):"—";
          const appends=Array.isArray(slot.append_levels)
            ?slot.append_levels.map(lv=>num(lv)&&lv>0?String(lv):"-").join("/")
            :"—";
          text("Lv."+fmt(slot.level)+" · 宝具"+fmt(slot.np_level),sx,v+82,sw,16.5,theme.accent,650);
          text("主动 "+skills,sx,v+104,sw,15.5,theme.muted,550);
          text("被动 "+appends,sx,v+124,sw,15.5,theme.muted,550);
          const ce=slot.craft_essence;
          if(ce&&id(ce.id)){
            const cePic=art("ce-"+ce.id,x+10,v+144,32,32);
            const lb=ce.limit_break>=4?"满破":"破"+fmt(ce.limit_break);
            text((str(ce.name)||"礼装")+" · "+lb,x+(cePic?48:12),v+160,cell-(cePic?58:22),15.5,theme.muted,550);
          }else{
            text("未装备礼装",x+12,v+160,cell-24,15.5,theme.muted,450);
          }
        }
        y+=Math.ceil(slots.length/cols)*(cardH+gap)+16;
      }
      if(grandPanel){
        const isJP11=gpW>1300;
        text("冠位助战  ·  专用三礼装配置",L,y+18,W-240,26,theme.gold,700,"left",serif);
        text(isJP11?"GRAND FORMATION · 11 SLOTS":"GRAND FORMATION · 9 SLOTS",R-250,y+20,250,15,theme.muted,700,"right");
        y+=44;
        const pW=W,pH=Math.round(pW*gpH/gpW);
        const py=y;
        paint.push(()=>{
          c.drawImage(grandPanel,L,py,pW,pH);
        });
        text("注：是否作为可借助战以游戏当前开放与摆放规则为准；冠位星图不代表普通关卡生效。",L,y+pH+18,W,15,theme.muted,500,"center");
        y+=pH+38;
      }else if(grandSupports.length){
        text("冠位编成  ·  专用礼装",L,y+18,W,26,theme.gold,700,"left",serif);
        y+=44;
        const cols=Math.min(3,grandSupports.length),gap=14,cell=(W-gap*(cols-1))/cols,cardH=172;
        for(let j=0;j<grandSupports.length;j++){
          const g=grandSupports[j];
          const x=L+(j%cols)*(cell+gap),v=y+Math.floor(j/cols)*(cardH+gap);
          rect(x,v,cell,cardH,theme.grandBg);
          rect(x,v,cell,4,theme.gold);
          const gcid=supportClassIds[g.position]||1002;
          art("class-"+gcid,x+10,v+10,28,28);
          text("GRAND · 冠位",x+44,v+24,cell-56,17,theme.gold,750);
          const gPic=id(g.servant_id)&&art("status-"+g.servant_id,x+10,v+46,66,66);
          const gx=x+(gPic?84:12),gw=cell-(gPic?94:24);
          text(g.name||"冠位从者",gx,v+60,gw,20,theme.grandInk,700);
          const gSkills=Array.isArray(g.skill_levels)?g.skill_levels.join("/"):"—";
          text("Lv."+fmt(g.level)+" · 宝具"+fmt(g.np_level),gx,v+86,gw,17,theme.gold,650);
          text("技能 "+gSkills,gx,v+106,gw,16,theme.grandSub,550);
          const ces=rows(g.craft_essences).slice(0,3);
          ces.forEach((ce,ci)=>{
            const cx=x+12+ci*52;
            if(ce&&id(ce.id))art("ce-"+ce.id,cx,v+122,40,40);
            else rect(cx,v+122,40,40,"#ffffff18");
          });
        }
        y+=Math.ceil(grandSupports.length/cols)*(cardH+gap)+16;
      }
      return y+14;
    }

    // 通用底部留念、印记与版权收尾（适配不同风格明暗）
    function drawFooterBlock(y,theme){
      const L=theme.left,R=theme.right,W=R-L;
      const start=y;
      const bgIdx=paint.length;
      y+=36;
      if(remembrances.length){
        text("想记住的事",L,y+16,W,26,theme.gold,700,"left",serif);
        y+=44;
        for(const fact of remembrances){
          const lines=wrap(fact,W-30,22,550);
          diamond(L+8,y+16,5,theme.gold);
          block(lines,L+26,y,W-30,22,32,theme.ink,550);
          y+=lines.length*32+10;
        }
        y+=8;
      }
      if(unlockedHonors.length>=2){
        text("解锁的御主印记",L,y+14,W,24,theme.gold,700,"left",serif);
        y+=38;
        const cols=3,gap=12,cell=(W-gap*(cols-1))/cols,pillH=44;
        unlockedHonors.forEach((h,idx)=>{
          const x=L+(idx%cols)*(cell+gap),v=y+Math.floor(idx/cols)*(pillH+10);
          rect(x,v,cell,pillH,theme.sealBg);
          strokeRect(x,v,cell,pillH,theme.sealBorder,1.2);
          text(h.name,x+8,v+pillH/2,cell-16,19,theme.gold,650,"center",serif);
        });
        y+=Math.ceil(unlockedHonors.length/cols)*(pillH+10)+14;
      }
      if(answer){
        const lines=wrap("“"+answer+"”",W-20,30,650,serif);
        block(lines,L+10,y+4,W-20,30,44,theme.quoteColor,650,"center",serif);
        y+=lines.length*44+22;
      }
      line(L,y,R,y,theme.rule,1.2);
      text("御主自制纪念册   ·   非官方作品   ·   素材版权归原权利人所有",L,y+34,W,19,theme.sub,450,"center");
      y+=64;
      const footEnd=y;
      paint.splice(bgIdx,0,()=>{c.fillStyle=theme.bg;c.fillRect(0,start,width,footEnd-start);});
      return y;
    }

    // =========================================================================
    // 布局 1：chaldea — 《迦勒底星海典藏画卷》（AAA 全幅 FGO 原画融景 + 毛笔烫金艺术字 + 实景卡背 + 原版三宝箱）
    // 彻底告别 CSS 平涂方块！每一幕均由真实 FGO 场景原画无缝过渡，全卷统一暗海鎏金典藏绘卷美学
    // =========================================================================
    function layoutChaldea(){
      const L=54,R=1026,W=R-L,CX=width/2;
      const deepBg="#061126",ink="#f4f8ff",sub="#c1daf5",gold="#f6d27e",ice="#86d4ff";
      const pageBgIdx=paint.length;
      let y=0;

      // ---- ACT 0：全幅迦勒底管制室封面（chaldea.webp + 360°星门法阵 + 三张扇形实体卡背 + 毛笔烫金大题字）----
      const nameLines=nameAllowed&&nickname?wrap(nickname,470,38,400,serif):[];
      const heroH=604+nameLines.length*48;
      sceneBand("chaldea",0,0,width,heroH,{alpha:0.86,tint:"rgba(5,16,38,0.44)",fadeTop:0,fadeBottom:150,focusY:0.35});
      sceneOverlay("gate",804,heroH*0.44,540,540,0.42,"screen");
      sceneOverlay("stars",CX,heroH*0.45,1040,heroH,0.42,"screen");
      // 左侧压暗渐变保证毛笔烫金字极高辨识度
      rect(0,0,610,heroH,gradient(0,0,610,0,"rgba(4,12,30,0.88)","rgba(6,18,44,0.58)","rgba(6,18,44,0)"));

      // 右侧：三张真实 FGO 职阶实体卡背扇形展开 + 中意从者立绘 + 星芒高光
      radialGlow(796,heroH*0.48,230,"rgba(246,210,126,0.34)");
      drawFannedCards(796,heroH*0.50,248,376);
      if(portraitKey)art(portraitKey,604,54,394,heroH-120);
      sceneOverlay("star",948,108,88,88,0.88,"screen");
      sceneOverlay("spark",638,heroH-148,120,120,0.68,"screen");

      // 左侧：顶标 + 玩家专属核心称号超大毛笔烫金主标题 + 区服周年副标
      text(headerTag,L,46,520,20,"#bfe1ff",550,"left",serif);
      line(L,68,L+360,68,gradient(L,0,L+360,0,gold,"rgba(246,210,126,0)"),1.6);
      calligraphyArt(heroTitle,L,154,510,82,{align:"left",wings:false});
      text(annivLabel,L,226,480,22,"#f2d590",600,"left",serif);
      if(nameLines.length){
        block(nameLines,L,274,470,38,48,"#fff5d6",400,"left",serif,{color:"rgba(0,10,28,0.85)",blur:10,oy:2});
      }
      const afterName=284+nameLines.length*48;
      if(num(a.tenure_days)){
        text("与你同行的第",L,afterName+22,260,23,sub,500,"left",serif);
        calligraphyArt(fmt(a.tenure_days)+" 天",L,afterName+84,460,76,{align:"left",family:displayNum,skew:false,weight:700});
      }
      // 副称号印记（避免与封面主称号重复）
      carvedSeal(subHonor,L,heroH-128,460,"left",23);
      y=heroH-42;

      // 封面底部星辉时间轴（悬浮透景，绝无死黑切条）
      const timeline=[
        ["成为御主的那天",day(a.created_day)],
        ["累计登录",num(a.total_login_days)?fmt(a.total_login_days)+" 天":""],
        ["连续登录",num(a.consecutive_login_days)?fmt(a.consecutive_login_days)+" 天":""],
        ["好友 ID",friendCode],
      ].filter(([,v])=>v);
      if(timeline.length){
        ornatePanel(L,y,W,118,{bg:"rgba(7,19,44,0.82)",topBar:true});
        const cell=(W-244)/timeline.length;
        timeline.forEach(([k,v],idx)=>{
          const x=L+14+idx*cell;
          if(idx)line(x,y+24,x,y+94,"rgba(246,210,126,0.32)",1.2);
          text(v,x+8,y+44,cell-16,32,"#fff4d4",700,"center",displayNum,{color:"rgba(246,210,126,0.3)",blur:8,oy:1});
          text(k,x+8,y+84,cell-16,20,sub,400,"center",serif);
        });
        const timeSeal=secBadges.tenure!==subHonor&&secBadges.tenure!==heroTitle?secBadges.tenure:secBadges.archive!==subHonor&&secBadges.archive!==heroTitle?secBadges.archive:secBadges.luck;
        carvedSeal(timeSeal,R-232,y+36,218,"center",19);
        y+=142;
      }

      // 统一卷首烫金毛笔大艺术字章节头（居中毛笔烫金 + 左右 FGO 棱翼星芒 + 雕刻称号印章）
      let actNo=0;
      const scrollChapter=(title,eng,honorText,yPos)=>{
        const roman=["Ⅰ","Ⅱ","Ⅲ","Ⅳ","Ⅴ","Ⅵ","Ⅶ"][actNo++]||pad(actNo);
        text("ACT "+roman+"   ·   "+eng,L,yPos+16,W,19,"#d8b878",600,"center",displayNum);
        calligraphyArt(title,L,yPos+72,W,66,{align:"center",wings:true});
        if(honorText){
          carvedSeal(honorText,CX-210,yPos+118,420,"center",21);
          return yPos+180;
        }
        return yPos+128;
      };

      // ---- ACT Ⅰ：灵基图鉴（sky.webp 星穹底画 + 雕花圣图画框 + 发光星环收集率 + 9 职阶浮空金徽）----
      if(hasCollection){
        const start=y,bgIdx=paint.length;
        y=scrollChapter("灵基图鉴","SPIRIT ORIGIN ARCHIVE",secBadges.archive,y+24);
        const leftW=352,rightX=L+leftW+24,rightW=R-rightX;
        let ly=y,ry=y;
        // 左：雕花 FGO 圣图竖框（中意从者）
        if(favorites.length){
          const f=favorites[0];
          const cardH=530;
          ornatePanel(L,ly,leftW,cardH,{bg:"rgba(6,18,42,0.78)",topBar:true});
          sceneOverlay("gallery-a-olga",L+leftW/2,ly+210,270,380,0.16,"screen");
          radialGlow(L+leftW/2,ly+190,150,"rgba(246,210,126,0.28)");
          const fFlags=[];
          if(f.roles?.includes("favorite"))fFlags.push("中意从者");
          if(f.grand)fFlags.push("冠位指定");
          text(fFlags.join("  ·  "),L+16,ly+30,leftW-32,20,gold,600,"center",serif);
          art(portraitKey,L+20,ly+52,leftW-40,308);
          line(L+34,ly+368,L+leftW-34,ly+368,gradient(L+34,0,L+leftW-34,0,"rgba(246,210,126,0)",gold,"rgba(246,210,126,0)"),1.5);
          const fNames=wrap(f.name||"从者",leftW-36,28,400,serif).slice(0,2);
          block(fNames,L+18,ly+376,leftW-36,28,36,"#fff9e8",400,"center",serif);
          text("Lv. "+fmt(f.level)+"  ·  宝具 "+fmt(f.np_level),L+16,ly+474,leftW-32,22,ice,600,"center");
          text("羁绊 "+fmt(f.bond_level)+(num(f.bond_cap)?" / "+fmt(f.bond_cap):""),L+16,ly+504,leftW-32,20,gold,600,"center");
          ly+=cardH+16;
        }
        // 右：发光星环收集率 + 九职阶浮空星徽阵（彻底去除平涂白框！）
        if(collection){
          ornatePanel(rightX,ry,rightW,164,{bg:"rgba(7,21,48,0.74)"});
          // 发光圆环进度表
          const gx=rightX+88,gy=ry+82;
          ring(gx,gy,60,"rgba(134,212,255,0.22)",6);
          if(collectRatio!=null)arcGauge(gx,gy,60,collectRatio,gold,6.5);
          text(collectRatio!=null?(collectRatio*100).toFixed(2)+"%":"—",gx-54,gy,108,24,"#fff6d8",700,"center",displayNum);
          text("灵基收集率",rightX+172,ry+38,240,21,sub,400,"left",serif);
          text(ownedText,rightX+172,ry+84,260,44,"#ffffff",700,"left",displayNum,{color:"rgba(246,210,126,0.35)",blur:10,oy:2});
          if(num(collection.owned_ssr_types)){
            line(R-160,ry+24,R-160,ry+140,"rgba(246,210,126,0.32)",1.2);
            text(fmt(collection.owned_ssr_types)+" 位",R-150,ry+64,136,38,gold,700,"center",displayNum);
            text("五星从者",R-150,ry+110,136,20,sub,400,"center",serif);
          }
          ry+=180;
          if(collection.by_class){
            const cGap=12,cW=(rightW-cGap*2)/3,cH=104;
            classes.forEach(([field,cid,label],idx)=>{
              const cx=rightX+(idx%3)*(cW+cGap),cy=ry+Math.floor(idx/3)*(cH+cGap);
              rect(cx,cy,cW,cH,"rgba(10,28,62,0.62)");
              strokeRect(cx,cy,cW,cH,"rgba(246,210,126,0.34)",1.2);
              radialGlow(cx+44,cy+52,42,"rgba(246,210,126,0.22)");
              art("class-"+cid,cx+12,cy+20,64,64);
              const n=collection.by_class[field]??(data.collection_complete?0:null);
              text(label,cx+84,cy+36,cW-92,21,sub,400,"left",serif);
              text(fmt(n),cx+84,cy+72,cW-92,34,"#fff5d8",700,"left",displayNum);
            });
            ry+=3*(cH+cGap)+4;
          }
        }
        y=Math.max(ly,ry)+10;
        if(rarityRows.length){
          ornatePanel(L,y,W,96,{bg:"rgba(8,22,50,0.74)"});
          const cell=W/rarityRows.length;
          rarityRows.forEach((rr,idx)=>{
            const x=L+idx*cell;
            if(idx)line(x,y+16,x,y+80,"rgba(134,212,255,0.22)",1);
            text(rr.label,x+4,y+22,cell-8,18,gold,750,"center",displayNum);
            const cntTxt=rr.released>0?fmt(rr.owned)+" / "+fmt(rr.released):fmt(rr.owned);
            text(cntTxt,x+4,y+50,cell-8,22,"#ffffff",750,"center",displayNum);
            const missTxt=rr.miss===0?"全齐":rr.miss>0?"缺 "+fmt(rr.miss):"已持有";
            text(missTxt,x+4,y+76,cell-8,16,rr.miss===0?"#9ef0be":"#ffcf8c",650,"center");
          });
          y+=112;
        }
        if(marks.length){
          ornatePanel(L,y,W,104,{bg:"rgba(8,22,50,0.78)"});
          const cell=W/marks.length;
          marks.forEach(([k,v],idx)=>{
            const x=L+idx*cell;
            if(idx)line(x,y+20,x,y+84,"rgba(246,210,126,0.28)",1.2);
            text(fmt(v),x+6,y+38,cell-12,36,gold,700,"center",displayNum);
            text(k,x+6,y+78,cell-12,19,sub,400,"center",serif);
          });
          y+=124;
        }
        const act1End=y+20;
        paint.splice(bgIdx,0,()=>{}); // 占位确保序列
        // 将实景底画插入本幕最底层
        const skyStart=start,skyEnd=act1End;
        const skyImg=scenePic("sky");
        const starImg=scenePic("stars");
        paint.splice(bgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(0,skyStart,width,skyEnd-skyStart);c.clip();
          if(skyImg){
            c.globalAlpha=0.52;
            const sc=Math.max(width/skyImg.naturalWidth,(skyEnd-skyStart)/skyImg.naturalHeight);
            c.drawImage(skyImg,(width-skyImg.naturalWidth*sc)/2,skyStart+(skyEnd-skyStart-skyImg.naturalHeight*sc)*0.4,skyImg.naturalWidth*sc,skyImg.naturalHeight*sc);
          }
          if(starImg){
            c.globalCompositeOperation="screen";c.globalAlpha=0.34;
            c.drawImage(starImg,0,skyStart,width,Math.min(width,skyEnd-skyStart));
          }
          c.restore();
          c.fillStyle="rgba(6,16,38,0.48)";c.fillRect(0,skyStart,width,skyEnd-skyStart);
          const gt=c.createLinearGradient(0,skyStart,0,skyStart+96);gt.addColorStop(0,deepBg);gt.addColorStop(1,"rgba(6,17,38,0)");
          c.fillStyle=gt;c.fillRect(0,skyStart,width,96);
          const gb=c.createLinearGradient(0,skyEnd-110,0,skyEnd);gb.addColorStop(0,"rgba(6,17,38,0)");gb.addColorStop(1,deepBg);
          c.fillStyle=gb;c.fillRect(0,skyEnd-110,width,110);
        });
        y=act1End;
      }

      // ---- ACT Ⅱ：圣晶石召唤与御主幸运（summon.webp 召唤室 + fortune-sea.webp 命运星海 + gate.webp 星盘）----
      if(hasSummon){
        const start=y,bgIdx=paint.length;
        y=scrollChapter("圣晶石召唤","SAINT QUARTZ SUMMONING",secBadges.summon,y+24);
        if(luckGrade||num(s.rate_before)||num(s.rate_after)||ssrTotal!=null){
          const boxH=ssrTotal!=null?234:208;
          ornatePanel(L,y,W,boxH,{bg:"rgba(9,19,48,0.80)",topBar:true});
          sceneOverlay("gate",L+124,y+boxH/2,196,196,0.52,"screen");
          radialGlow(L+124,y+boxH/2,102,"rgba(104,186,255,0.22)");
          radialGlow(L+124,y+boxH/2,98,"rgba(246,210,126,0.38)");
          ring(L+124,y+boxH/2,70,gold,3,"rgba(7,16,40,0.84)");
          ring(L+124,y+boxH/2,60,"rgba(255,244,196,0.5)",1.2);
          text("幸运",L+64,y+boxH/2-28,120,20,ice,600,"center",serif);
          calligraphyArt(luckGrade||"待启",L+64,y+boxH/2+18,120,luckGrade?52:28,{align:"center",family:displayNum,skew:false,weight:700});

          if(ssrTotal!=null){
            // 正中绝对视觉 C 位：超大烫金双出率（扣除福袋保底后 & 含福袋保底），全相对 L 对齐不压竖线
            radialGlow(L+446,y+118,124,"rgba(255,208,96,0.28)");
            calligraphyArt(secBadges.luck,L+224,y+38,432,34,{align:"left",wings:false});
            calligraphyArt(percent(s.rate_after),L+224,y+108,210,50,{align:"center",family:displayNum,skew:false,weight:850});
            text("扣除福袋保底后",L+224,y+154,210,18,"#ffefc2",600,"center",serif);
            line(L+446,y+74,L+446,y+168,"rgba(246,210,126,0.34)",1.2);
            text(percent(s.rate_before),L+458,y+108,196,44,gold,850,"center",displayNum,{color:"rgba(246,210,126,0.32)",blur:8,oy:2});
            text("含福袋保底",L+458,y+154,196,18,sub,550,"center",serif);
            text("五星从者综合出货率",L+224,y+198,430,17,"rgba(214,232,255,0.78)",500,"center",serif);

            // 右栏：累计获得五星数量与扣保底数
            const rDiv=L+672,rBoxX=rDiv+14,rBoxW=R-rBoxX-14;
            line(rDiv,y+24,rDiv,y+boxH-24,"rgba(246,210,126,0.34)",1.4);
            text(fmt(ssrTotal)+" 五星",rBoxX,y+74,rBoxW,40,"#ffffff",850,"center",displayNum,{color:"rgba(134,212,255,0.35)",blur:10,oy:2});
            text("累计抽到五星",rBoxX,y+114,rBoxW,18,sub,500,"center",serif);
            if(ssrAfter!=null&&ssrAfter!==ssrTotal){
              line(rBoxX+24,y+136,R-38,y+136,"rgba(134,212,255,0.22)",1);
              text(fmt(ssrAfter)+" 五星",rBoxX,y+168,rBoxW,30,"#ffefc2",750,"center",displayNum);
              text("扣除福袋保底后",rBoxX,y+202,rBoxW,17,sub,450,"center",serif);
            }
          }else{
            calligraphyArt(secBadges.luck,L+244,y+52,410,42,{align:"left",wings:false});
            text(percent(s.rate_after),L+244,y+122,360,58,"#ffffff",700,"left",displayNum,{color:"rgba(134,212,255,0.4)",blur:12,oy:2});
            text("扣除福袋保底后",L+244,y+172,410,20,sub,400,"left",serif);
            line(688,y+28,688,y+boxH-28,"rgba(246,210,126,0.32)",1.4);
            art("item-2",812,y+20,46,46);
            text(percent(s.rate_before),704,y+108,296,46,gold,700,"center",displayNum);
            text("含福袋保底",704,y+158,296,20,sub,400,"center",serif);
          }
          y+=boxH+18;

          if(luckNotes.length){
            const nl=wrap(luckNotes.join("  ·  "),W-24,22,400,bodySerif);
            block(nl,L+12,y,W-24,22,34,"#eaf4ff",400,"center",bodySerif);
            y+=nl.length*34+18;
          }
        }
        if(pullsAllowed&&[s.pulls,s.year_pulls,s.friend_pulls].some(num)){
          const pItems=[
            ...(num(s.pulls)?[["累计圣晶石召唤",fmt(s.pulls)+" 抽"]]:[]),
            ...(num(s.year_pulls)?[[yearStr+"至少",fmt(s.year_pulls)+" 抽"]]:[]),
            ...(num(s.friend_pulls)?[["友情召唤",fmt(s.friend_pulls)+" 抽"]]:[]),
          ];
          ornatePanel(L,y,W,104,{bg:"rgba(8,20,48,0.74)"});
          const cell=W/pItems.length;
          pItems.forEach(([k,v],idx)=>{
            const x=L+idx*cell;
            if(idx)line(x,y+20,x,y+84,"rgba(134,212,255,0.28)",1.2);
            text(v,x+8,y+38,cell-16,38,gold,700,"center",displayNum);
            text(k,x+8,y+78,cell-16,20,sub,400,"center",serif);
          });
          y+=120;
          const xNotes=[];
          if(s.cross_year_pulls>0)xNotes.push("跨年卡池 "+fmt(s.cross_year_pulls)+" 抽");
          if(s.unknown_pulls>0)xNotes.push("年份不明 "+fmt(s.unknown_pulls)+" 抽");
          if(xNotes.length){text(xNotes.join("、")+"，没有算进单年抽数。",L,y+12,W,20,"#b5d6f5",400,"center");y+=40;}
        }
        if(num(s.bags)){
          ornatePanel(L,y,W,108,{bg:"rgba(26,18,46,0.84)",topBar:true});
          radialGlow(L+62,y+54,62,"rgba(246,210,126,0.34)");
          art("item-4001",L+28,y+22,64,64);
          text(fmt(s.bags)+" 个福袋",L+110,y+40,390,46,gold,800,"left",displayNum,{color:"rgba(246,210,126,0.42)",blur:12,oy:2});
          text("累计开启庆典福袋池",L+112,y+82,390,19,"#d6e6fa",500,"left",serif);
          line(L+514,y+20,L+514,y+88,"rgba(246,210,126,0.36)",1.3);
          const bagRX=L+536,bagRW=W-556,lastBag=bags[0]?.name||"";
          if(num(s.year_bags)&&s.year_bags>0&&lastBag){
            text(yearStr+"至少 "+fmt(s.year_bags)+" 个",bagRX,y+38,bagRW,28,"#ffffff",750,"left",displayNum);
            text(wrap("最近 · "+lastBag,bagRW,18,500)[0]||"",bagRX,y+78,bagRW,18,"#ffe7a8",500,"left");
          }else if(num(s.year_bags)&&s.year_bags>0){
            text(fmt(s.year_bags)+" 个",bagRX,y+40,bagRW,36,"#ffffff",800,"center",displayNum);
            text(yearStr+"至少开启福袋",bagRX,y+80,bagRW,18,sub,500,"center",serif);
          }else if(lastBag){
            text("最近开启的福袋",bagRX,y+34,bagRW,17,sub,500,"left",serif);
            text(wrap(lastBag,bagRW,22,650)[0]||"",bagRX,y+72,bagRW,22,"#ffe7a8",650,"left",serif);
          }else{
            text("庆典祈愿的珍贵记忆",bagRX,y+54,bagRW,20,"#ffe7a8",500,"center",serif);
          }
          y+=124;
        }
        // 历年 TOP 3：主 1 大画框 + 副 2/3 并列
        if(poolsAll.length){
          text("◆  历年抽得最多的卡池",L,y+20,W,28,"#fff3d0",500,"left",serif);
          y+=48;
          const p0=poolsAll[0];
          const b0H=226;
          ornatePanel(L,y,W,b0H,{bg:"rgba(7,18,44,0.84)",topBar:true});
          const got0=id(p0.image_id)&&art(stampPrefix+p0.image_id,L+18,y+18,500,b0H-36);
          if(!got0)drawPoolFallback(L+18,y+18,500,b0H-36,96);
          text(poolRankLabel(p0,0),L+540,y+48,W-560,29,gold,700,"left",displayNum);
          const n0=wrap(p0.name||"未收录新卡池",W-560,26,400,serif).slice(0,3);
          block(n0,L+540,y+82,W-560,26,38,"#ffffff",400,"left",serif);
          y+=b0H+16;
          const rest=poolsAll.slice(1,3);
          if(rest.length){
            const gap=16,cw=(W-gap*(rest.length-1))/rest.length;
            const rNames=rest.map(p=>wrap(p.name||"未收录新卡池",cw-28,21,400,serif));
            const rH=196+Math.max(...rNames.map(a=>a.length))*30+14;
            rest.forEach((p,idx)=>{
              const x=L+idx*(cw+gap);
              ornatePanel(x,y,cw,rH,{bg:"rgba(8,20,46,0.78)"});
              const g=id(p.image_id)&&art(stampPrefix+p.image_id,x+14,y+14,cw-28,142);
              if(!g)drawPoolFallback(x+14,y+14,cw-28,142,80);
              text(poolRankLabel(p,idx+1),x+16,y+176,cw-32,22,gold,700,"left",displayNum);
              block(rNames[idx],x+16,y+196,cw-32,21,30,"#eff6ff",400,"left",serif);
            });
            y+=rH+22;
          }
        }
        // 当年 TOP 3：三格全息长廊
        if(poolsYear.length){
          text("◆  "+yearStr+"抽得最多的卡池",L,y+20,W,28,"#fff3d0",500,"left",serif);
          y+=48;
          const gap=14,cw=(W-gap*(poolsYear.length-1))/poolsYear.length;
          const yNames=poolsYear.map(p=>wrap(p.name||"未收录新卡池",cw-24,20,400,serif).slice(0,2));
          const yH=172+Math.max(...yNames.map(a=>a.length))*30;
          poolsYear.forEach((p,idx)=>{
            const x=L+idx*(cw+gap);
            ornatePanel(x,y,cw,yH,{bg:"rgba(7,17,42,0.82)",accent:ice,topBar:true});
            const g=id(p.image_id)&&art(stampPrefix+p.image_id,x+12,y+16,cw-24,112);
            if(!g)drawPoolFallback(x+12,y+16,cw-24,112,68);
            text(poolRankLabel(p,idx),x+14,y+148,cw-28,21,gold,700,"left",displayNum);
            block(yNames[idx],x+14,y+166,cw-28,20,30,"#eef6ff",400,"left",serif);
          });
          y+=yH+22;
        }
        const sumStart=start,sumEnd=y+20;
        const sumImg=scenePic("summon");
        const gImg=scenePic("gate");
        paint.splice(bgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(0,sumStart,width,sumEnd-sumStart);c.clip();
          if(sumImg){
            c.globalAlpha=0.62;
            const sc=Math.max(width/sumImg.naturalWidth,(sumEnd-sumStart)/sumImg.naturalHeight);
            c.drawImage(sumImg,(width-sumImg.naturalWidth*sc)/2,sumStart+(sumEnd-sumStart-sumImg.naturalHeight*sc)*0.28,sumImg.naturalWidth*sc,sumImg.naturalHeight*sc);
          }
          if(gImg){
            c.globalCompositeOperation="screen";c.globalAlpha=0.20;
            c.drawImage(gImg,CX-420,sumStart+40,840,840);
          }
          c.restore();
          c.fillStyle="rgba(6,14,36,0.52)";c.fillRect(0,sumStart,width,sumEnd-sumStart);
          const gt=c.createLinearGradient(0,sumStart,0,sumStart+110);gt.addColorStop(0,deepBg);gt.addColorStop(1,"rgba(6,17,38,0)");
          c.fillStyle=gt;c.fillRect(0,sumStart,width,110);
          const gb=c.createLinearGradient(0,sumEnd-110,0,sumEnd);gb.addColorStop(0,"rgba(6,17,38,0)");gb.addColorStop(1,deepBg);
          c.fillStyle=gb;c.fillRect(0,sumEnd-110,width,110);
        });
        y=sumEnd;
      }

      // ---- ACT Ⅲ：达·芬奇工房（atelier.webp + chalice-b.webp）与 原版三宝箱素材展台（vault.webp + treasure-gold/silver/bronze + 开箱金光！）----
      if(hasWorkshop){
        const start=y,bgIdx=paint.length;
        y=scrollChapter("达·芬奇工房","DA VINCI WORKSHOP",secBadges.workshop,y+24);
        if(num(cost.qp)||num(data.qp)){
          ornatePanel(L,y,W,132,{bg:"rgba(24,14,14,0.78)",topBar:true});
          art("item-1",L+26,y+30,72,72);
          if(num(cost.qp)){
            text("养成累计耗费估算",L+114,y+40,480,21,"#f2d6a6",400,"left",serif);
            calligraphyArt(fmt(cost.qp)+" QP",L+114,y+86,490,42,{align:"left",family:displayNum,skew:false,weight:700});
          }
          if(num(data.qp)){
            line(638,y+24,638,y+108,"rgba(246,210,126,0.34)",1.4);
            text("仓库现有",664,y+40,336,21,"#f2d6a6",400,"left",serif);
            text(fmt(data.qp)+" QP",664,y+86,336,34,"#fff6de",700,"left",displayNum);
          }
          y+=150;
        }
        // 圣杯/结晶/梦火 成长资源合计祭坛（大号烫金「合计」+ 下方已用/剩余清晰对照）
        if(resList.length){
          const rBoxH=258;
          ornatePanel(L,y,W,rBoxH,{bg:"rgba(20,13,18,0.82)",topBar:true});
          radialGlow(CX,y+rBoxH/2,240,"rgba(246,204,112,0.14)");
          text("成长资源合计  ·  PRECIOUS RESOURCES",L+24,y+24,W-48,16,gold,700,"center");
          line(L+40,y+42,R-40,y+42,"rgba(246,210,126,0.26)",1);
          const cell=W/resList.length;
          resList.forEach(([key,n,label,v],idx)=>{
            const x=L+idx*cell;
            if(idx)line(x,y+56,x,y+rBoxH-20,"rgba(246,210,126,0.26)",1.2);
            radialGlow(x+cell/2,y+90,46,"rgba(255,204,96,0.34)");
            art("item-"+n,x+cell/2-34,y+54,68,68);
            text(label,x+6,y+136,cell-12,20,"#fff6e2",650,"center",serif);
            const tot=resTotal(v);
            const mainTxt=tot!=null?"合计 "+fmt(tot):(key==="unregistered_spirit"&&num(v.exchange_count)?"兑换 "+fmt(v.exchange_count)+" 次":"已用 "+fmt(v.represented_consumed));
            calligraphyArt(mainTxt,x+6,y+178,cell-12,30,{align:"center",family:displayNum,skew:false,weight:900});
            text(resDetail(key,v),x+6,y+222,cell-12,17,"#e6d2b0",550,"center");
          });
          y+=rBoxH+24;
        }
        // 重头戏：仓库里的常客 — 游戏原版金/银/铜三只立体宝箱 + 第 1 名光柱悬浮 + 下方第 2、第 3 名齐列！
        if(matGroups.length){
          calligraphyArt("仓库里的常客",L,y+42,W,56,{align:"center",wings:true});
          carvedSeal(secBadges.materials,CX-190,y+86,380,"center",20);
          y+=144;
          const gap=18,cw=(W-gap*(matGroups.length-1))/matGroups.length;
          const titleLines=matGroups.map(([list])=>wrap(list[0].name,cw-28,24,500,bodySerif));
          const ownerLines=matGroups.map(([list])=>str(list[0].servant_name)?wrap(list[0].servant_name+" · "+fmt(list[0].servant_count)+" 个",cw-28,19,400,bodySerif):[]);
          const maxRunnerUps=Math.max(0,...matGroups.map(([list])=>Math.max(0,list.length-1)));
          const runnerRowH=74;
          const leadH=404+Math.max(...titleLines.map(a=>a.length))*32+Math.max(...ownerLines.map(a=>a.length))*26+24;
          const stageH=leadH+(maxRunnerUps>0?maxRunnerUps*runnerRowH+18:0);
          matGroups.forEach(([list,label,fg,kind],idx)=>{
            const m=list[0];
            const x=L+idx*(cw+gap);
            const accentCol=kind==="gold"?gold:kind==="silver"?ice:"#f0a068";
            ornatePanel(x,y,cw,stageH,{bg:"rgba(16,13,24,0.82)",accent:accentCol,topBar:true});
            // 顶部稀有度标牌
            text(label,x+12,y+28,cw-24,20,accentCol,600,"center",serif);
            // 原版 FGO【真 3D 铰链完全敞开态】宝箱 + 羽化无边开箱光柱！
            drawRealChest(kind,x+cw/2,y+336,0.62);
            // 第 1 名素材图标凌空悬浮在敞开箱口与羽化金光正中！
            radialGlow(x+cw/2,y+106,66,kind==="gold"?"rgba(255,212,96,0.44)":kind==="silver"?"rgba(166,222,255,0.38)":"rgba(255,162,92,0.36)");
            art("item-"+m.id,x+cw/2-44,y+62,88,88);
            // 第 1 名数量 + 素材名 + 头号消耗从者
            calligraphyArt(fmt(m.count)+" 个",x+10,y+378,cw-20,36,{align:"center",family:displayNum,foil:kind==="silver"?"silver":"gold",skew:false,weight:700});
            block(titleLines[idx],x+14,y+406,cw-28,24,32,"#fff7e4",500,"center",bodySerif);
            if(ownerLines[idx].length){
              const oy=y+414+titleLines[idx].length*32;
              line(x+32,oy-4,x+cw-32,oy-4,"rgba(246,210,126,0.28)",1);
              block(ownerLines[idx],x+14,oy+4,cw-28,19,26,"#d6c4a8",400,"center",bodySerif);
            }
            // 第 2 名、第 3 名紧随其后（图标 + 名称 + 总量 + 消耗最多从者）
            const runners=list.slice(1,3);
            if(runners.length){
              let ry=y+leadH+4;
              runners.forEach((rm,rj)=>{
                line(x+18,ry-6,x+cw-18,ry-6,"rgba(246,210,126,0.24)",1);
                art("item-"+rm.id,x+14,ry+8,48,48);
                const rankTag="0"+(rj+2);
                const rx=x+70,rw=cw-84;
                text(rankTag+" "+rm.name,rx,ry+20,rw-96,19,"#fff6e2",600,"left",bodySerif);
                text(fmt(rm.count)+" 个",rx+rw-92,ry+20,92,19,accentCol,700,"right",displayNum);
                if(str(rm.servant_name)){
                  text(rm.servant_name+" · "+fmt(rm.servant_count)+" 个",rx,ry+46,rw,16,"#cbb99e",400,"left",bodySerif);
                }
                ry+=runnerRowH;
              });
            }
          });
          y+=stageH+20;
        }
        const workStart=start,workEnd=y+20;
        const atImg=scenePic("atelier"),vaImg=scenePic("vault");
        paint.splice(bgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(0,workStart,width,workEnd-workStart);c.clip();
          const mid=workStart+Math.min(540,(workEnd-workStart)*0.48);
          if(atImg){
            c.globalAlpha=0.58;
            const sc=Math.max(width/atImg.naturalWidth,(mid-workStart+140)/atImg.naturalHeight);
            c.drawImage(atImg,(width-atImg.naturalWidth*sc)/2,workStart,atImg.naturalWidth*sc,atImg.naturalHeight*sc);
          }
          if(vaImg){
            c.globalAlpha=0.62;
            const vh=workEnd-mid+120;
            const sc=Math.max(width/vaImg.naturalWidth,vh/vaImg.naturalHeight);
            c.drawImage(vaImg,(width-vaImg.naturalWidth*sc)/2,mid-80,vaImg.naturalWidth*sc,vaImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(16,10,14,0.52)";c.fillRect(0,workStart,width,workEnd-workStart);
          const gt=c.createLinearGradient(0,workStart,0,workStart+110);gt.addColorStop(0,deepBg);gt.addColorStop(1,"rgba(6,17,38,0)");
          c.fillStyle=gt;c.fillRect(0,workStart,width,110);
          const gb=c.createLinearGradient(0,workEnd-110,0,workEnd);gb.addColorStop(0,"rgba(6,17,38,0)");gb.addColorStop(1,deepBg);
          c.fillStyle=gb;c.fillRect(0,workEnd-110,width,110);
        });
        y=workEnd;
      }

      // ---- 可选 ACT：助战编成（暗海鎏金盘，完美融入画卷美学）----
      y=drawSupportsBlock(y,{
        left:L,right:R,accent:ice,gold,ink:"#f4f8ff",muted:sub,rule:"rgba(246,210,126,0.28)",
        cardBg:"rgba(9,23,52,0.82)",cardBorder:"rgba(246,210,126,0.42)",
        grandBg:"rgba(28,15,24,0.88)",grandInk:"#fff6de",grandSub:"#e5cfad",
        header:(t,e,h,yp)=>scrollChapter(t,e,h,yp+20)
      });

      // ---- ACT Ⅳ：一路走来的羁绊（canopy.webp 羁绊记忆穹顶 + 雕花装裱双璧 + 星光年份长河）----
      if(hasBond){
        const start=y,bgIdx=paint.length;
        y=scrollChapter("一路走来的羁绊","BOND KEEPSAKES",secBadges.bond,y+24);
        const bTags=[];
        if(num(album?.currently_held_bond_ces))bTags.push("珍藏 "+fmt(album.currently_held_bond_ces)+" 张羁绊礼装");
        if(num(r.bond15))bTags.push("羁绊 15 级及以上 "+fmt(r.bond15)+" 位");
        if(jp&&num(r.bond16))bTags.push("羁绊 16 级及以上 "+fmt(r.bond16)+" 位");
        if(bTags.length){text(bTags.join("   ·   "),L,y+14,W,23,gold,500,"center",serif);y+=48;}
        const lw=472,rx=L+lw+24,rw=R-rx;
        let ly=y,ry=y;
        bondShown.forEach((m,idx)=>{
          const cardH=162;
          ornatePanel(L,ly,lw,cardH,{bg:"rgba(8,20,46,0.80)",topBar:true});
          radialGlow(L+76,ly+81,64,"rgba(246,210,126,0.26)");
          if(!art("ce-"+m.id,L+16,ly+20,120,120)){rect(L+16,ly+20,120,120,"rgba(20,42,84,0.7)");text("羁绊礼装",L+20,ly+80,112,18,sub,500,"center");}
          text(bondShown.length>1?(idx?"最近的一张":"最早的一张"):"珍藏的羁绊礼装",L+150,ly+32,lw-166,20,gold,600,"left",serif);
          const mn=wrap(m.name||"羁绊礼装",lw-166,23,400,serif).slice(0,2);
          block(mn,L+150,ly+54,lw-166,23,31,"#ffffff",400,"left",serif);
          text(str(m.servant_name)+"  ·  "+day(m.day),L+150,ly+134,lw-166,19,sub,400,"left",serif);
          ly+=cardH+16;
        });
        if(bondYears.length){
          const boxH=Math.max(340,bondYears.length*38+36);
          ornatePanel(rx,ry,rw,boxH,{bg:"rgba(8,20,46,0.74)"});
          const maxC=Math.max(1,...bondYears.map(v=>v.count||0));
          let by=ry+22;
          for(const item of bondYears){
            const barW=Math.max(14,(rw-176)*(item.count/maxC));
            text(String(item.year),rx+18,by+16,66,21,"#fff3d4",700,"left",displayNum);
            rect(rx+90,by+7,barW,18,gradient(rx+90,0,rx+90+barW,0,"#4ba4ff",gold));
            text(fmt(item.count)+" 张",rx+98+barW,by+16,76,19,sub,500);
            by+=38;
          }
          ry+=boxH+16;
        }
        y=Math.max(ly,ry)+16;
        const bondStart=start,bondEnd=y+18;
        const canImg=scenePic("grove");
        paint.splice(bgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(0,bondStart,width,bondEnd-bondStart);c.clip();
          if(canImg){
            c.globalAlpha=0.58;
            const sc=Math.max(width/canImg.naturalWidth,(bondEnd-bondStart)/canImg.naturalHeight);
            c.drawImage(canImg,(width-canImg.naturalWidth*sc)/2,bondStart+(bondEnd-bondStart-canImg.naturalHeight*sc)*0.4,canImg.naturalWidth*sc,canImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(6,15,36,0.48)";c.fillRect(0,bondStart,width,bondEnd-bondStart);
          const gt=c.createLinearGradient(0,bondStart,0,bondStart+100);gt.addColorStop(0,deepBg);gt.addColorStop(1,"rgba(6,17,38,0)");
          c.fillStyle=gt;c.fillRect(0,bondStart,width,100);
          const gb=c.createLinearGradient(0,bondEnd-100,0,bondEnd);gb.addColorStop(0,"rgba(6,17,38,0)");gb.addColorStop(1,deepBg);
          c.fillStyle=gb;c.fillRect(0,bondEnd-100,width,100);
        });
        y=bondEnd;
      }

      // ---- ACT Ⅴ：再战一次与支柱七树战（map.webp 特异点星图 + arena.webp 终章战场 + war-407 宽幅横幅）----
      if(hasBattle){
        const start=y,bgIdx=paint.length;
        y=scrollChapter("再战一次","SINGULARITY & FINALE",secBadges.battle,y+24);
        const lw=hasRaid?424:W,rx=L+lw+24,rw=R-rx;
        let ly=y,ry=y;
        for(const [label,q] of questRows){
          const qn=wrap(q.name,lw-38,22,400,serif);
          const qh=68+qn.length*30+14;
          ornatePanel(L,ly,lw,qh,{bg:"rgba(8,20,46,0.80)"});
          text(label,L+20,ly+26,160,20,ice,600,"left",serif);
          text(fmt(q.count)+" 次",L+lw-180,ly+28,162,30,gold,700,"right",displayNum);
          block(qn,L+20,ly+54,lw-38,22,30,"#ffffff",400,"left",serif);
          ly+=qh+14;
        }
        if(hasRaid){
          const headH=124;
          ornatePanel(rx,ry,rw,headH,{bg:"rgba(28,12,24,0.84)",accent:"#f28466",topBar:true});
          art("war-407",rx+16,ry+26,214,72);
          text("支柱七树战",rx+242,ry+40,rw-256,28,"#fff3d4",600,"left",serif);
          calligraphyArt("共通关 "+fmt(raid.total)+" 次",rx+242,ry+84,rw-256,28,{align:"left",family:displayNum,skew:false,weight:700});
          ry+=headH+14;
          const pillars=rows(raid.pillars);
          const pGap=10,pW=(rw-pGap)/2,pH=66;
          pillars.forEach((p,idx)=>{
            const px=rx+(idx%2)*(pW+pGap),py=ry+Math.floor(idx/2)*(pH+pGap);
            rect(px,py,pW,pH,"rgba(12,24,52,0.78)");
            strokeRect(px,py,pW,pH,"rgba(246,210,126,0.34)",1.2);
            art("class-"+p.class_id,px+10,py+11,44,44);
            text(p.name,px+62,py+22,pW-70,19,"#f5f8ff",500,"left",serif);
            text(fmt(p.count)+" 次",px+62,py+47,pW-70,22,gold,700,"left",displayNum);
          });
          ry+=Math.ceil(pillars.length/2)*(pH+pGap)+10;
        }
        y=Math.max(ly,ry)+18;
        if(hasGrandDuel){
          const gdRows=rows(grandDuel.classes);
          ornatePanel(L,y,W,66,{bg:"rgba(12,24,52,0.84)",topBar:true});
          art("class-1001",L+16,y+13,40,40);
          text("冠位钻研战  ·  通关实绩",L+68,y+33,480,24,"#fff3d4",650,"left",serif);
          calligraphyArt("合计 "+fmt(grandDuel.total)+" 次",R-250,y+33,234,26,{align:"right",family:displayNum,skew:false,weight:700});
          y+=78;
          const gCols=3,gGap=12,gW=(W-gGap*2)/gCols,gH=62;
          gdRows.forEach((g,idx)=>{
            const gx=L+(idx%gCols)*(gW+gGap),gy=y+Math.floor(idx/gCols)*(gH+gGap);
            rect(gx,gy,gW,gH,"rgba(10,22,48,0.78)");
            strokeRect(gx,gy,gW,gH,"rgba(246,210,126,0.34)",1.2);
            art("class-"+g.class_id,gx+12,gy+11,40,40);
            text(g.name,gx+62,gy+31,110,20,"#f5f8ff",600,"left",serif);
            text(fmt(g.clear)+" 次",gx+gW-120,gy+31,106,22,gold,750,"right",displayNum);
          });
          y+=Math.ceil(gdRows.length/gCols)*(gH+gGap)+10;
        }
        const batStart=start,batEnd=y+18;
        const mapImg=scenePic("map"),arImg=scenePic("arena");
        paint.splice(bgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(0,batStart,width,batEnd-batStart);c.clip();
          const chosen=hasRaid&&arImg?arImg:mapImg;
          if(chosen){
            c.globalAlpha=0.56;
            const sc=Math.max(width/chosen.naturalWidth,(batEnd-batStart)/chosen.naturalHeight);
            c.drawImage(chosen,(width-chosen.naturalWidth*sc)/2,batStart+(batEnd-batStart-chosen.naturalHeight*sc)*0.5,chosen.naturalWidth*sc,chosen.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(8,12,28,0.52)";c.fillRect(0,batStart,width,batEnd-batStart);
          const gt=c.createLinearGradient(0,batStart,0,batStart+100);gt.addColorStop(0,deepBg);gt.addColorStop(1,"rgba(6,17,38,0)");
          c.fillStyle=gt;c.fillRect(0,batStart,width,100);
          const gb=c.createLinearGradient(0,batEnd-100,0,batEnd);gb.addColorStop(0,"rgba(6,17,38,0)");gb.addColorStop(1,deepBg);
          c.fillStyle=gb;c.fillRect(0,batEnd-100,width,100);
        });
        y=batEnd;
      }

      // ---- 终章收尾（shore.webp 星海海岸微光 + 雕刻金印 + 毛笔书法结语）----
      const footStart=y,footBgIdx=paint.length;
      y+=34;
      if(remembrances.length){
        text("想记住的事",L,y+16,W,26,gold,600,"left",serif);
        y+=46;
        for(const fact of remembrances){
          const lines=wrap(fact,W-30,22,400,bodySerif);
          diamond(L+8,y+16,5,gold);
          block(lines,L+26,y,W-30,22,34,"#eef5ff",400,"left",bodySerif);
          y+=lines.length*34+10;
        }
        y+=10;
      }
      if(unlockedHonors.length>=2){
        text("解锁的御主印记",L,y+14,W,24,gold,600,"left",serif);
        y+=42;
        const cols=3,gap=14,cell=(W-gap*(cols-1))/cols,pillH=48;
        unlockedHonors.forEach((h,idx)=>{
          const x=L+(idx%cols)*(cell+gap),v=y+Math.floor(idx/cols)*(pillH+12);
          carvedSeal(h.name,x,v,cell,"center",20);
        });
        y+=Math.ceil(unlockedHonors.length/cols)*(pillH+12)+18;
      }
      if(answer){
        calligraphyArt("“"+answer+"”",L,y+34,W,46,{align:"center",wings:false});
        y+=86;
      }
      line(L,y,R,y,"rgba(246,210,126,0.34)",1.2);
      text("御主自制纪念册   ·   非官方作品   ·   素材版权归原权利人所有",L,y+34,W,19,"#adc5e0",400,"center");
      y+=64;
      const footEnd=y;
      const shoreImg=scenePic("shore");
      paint.splice(footBgIdx,0,()=>{
        if(!c.save||!c.rect||!c.clip)return;
        c.save();c.beginPath();c.rect(0,footStart,width,footEnd-footStart);c.clip();
        if(shoreImg){
          c.globalAlpha=0.45;
          const sc=Math.max(width/shoreImg.naturalWidth,(footEnd-footStart)/shoreImg.naturalHeight);
          c.drawImage(shoreImg,(width-shoreImg.naturalWidth*sc)/2,footStart,shoreImg.naturalWidth*sc,shoreImg.naturalHeight*sc);
        }
        c.restore();
        c.fillStyle=gradient(0,footStart,0,footEnd,"rgba(6,17,38,0.84)","rgba(4,12,28,0.90)");
        c.fillRect(0,footStart,width,footEnd-footStart);
      });

      const finalH=y;
      paint.splice(pageBgIdx,0,()=>{c.fillStyle=deepBg;c.fillRect(0,0,width,finalH);});
      return finalH;
    }

    // =========================================================================
    // 布局 2：newspaper — 《迦勒底人理特刊》（AAA 复古旧新闻纸雕版特大号外）
    // 骨架：老报纤维纸质 + 铜版迦勒底原画淡印 + FgoBrush 雕版报头与倾斜朱红邮戳 →
    //       三栏头版（带装裱角的专访照 | 灵基图鉴导语与2×3速报 | 九职阶竖排速报）→
    //       召唤专版（雕版红环幸运章+抽数快讯 | 剪报双卡池榜含官方剧情池）→
    //       财经与物资版（QP/珍贵资源 | 9 大金银铜素材+3D敞开宝箱）→
    //       副刊羁绊与战地电讯双栏 → 墨印报尾与六枚收集朱印
    // =========================================================================
    function layoutNewspaper(){
      const L=46,R=1034,W=R-L;
      const paper="#f3ead8",paperCard="#faf4e6",paperAlt="#e8dec8",ink="#1d1712",muted="#5b4e3e",red="#9e241d",gold="#8c5f14",rule="#261e17",thin="#c3b293";
      const pageBgIdx=paint.length;
      let y=26;

      // ---- 报头 Masthead（背景融入复古棕褐淡印 chaldea.webp + 星门暗纹 + FgoBrush 雕版毛笔报头）----
      const mastStart=y;
      const mastBgIdx=paint.length;
      line(L,y,R,y,rule,4.5);
      line(L,y+8,R,y+8,rule,1.4);
      text("CHALDEA DAILY CHRONICLE  ·  人理保障机构特约号外",L,y+30,600,18,muted,700);
      text(headerTag,R-380,y+30,380,18,ink,700,"right");
      line(L,y+48,R,y+48,thin,1.2);

      // 报头左右复古期号栏 + 中央巨型 FgoBrush 雕版大字
      strokeRect(L,y+64,158,76,thin,1.2);
      text("发行区服",L+8,y+84,142,16,muted,600,"center");
      text(serverLabel+"典藏号",L+8,y+114,142,22,red,750,"center",serif);
      strokeRect(R-158,y+64,158,76,thin,1.2);
      text("创刊基准",R-150,y+84,142,16,muted,600,"center");
      text(day(a.created_day)||"星海启程",R-150,y+114,142,20,ink,750,"center",serif);

      pressArt(heroTitle,L+168,y+102,W-336,74,{color:ink,emboss:"#fff8e8"});
      text("——  "+annivLabel+"  ·  专属特大号外  ——",L,y+162,W,20,red,750,"center",serif);
      line(L,y+184,R,y+184,rule,3.2);
      line(L,y+191,R,y+191,rule,1.4);
      y+=208;

      // 通栏特大头条（御主名 + 副称号，绝不与报头核心称号重复）
      const headline=(nameAllowed&&nickname?nickname+"：":"")+subHonor;
      const hlLines=wrap(headline,W-20,44,850,serif).slice(0,2);
      block(hlLines,L+10,y,W-20,44,56,ink,850,"center",serif);
      y+=hlLines.length*56+10;

      const subDeck=[
        day(a.created_day)?"建号 "+day(a.created_day):"",
        num(a.tenure_days)?"同行 "+fmt(a.tenure_days)+" 天":"",
        num(a.total_login_days)?"累计登录 "+fmt(a.total_login_days)+" 天":"",
        num(a.consecutive_login_days)?"连登 "+fmt(a.consecutive_login_days)+" 天":"",
        friendCode?"好友 ID "+friendCode:"",
      ].filter(Boolean).join("   |   ");
      if(subDeck){
        rect(L,y,W,42,"rgba(38,30,23,0.08)");
        strokeRect(L,y,W,42,thin,1.2);
        text(subDeck,L+14,y+21,W-28,20,ink,700,"center");
        y+=56;
      }
      const mastEnd=y;
      paint.splice(mastBgIdx,0,()=>{
        if(!c.save||!c.rect||!c.clip)return;
        const ch=scenePic("chaldea"),gt=scenePic("gate");
        c.save();c.beginPath();c.rect(0,mastStart,width,mastEnd-mastStart);c.clip();
        if(ch){
          c.globalAlpha=0.14;
          const sc=Math.max(width/ch.naturalWidth,(mastEnd-mastStart)/ch.naturalHeight);
          c.drawImage(ch,(width-ch.naturalWidth*sc)/2,mastStart,ch.naturalWidth*sc,ch.naturalHeight*sc);
        }
        if(gt){
          c.globalAlpha=0.10;
          const s2=280/gt.naturalWidth;
          c.drawImage(gt,width/2-140,mastStart+10,gt.naturalWidth*s2,gt.naturalHeight*s2);
        }
        const fade=c.createLinearGradient(0,mastEnd-56,0,mastEnd);
        fade.addColorStop(0,"rgba(243,234,216,0)");fade.addColorStop(1,paper);
        c.globalAlpha=1;c.fillStyle=fade;c.fillRect(0,mastEnd-56,width,56);
        c.restore();
      });

      // ---- 第一版：经典三栏报纸头版（左栏装裱人物照 | 中栏灵基图鉴大字导语 | 右栏九职阶竖表）----
      if(hasCollection){
        const c1W=302,c2W=376,c3W=W-c1W-c2W-34;
        const x1=L,x2=x1+c1W+17,x3=x2+c2W+17;
        let y1=y,y2=y,y3=y;

        // 左栏：头版人物专访（四角古典相片压角 + 淡淡露出职阶卡背边角）
        rect(x1,y1,c1W,34,rule);
        text("头版人物 · 中意专访",x1+10,y1+17,c1W-20,19,"#f8efe0",700,"center",serif);
        y1+=42;
        if(favorites.length){
          const f=favorites[0];
          const pH=334;
          rect(x1,y1,c1W,pH,paperCard);
          strokeRect(x1,y1,c1W,pH,rule,1.6);
          strokeRect(x1+6,y1+6,c1W-12,pH-12,thin,1);
          sepiaWash("sky",x1+10,y1+10,c1W-20,pH-20,{alpha:0.22,tint:"rgba(120,86,44,0.12)",paperColor:paperCard,fadeTop:12,fadeBottom:20});
          art(portraitKey,x1+14,y1+14,c1W-28,pH-28);
          // 四角古铜照片角标
          const ck=14;
          poly([[x1+8,y1+8],[x1+8+ck,y1+8],[x1+8,y1+8+ck]],rule);
          poly([[x1+c1W-8,y1+8],[x1+c1W-8-ck,y1+8],[x1+c1W-8,y1+8+ck]],rule);
          poly([[x1+8,y1+pH-8],[x1+8+ck,y1+pH-8],[x1+8,y1+pH-8-ck]],rule);
          poly([[x1+c1W-8,y1+pH-8],[x1+c1W-8-ck,y1+pH-8],[x1+c1W-8,y1+pH-8-ck]],rule);
          y1+=pH+12;
          const fn=wrap(f.name||"从者",c1W-8,24,800,serif).slice(0,2);
          block(fn,x1+4,y1,c1W-8,24,32,ink,800,"center",serif);
          y1+=fn.length*32+6;
          text((f.grand?"戴冠同行 · ":"")+"中意从者",x1,y1+12,c1W,18,red,750,"center");
          text("Lv."+fmt(f.level)+" · 宝具 "+fmt(f.np_level)+" · 羁绊 "+fmt(f.bond_level),x1,y1+38,c1W,17,muted,650,"center");
          y1+=58;
        }else{
          rect(x1,y1,c1W,220,paperAlt);
          text("本版留白待续",x1+10,y1+110,c1W-20,22,muted,600,"center");
          y1+=236;
        }

        // 中栏：倾斜朱红印章 + FgoBrush 点将录大标题 + 核心典藏数字 + 2×3 养成电讯
        rubberStamp(secBadges.archive,x2+16,y2,c2W-32,{color:red,align:"center",size:19,angle:-0.025});
        y2+=48;
        pressArt("迦勒底点将录",x2,y2+26,c2W,46,{color:ink,ornament:true});
        y2+=62;
        if(collection){
          rect(x2,y2,c2W,144,paperCard);
          strokeRect(x2,y2,c2W,144,rule,1.6);
          strokeRect(x2+5,y2+5,c2W-10,134,thin,1);
          text(ownedText,x2+10,y2+42,c2W-20,44,ink,850,"center",displayNum);
          if(collectRatio!=null)text("收集率 "+(collectRatio*100).toFixed(2)+"%",x2+10,y2+88,c2W-20,24,red,800,"center",serif);
          if(num(collection.owned_ssr_types))text("五星从者 "+fmt(collection.owned_ssr_types)+" 位",x2+10,y2+120,c2W-20,20,muted,700,"center");
          y2+=158;
        }
        if(marks.length){
          const mW=(c2W-12)/2,mH=marks.length<=4?88:68;
          marks.forEach(([k,v],idx)=>{
            const mx=x2+(idx%2)*(mW+12),my=y2+Math.floor(idx/2)*(mH+12);
            rect(mx,my,mW,mH,paperCard);
            strokeRect(mx,my,mW,mH,thin,1.2);
            rect(mx,my,4,mH,idx===2?red:gold);
            text(fmt(v),mx+8,my+mH*0.38,mW-16,32,ink,850,"center",displayNum);
            text(k,mx+8,my+mH*0.74,mW-16,17,muted,650,"center");
          });
          y2+=Math.ceil(marks.length/2)*(mH+12)+8;
        }

        // 右栏：竖排九职阶速报表（含完整 9 职阶，含 EXⅠ、EXⅡ）
        rect(x3,y3,c3W,34,rule);
        text("九职阶速报",x3+8,y3+17,c3W-16,19,"#f8efe0",700,"center",serif);
        y3+=40;
        if(collection?.by_class){
          classes.forEach(([field,cid,label],idx)=>{
            if(idx%2===1)rect(x3,y3,c3W,44,"rgba(38,30,23,0.055)");
            art("class-"+cid,x3+8,y3+5,34,34);
            text(label,x3+48,y3+22,102,19,ink,700);
            const n=collection.by_class[field]??(data.collection_complete?0:null);
            text(fmt(n),x3+c3W-86,y3+22,78,24,red,800,"right",displayNum);
            line(x3,y3+44,x3+c3W,y3+44,thin,1);
            y3+=44;
          });
        }

        const endFrontCols=Math.max(y1,y2,y3)+12;
        line(x2-9,y,x2-9,endFrontCols-8,thin,1.2);
        line(x3-9,y,x3-9,endFrontCols-8,thin,1.2);
        let endFront=endFrontCols;
        if(rarityRows.length){
          line(L,endFront,R,endFront,thin,1.2);
          endFront+=10;
          const rH=76;
          rect(L,endFront,W,rH,paperCard);
          strokeRect(L,endFront,W,rH,thin,1.2);
          const tagW=126;
          rect(L,endFront,tagW,rH,rule);
          text("各星级",L+8,endFront+26,tagW-16,18,"#f8efe0",800,"center",serif);
          text("收集速报",L+8,endFront+52,tagW-16,16,"#e6cfa0",700,"center");
          const cell=(W-tagW)/rarityRows.length;
          rarityRows.forEach((rr,idx)=>{
            const rx0=L+tagW+idx*cell;
            if(idx)line(rx0,endFront+12,rx0,endFront+rH-12,thin,1);
            text(rr.label,rx0+4,endFront+18,cell-8,16,gold,800,"center",displayNum);
            const cntTxt=rr.released>0?fmt(rr.owned)+"/"+fmt(rr.released):fmt(rr.owned);
            text(cntTxt,rx0+4,endFront+40,cell-8,19,ink,850,"center",displayNum);
            const missTxt=rr.miss===0?"全齐":rr.miss>0?"缺 "+fmt(rr.miss):"已持有";
            text(missTxt,rx0+4,endFront+62,cell-8,15,rr.miss===0?"#246e48":red,750,"center");
          });
          endFront+=rH+14;
        }
        line(L,endFront,R,endFront,rule,2.8);
        line(L,endFront+5,R,endFront+5,thin,1);
        y=endFront+28;
      }

      // ---- 第二版：召唤专版（复古 summon 铜版淡印 + 幸运邮戳红环 + 剪报双卡池榜含官方剧情池）----
      if(hasSummon){
        const sumStart=y;
        const sumBgIdx=paint.length;
        pressArt("召唤头版社评",L,y+22,W-300,46,{align:"left",color:ink});
        rubberStamp(secBadges.summon,R-286,y+2,286,{color:red,align:"right",size:19,angle:0.032});
        line(L,y+54,R,y+54,rule,2.2);
        y+=72;

        const lw=414,rx=L+lw+24,rw=R-rx;
        let ly=y,ry=y;

        // 左栏：复古双框幸运社评 + 红色邮戳环（幸运 A/B/E/EX）+ 头版特大号五星焦点栏
        if(luckGrade||num(s.rate_before)||num(s.rate_after)||ssrTotal!=null){
          const hasHeroSsr=ssrTotal!=null;
          const boxH=hasHeroSsr?336:244;
          rect(L,ly,lw,boxH,paperCard);
          strokeRect(L,ly,lw,boxH,rule,2);
          strokeRect(L+6,ly+6,lw-12,boxH-12,thin,1);
          art("item-2",L+18,ly+18,46,46);
          text("运势观测快报",L+72,ly+41,200,23,ink,800,"left",serif);

          // 右上角复古邮戳红环：上「幸运」下「A / B / E / EX」
          ring(L+lw-66,ly+64,46,red,3,"#fff8ec");
          ring(L+lw-66,ly+64,40,red,1,null);
          text("幸运",L+lw-108,ly+38,84,15,red,750,"center");
          text(luckGrade||"待启",L+lw-108,ly+74,84,luckGrade?34:22,red,900,"center",displayNum);

          pressArt(secBadges.luck,L+20,ly+106,lw-146,35,{align:"left",color:red});

          let rateY=ly+148;
          if(hasHeroSsr){
            // 正中头版特大焦点条：暖金宣纸底 + 上下粗红线 + 超大双出货率（扣保底 & 含保底）
            const bY=ly+134,bH=98;
            rect(L+14,bY,lw-28,bH,"#f3e3be");
            line(L+14,bY,L+lw-14,bY,red,2.2);
            line(L+14,bY+bH,L+lw-14,bY+bH,red,2.2);
            const midX=L+Math.round(lw*0.52);
            text(percent(s.rate_after),L+22,bY+38,midX-L-30,40,red,900,"center",displayNum);
            text("扣除福袋保底后",L+22,bY+76,midX-L-30,16,ink,700,"center");
            line(midX,bY+16,midX,bY+bH-16,red,1.2);
            text(percent(s.rate_before),midX+8,bY+38,L+lw-midX-26,34,gold,900,"center",displayNum);
            text("含福袋保底",midX+8,bY+76,L+lw-midX-26,16,ink,700,"center");
            rateY=bY+bH+12;

            text(fmt(ssrTotal)+" 五星",L+20,rateY+28,196,34,ink,900,"left",displayNum);
            text("累计抽到五星",L+20,rateY+64,196,17,muted,600);
            line(L+224,rateY+8,L+224,rateY+76,thin,1.4);
            text(fmt(ssrAfter!=null?ssrAfter:ssrTotal)+" 五星",L+238,rateY+28,162,28,red,800,"center",displayNum);
            text("扣福袋保底",L+238,rateY+64,162,17,muted,600,"center");
          }else{
            line(L+20,ly+136,L+lw-20,ly+136,thin,1);
            text(percent(s.rate_after),L+20,rateY+28,196,38,red,900,"left",displayNum);
            text("扣除福袋保底后",L+20,rateY+64,196,17,muted,600);
            line(L+224,rateY+8,L+224,rateY+76,thin,1.4);
            text(percent(s.rate_before),L+238,rateY+28,162,32,gold,800,"center",displayNum);
            text("含福袋保底",L+238,rateY+64,162,17,muted,600,"center");
          }

          ly+=boxH+14;
          for(const note of luckNotes){
            const nl=wrap(note,lw-8,18,550,bodySerif);
            block(nl,L+4,ly,lw-8,18,27,ink,550,"left",bodySerif);
            ly+=nl.length*27+6;
          }
          if(luckNotes.length)ly+=8;
        }
        if((pullsAllowed&&[s.pulls,s.year_pulls,s.friend_pulls].some(num))||ssrTotal!=null){
          rect(L,ly,lw,32,rule);
          text("召唤快讯 · PULL LEDGER",L+12,ly+16,lw-24,18,"#f8efe0",700);
          ly+=38;
          const pRows=[
            ...(pullsAllowed&&num(s.pulls)?[["累计圣晶石召唤",fmt(s.pulls)+" 抽"]]:[]),
            ...(pullsAllowed&&num(s.year_pulls)?[[yearStr+"至少",fmt(s.year_pulls)+" 抽"]]:[]),
            ...(ssrTotal!=null?[["累计抽到五星",fmt(ssrTotal)+" 五星"]]:[]),
            ...(pullsAllowed&&num(s.friend_pulls)?[["友情召唤",fmt(s.friend_pulls)+" 抽"]]:[]),
          ];
          for(const [k,v] of pRows){
            text(k,L+8,ly+22,200,19,muted,650);
            text(v,L+200,ly+22,lw-208,26,k==="累计抽到五星"?red:ink,850,"right",displayNum);
            line(L,ly+44,L+lw,ly+44,thin,1);
            ly+=44;
          }
          const xNotes=[];
          if(pullsAllowed&&s.cross_year_pulls>0)xNotes.push("跨年 "+fmt(s.cross_year_pulls)+" 抽");
          if(pullsAllowed&&s.unknown_pulls>0)xNotes.push("年份不明 "+fmt(s.unknown_pulls)+" 抽");
          if(xNotes.length){text(xNotes.join(" · ")+"，未计入单年。",L+4,ly+16,lw-8,17,muted,500);ly+=34;}
        }
        if(num(s.bags)){
          rect(L,ly,lw,124,"#efe2c6");
          strokeRect(L,ly,lw,124,red,1.8);
          dashedRect(L+5,ly+5,lw-10,114,"rgba(155,34,38,0.42)",1,[5,4]);
          rect(L+5,ly+5,lw-10,28,red);
          text("★  福袋特别号外  ·  LUCKY BAG  ★",L+12,ly+19,lw-24,15,"#fbf3e3",800,"center");
          art("item-4001",L+16,ly+48,56,56);
          text(fmt(s.bags)+" 个福袋",L+84,ly+64,lw-98,42,red,900,"left",displayNum);
          const bagSub=num(s.year_bags)&&s.year_bags>0?yearStr+"至少开启 "+fmt(s.year_bags)+" 个":bags[0]?.name?"最近："+bags[0].name:"累计参与庆典福袋召唤";
          text(wrap(bagSub,lw-98,17,650)[0]||"",L+84,ly+104,lw-98,17,ink,650,"left");
          ly+=136;
        }

        // 右栏：报纸剪报式双卡池榜（缺图时自动使用官方剧情召唤横幅！）
        const drawNewsPools=(heading,list)=>{
          if(!list.length)return;
          rect(rx,ry,rw,32,paperAlt);
          strokeRect(rx,ry,rw,32,rule,1.3);
          rect(rx,ry,6,32,red);
          text(heading,rx+16,ry+16,rw-26,19,ink,800,"left",serif);
          ry+=40;
          list.forEach((p,idx)=>{
            const cardH=108;
            rect(rx,ry,rw,cardH,paperCard);
            strokeRect(rx,ry,rw,cardH,thin,1.2);
            const g=id(p.image_id)&&art(stampPrefix+p.image_id,rx+10,ry+10,214,88);
            if(!g)drawPoolFallback(rx+10,ry+10,214,88,52,paperAlt);
            strokeRect(rx+10,ry+10,214,88,"rgba(38,30,23,0.35)",1);
            text(poolRankLabel(p,idx),rx+236,ry+28,rw-248,21,red,800,"left",serif);
            const pn=wrap(p.name||"未收录新卡池",rw-248,19,650).slice(0,2);
            block(pn,rx+236,ry+46,rw-248,19,27,ink,650);
            ry+=cardH+10;
          });
          ry+=8;
        };
        drawNewsPools("历年抽得最多的卡池 TOP 3",poolsAll);
        drawNewsPools(yearStr+"抽得最多的卡池 TOP 3",poolsYear);

        const endSum=Math.max(ly,ry)+16;
        line(rx-12,y,rx-12,endSum-10,thin,1.2);
        line(L,endSum,R,endSum,rule,2.8);
        line(L,endSum+5,R,endSum+5,thin,1);
        paint.splice(sumBgIdx,0,()=>{
          const sImg=scenePic("summon");
          if(!c.save||!c.rect||!c.clip||!sImg)return;
          c.save();c.beginPath();c.rect(0,sumStart,width,endSum-sumStart);c.clip();
          c.globalAlpha=0.075;
          const sc=Math.max(width/sImg.naturalWidth,(endSum-sumStart)/sImg.naturalHeight);
          c.drawImage(sImg,(width-sImg.naturalWidth*sc)/2,sumStart,sImg.naturalWidth*sc,sImg.naturalHeight*sc);
          c.restore();
        });
        y=endSum+28;
      }

      // ---- 第三版：达·芬奇财经版 & 仓库里的常客（复古报眉 + 虚线剪报优惠券 + 经典老报大宗物资行情表）----
      if(hasWorkshop){
        const workStart=y;
        const workBgIdx=paint.length;
        // 第三版老报版眉
        text("第三版  ·  财经与大宗物资行情",L,y+12,480,17,muted,750);
        text("迦勒底总务部核准  ·  特大号外",R-360,y+12,360,17,muted,700,"right");
        line(L,y+28,R,y+28,thin,1);
        y+=38;

        pressArt("工房财经周报",L,y+22,W-300,46,{align:"left",color:ink});
        rubberStamp(secBadges.workshop,R-286,y+2,286,{color:rule,bg:"rgba(38,30,23,0.08)",align:"right",size:19,angle:-0.028});
        line(L,y+54,R,y+54,rule,2.5);
        line(L,y+59,R,y+59,thin,1);
        y+=76;

        const lw=408,rx=L+lw+24,rw=R-rx;
        let ly=y,ry=y;

        // 左栏：QP 财务公告 + 珍贵物资收支账目 + 复古虚线剪报广告《达·芬奇工房特约剪报》
        if(num(cost.qp)||num(data.qp)){
          rect(L,ly,lw,150,paperCard);
          strokeRect(L,ly,lw,150,rule,1.8);
          strokeRect(L+5,ly+5,lw-10,140,thin,1);
          art("item-1",L+16,ly+18,56,56);
          if(num(cost.qp)){
            text("养成累计耗费估算",L+82,ly+28,lw-94,18,muted,650);
            text(fmt(cost.qp)+" QP",L+82,ly+62,lw-94,32,red,900,"left",displayNum);
          }
          if(num(data.qp)){
            dashedLine(L+16,ly+92,L+lw-16,ly+92,thin,1.2,[5,4]);
            text("仓库现有："+fmt(data.qp)+" QP",L+18,ly+122,lw-36,23,ink,750,"left",displayNum);
          }
          ly+=164;
        }
        if(resList.length){
          rect(L,ly,lw,34,rule);
          text("成长资源合计账目  ·  PRECIOUS LEDGER",L+12,ly+17,lw-24,18,"#f8efe0",750);
          ly+=42;
          const rW=(lw-10)/2,rH=108;
          resList.forEach(([key,n,label,v],idx)=>{
            const ux=L+(idx%2)*(rW+10),uy=ly+Math.floor(idx/2)*(rH+10);
            rect(ux,uy,rW,rH,paperCard);
            strokeRect(ux,uy,rW,rH,rule,1.3);
            rect(ux,uy,rW,4,red);
            art("item-"+n,ux+8,uy+24,52,52);
            text(label,ux+66,uy+26,rW-72,17,ink,800);
            const tot=resTotal(v);
            const mainTxt=tot!=null?"合计 "+fmt(tot):(key==="unregistered_spirit"&&num(v.exchange_count)?"换 "+fmt(v.exchange_count)+" 次":"用 "+fmt(v.represented_consumed));
            text(mainTxt,ux+66,uy+58,rW-72,24,red,900,"left",displayNum);
            text(resDetail(key,v),ux+66,uy+88,rW-72,15,muted,650);
          });
          ly+=Math.ceil(resList.length/2)*(rH+10)+16;
        }
        // 左栏下方：复古剪刀虚线剪报栏（真正老报纸中缝的剪报广告/工房专栏味！）
        if(matGroups.length){
          const clipH=168;
          rect(L,ly,lw,clipH,paperAlt);
          dashedRect(L+3,ly+3,lw-6,clipH-6,rule,1.8,[8,5]);
          strokeRect(L+10,ly+10,lw-20,clipH-20,thin,1);
          text("✂  凭本剪报前往达·芬奇工房  ·  特约刊登",L+18,ly+28,lw-36,16,red,750,"center");
          dashedLine(L+20,ly+44,L+lw-20,ly+44,thin,1,[4,4]);
          rubberStamp(secBadges.materials,L+26,ly+54,lw-52,{color:red,align:"center",size:18,angle:-0.028});
          text("“仓库空得这么快，一定又在认真培养喜欢的人吧。”",L+20,ly+118,lw-40,17,ink,650,"center",serif);
          text("—— 万能的天才 · 达·芬奇亲  年度行情手札",L+20,ly+146,lw-40,15,muted,550,"center");
          ly+=clipH+10;
        }

        // 右栏：复古报纸「大宗紧缺物资行情表」（去黑底！3D 敞开宝箱自然坐落旧纸柔光底座之上）
        if(matGroups.length){
          rect(rx,ry,rw,34,rule);
          text("【大宗紧缺物资行情】金·银·铜消耗榜",rx+12,ry+17,rw-110,18,"#f8efe0",750,"left",serif);
          text("单位：个",rx+rw-98,ry+17,86,16,"#e8d5b0",600,"right");
          ry+=42;
          matGroups.forEach(([list,label,fg,kind],gi)=>{
            const m1=list[0];
            const subItems=list.slice(1,3);
            const gH=108+subItems.length*44+10;
            rect(rx,ry,rw,gH,gi%2===0?paperCard:"rgba(250,244,230,0.68)");
            strokeRect(rx,ry,rw,gH,rule,1.4);
            strokeRect(rx+4,ry+4,rw-8,gH-8,thin,0.9);

            // 自然融入纸面的暖纸柔光底座（绝无突兀黑块！）+ 3D 后铰链敞开宝箱
            const glowHue=kind==="gold"?"rgba(218,158,52,0.30)":kind==="silver"?"rgba(120,156,192,0.28)":"rgba(176,108,60,0.28)";
            radialGlow(rx+60,ry+62,48,glowHue);
            drawRealChest(kind,rx+60,ry+88,0.28);
            art("item-"+m1.id,rx+116,ry+16,74,74);
            const tierShort=label.slice(0,1);
            text("["+tierShort+"榜首] "+m1.name,rx+198,ry+34,rw-344,22,ink,850,"left",serif);
            text(fmt(m1.count)+" 个",rx+rw-134,ry+36,120,28,red,900,"right",displayNum);
            if(str(m1.servant_name))text("头号大户："+m1.servant_name+"（"+fmt(m1.servant_count)+" 个）",rx+198,ry+72,rw-214,18,muted,600);

            // 第 2、3 名采用复古报刊虚线行情行
            let sy=ry+108;
            subItems.forEach((sm,si)=>{
              dashedLine(rx+14,sy,rx+rw-14,sy,thin,1.1,[4,4]);
              text("第"+(si+2),rx+14,sy+22,38,16,muted,750,"center");
              art("item-"+sm.id,rx+54,sy+4,36,36);
              const svtNote=str(sm.servant_name)?" · "+sm.servant_name+" "+fmt(sm.servant_count):"";
              text(sm.name+svtNote,rx+98,sy+22,rw-224,18,ink,650);
              text(fmt(sm.count)+" 个",rx+rw-122,sy+22,108,20,ink,800,"right",displayNum);
              sy+=44;
            });
            ry+=gH+12;
          });
        }

        const endWork=Math.max(ly,ry)+14;
        line(rx-12,y,rx-12,endWork-10,thin,1.2);
        line(L,endWork,R,endWork,rule,2.8);
        line(L,endWork+5,R,endWork+5,thin,1);
        paint.splice(workBgIdx,0,()=>{
          const aImg=scenePic("atelier");
          if(!c.save||!c.rect||!c.clip||!aImg)return;
          c.save();c.beginPath();c.rect(0,workStart,width,endWork-workStart);c.clip();
          c.globalAlpha=0.07;
          const sc=Math.max(width/aImg.naturalWidth,(endWork-workStart)/aImg.naturalHeight);
          c.drawImage(aImg,(width-aImg.naturalWidth*sc)/2,workStart,aImg.naturalWidth*sc,aImg.naturalHeight*sc);
          c.restore();
        });
        y=endWork+24;
      }

      // 可选助战特刊插页
      y=drawSupportsBlock(y,{
        left:L,right:R,accent:red,gold,ink,muted,rule:thin,cardBg:paperCard,cardBorder:thin,
        grandBg:"#261d16",grandInk:"#fff6e4",grandSub:"#e0cfb2",
        header:(t,e,h,yp)=>{
          text("特刊增页  ·  助战编成公告",L,yp+12,480,17,muted,750);
          line(L,yp+28,R,yp+28,thin,1);
          pressArt("特刊增页 · "+t,L,yp+54,W-290,40,{align:"left",color:ink});
          rubberStamp(h,R-278,yp+34,278,{color:red,align:"right",size:18,angle:0.028});
          line(L,yp+84,R,yp+84,rule,2.2);
          return yp+100;
        }
      });

      // ---- 第四版：文艺副刊（羁绊长廊）+ 前线急电（再战一次与终章捷报）----
      if(hasBond||hasBattle){
        // 第四版老报版眉
        text("第四版  ·  文艺副刊与前线战地急电",L,y+12,480,17,muted,750);
        text("人理保障机构通信社特稿",R-340,y+12,340,17,muted,700,"right");
        line(L,y+28,R,y+28,rule,2);
        line(L,y+33,R,y+33,thin,1);
        y+=48;

        const lw=hasBattle?458:W,rx=L+lw+24,rw=R-rx;
        let ly=y,ry=y;
        if(hasBond){
          // 复古报刊文艺副刊报花框
          strokeRect(L,ly,lw,54,rule,1.8);
          strokeRect(L+4,ly+4,lw-8,46,thin,1);
          diamond(L+18,ly+27,5,red);diamond(L+lw-18,ly+27,5,red);
          pressArt("时光副刊 · 情谊手记",L+28,ly+27,lw-56,33,{align:"center",color:ink});
          ly+=66;

          rubberStamp(secBadges.bond,L,ly,lw-20,{color:rule,bg:"rgba(38,30,23,0.07)",align:"left",size:18,angle:-0.02});
          ly+=48;
          const bInfo=[num(album?.currently_held_bond_ces)?"珍藏 "+fmt(album.currently_held_bond_ces)+" 张":"",num(r.bond15)?"羁绊15+ "+fmt(r.bond15)+" 位":"",jp&&num(r.bond16)?"羁绊16+ "+fmt(r.bond16)+" 位":""].filter(Boolean).join(" · ");
          if(bInfo){text(bInfo,L,ly+14,lw,20,red,750);ly+=38;}
          bondShown.forEach((m,idx)=>{
            rect(L,ly,lw,124,paperCard);
            strokeRect(L,ly,lw,124,rule,1.4);
            strokeRect(L+4,ly+4,lw-8,116,thin,0.9);
            if(!art("ce-"+m.id,L+14,ly+14,96,96)){rect(L+14,ly+14,96,96,paperAlt);text("礼装",L+18,ly+62,88,18,muted,600,"center");}
            strokeRect(L+14,ly+14,96,96,rule,1);
            text(bondShown.length>1?(idx?"【最近收到】":"【最早收到】"):"【珍藏礼装】",L+122,ly+28,lw-136,18,red,750);
            const mn=wrap(m.name||"羁绊礼装",lw-136,20,750).slice(0,2);
            block(mn,L+122,ly+44,lw-136,20,26,ink,750);
            text(str(m.servant_name)+" · "+day(m.day),L+122,ly+104,lw-136,17,muted,600);
            ly+=134;
          });
          if(bondYears.length){
            dashedLine(L,ly+2,L+lw,ly+2,thin,1.2,[5,4]);
            text("历年羁绊礼装编年小记",L,ly+18,lw,16,muted,750);
            const yl=wrapTokens(bondYears.map(v=>v.year+"年 "+fmt(v.count)+"张"),"   ",lw,18,600);
            block(yl,L,ly+34,lw,18,26,ink,600);
            ly+=38+yl.length*26+10;
          }
        }
        if(hasBattle){
          const bx=hasBond?rx:L,bw=hasBond?rw:W;
          // 复古前线急电黑底报头
          rect(bx,ry,bw,54,rule);
          strokeRect(bx+4,ry+4,bw-8,46,"rgba(240,199,112,0.55)",1);
          pressArt("前线急电 · 远征战报",bx+12,ry+27,bw-24,33,{align:"center",color:"#f8efe0",emboss:"#140e0a"});
          ry+=66;

          rubberStamp(secBadges.battle,bx,ry,bw-20,{color:red,align:"left",size:18,angle:0.022});
          ry+=48;
          const wireTag={"常驻关卡":"常驻电","活动关卡":"活动电","讨伐战":"讨伐电"};
          for(const [label,q] of questRows){
            text("■ ["+(wireTag[label]||label)+"] "+q.name,bx,ry+18,bw-126,19,ink,700);
            text(fmt(q.count)+" 次",bx+bw-120,ry+18,120,23,red,850,"right",displayNum);
            dashedLine(bx,ry+38,bx+bw,ry+38,thin,1.1,[4,4]);
            ry+=42;
          }
          if(hasRaid){
            ry+=10;
            // 双粗黑框「特大捷报号外盒」
            const pillars=rows(raid.pillars);
            const raidBoxH=92+Math.ceil(pillars.length/2)*42+14;
            rect(bx,ry,bw,raidBoxH,paperCard);
            strokeRect(bx,ry,bw,raidBoxH,rule,2.4);
            strokeRect(bx+5,ry+5,bw-10,raidBoxH-10,thin,1);
            rect(bx+6,ry+6,bw-12,80,rule);
            art("war-407",bx+16,ry+19,154,54);
            text("【终章捷报】支柱七树战",bx+178,ry+32,bw-192,20,"#ffe7a8",800,"left",serif);
            text("全线共通关 "+fmt(raid.total)+" 次",bx+178,ry+60,bw-192,22,"#ffffff",800,"left",displayNum);
            const py0=ry+92;
            const pW=(bw-24)/2;
            pillars.forEach((p,idx)=>{
              const px=bx+10+(idx%2)*(pW+4),py=py0+Math.floor(idx/2)*42;
              if(Math.floor(idx/2)%2===0)rect(px,py,pW,38,paperAlt);
              art("class-"+p.class_id,px+6,py+4,30,30);
              text(p.name,px+42,py+19,pW-114,17,ink,650);
              text(fmt(p.count)+" 次",px+pW-68,py+19,62,18,red,750,"right",displayNum);
            });
            ry+=raidBoxH+10;
          }
          if(hasGrandDuel){
            const gdRows=rows(grandDuel.classes);
            const gdH=52+Math.ceil(gdRows.length/3)*44+12;
            rect(bx,ry,bw,gdH,paperCard);
            strokeRect(bx,ry,bw,gdH,rule,1.4);
            rect(bx,ry,bw,44,rule);
            text("【冠位战报】冠位钻研战",bx+14,ry+22,bw-156,19,"#ffe7a8",800,"left",serif);
            text(fmt(grandDuel.total)+" 次",bx+bw-140,ry+22,126,21,"#ffffff",850,"right",displayNum);
            const gW=(bw-20)/3;
            gdRows.forEach((g,idx)=>{
              const gx=bx+10+(idx%3)*gW,gy=ry+52+Math.floor(idx/3)*44;
              if(Math.floor(idx/3)%2===0)rect(gx,gy,gW-4,38,paperAlt);
              art("class-"+g.class_id,gx+4,gy+5,28,28);
              text(g.name,gx+36,gy+19,56,16,ink,700);
              text(fmt(g.clear),gx+gW-62,gy+19,52,18,red,800,"right",displayNum);
            });
            ry+=gdH+10;
          }
        }
        const endLast=Math.max(ly,ry)+18;
        if(hasBond&&hasBattle)line(rx-12,y,rx-12,endLast-10,thin,1.2);
        y=endLast;
      }

      // ---- 复古报纸尾版 Colophon（延续老新闻纸底色！粗黑双线 + 编者按 + 纸上朱印 + 社论收官金句 + 出版声明框）----
      line(L,y,R,y,rule,3.6);
      line(L,y+6,R,y+6,rule,1.4);
      y+=26;

      // 编者按与御主典藏印记（同框老报尾版双栏感）
      if(remembrances.length){
        rect(L,y,W,30,paperAlt);
        strokeRect(L,y,W,30,thin,1.2);
        text("✦  本报编者按  ·  号外手记  ✦",L+12,y+15,W-24,18,ink,800,"center",serif);
        y+=40;
        for(const fact of remembrances){
          const lines=wrap(fact,W-36,20,500,bodySerif);
          diamond(L+14,y+15,4.5,red);
          block(lines,L+30,y,W-36,20,30,ink,550,"left",bodySerif);
          y+=lines.length*30+8;
        }
        y+=10;
      }
      if(unlockedHonors.length>=2){
        dashedLine(L,y,R,y,thin,1.2,[6,5]);
        y+=16;
        text("特刊典藏 · 解锁的御主印记",L,y+12,W,21,ink,850,"center",serif);
        y+=36;
        const cols=3,gap=16,cell=(W-gap*(cols-1))/cols,pillH=44;
        unlockedHonors.forEach((h,idx)=>{
          const x=L+(idx%cols)*(cell+gap),v=y+Math.floor(idx/cols)*(pillH+14);
          const ang=(idx%2===0?-0.022:0.022);
          const col=idx%3===1?rule:red;
          rubberStamp(h.name,x,v,cell,{color:col,bg:idx%3===1?"rgba(38,30,23,0.06)":"rgba(158,36,29,0.065)",align:"center",size:19,angle:ang,prefix:"◆ "});
        });
        y+=Math.ceil(unlockedHonors.length/cols)*(pillH+14)+16;
      }
      if(answer){
        line(L,y,R,y,thin,1.2);
        pressArt("“"+answer+"”",L,y+44,W,46,{color:ink,emboss:"#fff8e8",ornament:true});
        y+=88;
        line(L,y,R,y,thin,1.2);
        y+=18;
      }

      // 复古报社出版声明框（真正的旧报纸底栏 Colophon）
      rect(L,y,W,104,paperAlt);
      strokeRect(L,y,W,104,rule,2);
      strokeRect(L+5,y+5,W-10,94,thin,1);
      text("【发行社】迦勒底人理保障机构通信社   ｜   【协办】达·芬奇工房   ｜   【版次】御主纪念特大号外",L+16,y+28,W-32,17,ink,750,"center");
      dashedLine(L+18,y+46,R-18,y+46,thin,1,[4,4]);
      text("御主自制纪念册   ·   非官方作品   ·   素材版权归原权利人所有",L+16,y+72,W-32,16,muted,500,"center");
      y+=104;

      const finalH=y;
      paint.splice(pageBgIdx,0,()=>{
        c.fillStyle=paper;c.fillRect(0,0,width,finalH);
      });
      // 紧随底色之后叠加贯穿整张报纸的纤维纹理（从头到尾 100% 一体化旧新闻纸！）
      paint.splice(pageBgIdx+1,0,()=>{
        if(!c.save||!c.rect||!c.clip)return;
        c.save();c.beginPath();c.rect(0,0,width,finalH);c.clip();
        const gx=c.createLinearGradient(0,0,width,0);
        gx.addColorStop(0,"rgba(128,96,54,0.16)");gx.addColorStop(0.05,"rgba(0,0,0,0)");
        gx.addColorStop(0.95,"rgba(0,0,0,0)");gx.addColorStop(1,"rgba(128,96,54,0.16)");
        c.fillStyle=gx;c.fillRect(0,0,width,finalH);
        let sv=48271;
        const rnd=()=>{sv=(sv*1664525+1013904223)>>>0;return sv/4294967296;};
        c.fillStyle="rgba(146,114,72,0.048)";
        for(let i=0;i<420;i++)c.fillRect(rnd()*width,rnd()*finalH,20+rnd()*80,1);
        c.fillStyle="rgba(92,68,38,0.06)";
        for(let i=0;i<780;i++)c.fillRect(rnd()*width,rnd()*finalH,1.4,1.4);
        c.restore();
      });
      return finalH;
    }

    // =========================================================================
    // 布局 3：dossier — 《人理机密档案卷》（彻底重构：暗桌平铺的拉绳牛皮纸绝密档案袋 + 逐页实体公文/蓝图鉴证单/三列大号3D宝箱证物袋/结案归档页）
    // 彻底告别左右双栏网页侧边栏！每一页都是实实在在摊开在迦勒底暗青桌面上的实体机密文件
    // =========================================================================
    function layoutDossier(){
      const deskBg="#151f2b";
      const SL=42,SR=1038,SW=SR-SL; // 实体纸件外框
      const IL=SL+44,IR=SR-34,IW=IR-IL; // 纸件安全文字区（左留装订孔空间）
      const kraft="#cbb289",kraftFlap="#d7c29e",paper="#f3ecdc",paperCard="#faf6eb",paperAlt="#e6dcc6";
      const ink="#191c22",muted="#575d68",navy="#193864",red="#a8231e",gold="#f0c86d",ice="#86d4ff",rule="#c5b69a";
      const pageBgIdx=paint.length;
      let y=28;

      // ---- 卷首：《绝密牛皮纸档案袋封面》（拉绳双圆扣 + 胶带拍立得 + 涂黑保密条 + 机密红章 + 建档回执）----
      const bagTop=y;
      const bagH=496;
      // 牛皮纸袋主体投影与底色
      dossierSheet(SL,bagTop,SW,bagH,{bg:kraft,border:"#9e8358",seed:55109});
      // 顶部梯形封口折盖 + 中央红线缠绕双圆扣
      poly([[SL,bagTop],[SR,bagTop],[SR,bagTop+68],[SR-46,bagTop+112],[SL+46,bagTop+112],[SL,bagTop+68]],kraftFlap);
      line(SL,bagTop+68,SL+46,bagTop+112,"#8a6c42",2);
      line(SL+46,bagTop+112,SR-46,bagTop+112,"#8a6c42",2);
      line(SR-46,bagTop+112,SR,bagTop+68,"#8a6c42",2);
      stringTie(width/2,bagTop+112);

      // 折盖顶部机密档案抬头
      text("CHALDEA SECURITY ARCHIVE  ·  TOP SECRET",SL+28,bagTop+34,540,18,"#3d2e1a",800);
      text(headerTag,SR-380,bagTop+34,352,18,"#4b3922",750,"right");
      text("绝密卷宗 · 仅限御主本人启封",SL+28,bagTop+60,420,16,"#7d221c",750);

      // 左侧：和纸胶带拍立得照片（背后斜露 FGO 职阶实体卡背）+ 左上角金属回形针
      const fav0=favorites[0];
      const photoCap=fav0?.name?fav0.name:"中意从者留影";
      const photoSub=fav0?("Lv."+fmt(fav0.level)+" · 宝具"+fmt(fav0.np_level)+(fav0.grand?" · 戴冠":"")):"";
      tapedPolaroid(SL+34,bagTop+142,262,322,portraitKey,photoCap,photoSub);
      paperClip(SL+52,bagTop+142,-0.18);

      // 右侧：档案袋主体信息区（涂黑保密编号 + FgoBrush 墨黑手书大题 + 贴纸建档回执单 + 倾斜红印）
      const rx0=SL+330,rw0=SR-rx0-28;
      // 涂黑保密条编号行
      text("CASE NO.",rx0,bagTop+156,104,16,"#4d3a22",800);
      redactedBar(rx0+104,bagTop+145,112,22);
      text((jp?"JP-":"CN-")+(a.created_day?str(a.created_day).slice(0,4):"ARCH"),rx0+226,bagTop+156,130,17,"#3d2e1a",800);
      rubberStamp("TOP SECRET · 绝密",rx0+rw0-232,bagTop+138,232,{color:red,bg:"rgba(168,35,30,0.10)",align:"right",size:18,angle:0.055,prefix:""});

      pressArt(heroTitle,rx0,bagTop+216,rw0,60,{align:"left",color:"#1b1510",emboss:"#e5d3b0"});
      line(rx0,bagTop+254,rx0+rw0,bagTop+254,"#7e623a",2);

      // 贴在档案袋上的米白打字机建档回执单
      const slipY=bagTop+268,slipH=198;
      rect(rx0,slipY,rw0,slipH,paperCard);
      strokeRect(rx0,slipY,rw0,slipH,"#9e8662",1.5);
      rect(rx0,slipY,rw0,36,"#252c36");
      text(annivLabel+"  //  MASTER DOSSIER",rx0+14,slipY+18,friendCode?rw0-270:rw0-28,16,"#f3e6cc",750);
      if(friendCode){
        text("好友 ID  "+friendCode,rx0+rw0-252,slipY+18,238,16,"#f6d486",800,"right",displayNum);
      }

      if(nameAllowed&&nickname){
        text("建档代号："+nickname,rx0+16,slipY+62,rw0-244,24,ink,850,"left",serif);
      }else{
        text("建档代号：匿名御主",rx0+16,slipY+62,rw0-244,22,muted,750,"left",serif);
      }
      rubberStamp(subHonor,rx0+rw0-228,slipY+44,218,{color:red,align:"right",size:17,angle:-0.032});
      dashedLine(rx0+14,slipY+94,rx0+rw0-14,slipY+94,rule,1.1,[5,4]);

      const meta=[
        ["建档日期",day(a.created_day)||"—"],
        ["同行天数",num(a.tenure_days)?fmt(a.tenure_days)+" 天":"—"],
        ["累计登录",num(a.total_login_days)?fmt(a.total_login_days)+" 天":"—"],
        ["连续登录",num(a.consecutive_login_days)?fmt(a.consecutive_login_days)+" 天":"—"],
      ];
      const mW=(rw0-28)/4;
      meta.forEach(([k,v],idx)=>{
        const mx=rx0+14+idx*mW;
        if(idx>0)line(mx,slipY+104,mx,slipY+184,rule,1);
        text(k,mx+6,slipY+120,mW-12,15,muted,650,"center");
        text(v,mx+6,slipY+158,mW-12,24,ink,850,"center",displayNum);
      });
      y=bagTop+bagH+56;

      // ---- 附件一：《DOC-01 · 英灵名册核验》（棉纸公文 + 装订孔 + 收集红框 + 2×3 养成格 + 3×3 宽幅九职阶）----
      if(hasCollection){
        const sTop=y,sBgIdx=paint.length;
        y+=26;
        pressArt("英灵名册核验",IL,y+20,IW-300,42,{align:"left",color:ink,emboss:"#fffaf0"});
        rubberStamp(secBadges.archive,IR-280,y+2,280,{color:red,align:"right",size:18,angle:-0.03});
        line(IL,y+50,IR,y+50,navy,2.2);
        y+=68;

        // 上半：左收集大框 | 右 2×3 养成核验格（含戴冠角色！）
        const colLW=378,colRX=IL+colLW+20,colRW=IR-colRX;
        let ly1=y,ry1=y;
        if(collection){
          rect(IL,ly1,colLW,224,paperCard);
          strokeRect(IL,ly1,colLW,224,navy,1.8);
          strokeRect(IL+5,ly1+5,colLW-10,214,rule,1);
          text("已登记录入灵基总数",IL+16,ly1+26,colLW-32,17,muted,700,"center");
          text(ownedText,IL+16,ly1+74,colLW-32,48,ink,900,"center",displayNum);
          if(collectRatio!=null){
            text("图鉴收集率 "+(collectRatio*100).toFixed(2)+"%",IL+16,ly1+122,colLW-32,24,red,850,"center",serif);
          }
          dashedLine(IL+18,ly1+150,IL+colLW-18,ly1+150,rule,1.1,[4,4]);
          if(num(collection.owned_ssr_types)){
            text("五星从者 "+fmt(collection.owned_ssr_types)+" 位",IL+16,ly1+174,colLW-32,19,navy,750,"center");
          }
          if(fav0){
            text("核心关注："+fav0.name+" · 羁绊 "+fmt(fav0.bond_level),IL+16,ly1+202,colLW-32,17,muted,650,"center");
          }
          ly1+=236;
        }
        if(marks.length){
          const gW=(colRW-14)/2,gH=marks.length<=4?104:68;
          marks.forEach(([k,v],idx)=>{
            const mx=colRX+(idx%2)*(gW+14),my=ry1+Math.floor(idx/2)*(gH+14);
            rect(mx,my,gW,gH,paperCard);
            strokeRect(mx,my,gW,gH,rule,1.2);
            rect(mx,my,5,gH,idx===2?red:navy);
            text(k,mx+18,my+gH/2,gW-114,20,muted,700);
            text(fmt(v),mx+gW-94,my+gH/2,80,34,ink,900,"right",displayNum);
          });
          ry1+=Math.ceil(marks.length/2)*(gH+14)+4;
        }
        y=Math.max(ly1,ry1)+10;

        // 按星级齐备清点条（5★..0★ 已集/实装 + 缺 X / 全齐）
        if(rarityRows.length){
          text("各星级灵基齐备清点  //  BY RARITY",IL,y+12,IW,17,navy,800);
          y+=28;
          const rg=10,rw=(IW-rg*(rarityRows.length-1))/rarityRows.length,rh=78;
          rarityRows.forEach((rr,idx)=>{
            const rx0=IL+idx*(rw+rg);
            rect(rx0,y,rw,rh,paperCard);
            strokeRect(rx0,y,rw,rh,rule,1.1);
            rect(rx0,y,rw,3,rr.miss===0?"#246e48":navy);
            text(rr.label,rx0+4,y+20,rw-8,16,navy,800,"center",displayNum);
            const cntTxt=rr.released>0?fmt(rr.owned)+"/"+fmt(rr.released):fmt(rr.owned);
            text(cntTxt,rx0+4,y+43,rw-8,19,ink,850,"center",displayNum);
            const missTxt=rr.miss===0?"全齐":rr.miss>0?"缺 "+fmt(rr.miss):"已持有";
            text(missTxt,rx0+4,y+65,rw-8,15,rr.miss===0?"#246e48":red,750,"center");
          });
          y+=rh+16;
        }

        // 下半：3×3 舒展宽幅九职阶证物格（编号 CLS-01..09，含 EXⅠ、EXⅡ）
        if(collection?.by_class){
          text("九职阶灵基清点明细  //  CLASS INVENTORY",IL,y+12,IW,17,navy,800);
          y+=28;
          const cg=12,cw=(IW-cg*2)/3,ch=72;
          classes.forEach(([field,cid,label],idx)=>{
            const cx=IL+(idx%3)*(cw+cg),cy=y+Math.floor(idx/3)*(ch+cg);
            rect(cx,cy,cw,ch,paperCard);
            strokeRect(cx,cy,cw,ch,rule,1.1);
            art("class-"+cid,cx+12,cy+12,48,48);
            text("CLS-"+pad(idx+1),cx+70,cy+22,96,14,muted,700);
            text(label,cx+70,cy+48,110,21,ink,800);
            const n=collection.by_class[field]??(data.collection_complete?0:null);
            text(fmt(n),cx+cw-88,cy+38,74,30,red,900,"right",displayNum);
          });
          y+=3*(ch+cg)+12;
        }
        y+=16;
        const sEnd=y;
        paint.splice(sBgIdx,0,()=>{
          // 底层实体棉纸公文（含顶部页签与双装订孔）
        });
        // 将实体纸件绘制插入 sBgIdx（先画纸件再画其上的全部文字）
        const tabY=sTop,tabH=sEnd-sTop;
        const beforeLen=paint.length;
        dossierSheet(SL,tabY,SW,tabH,{bg:paper,border:rule,tab:"DOC-01 · 英灵名册核验",tabW:256,tabBg:paperAlt,seed:10111,holes:true});
        const added=paint.splice(beforeLen);
        paint.splice(sBgIdx,0,...added);
        y=sEnd+56;
      }

      // ---- 附件二：《召唤蓝图鉴证单》+《DOC-02 · 卡池证物夹》（深蓝观测图纸 + 微黄双列证据纸，形成强烈材质反差！）----
      if(hasSummon){
        // 2A：迦勒底管制室深蓝图纸回执单（summon + gate 极淡蓝图底纹 + 金属回形针）
        const bpTop=y,bpBgIdx=paint.length;
        y+=26;
        text("CHALDEA SUMMON BLUEPRINT  //  圣晶石召唤观测回执单",IL,y+12,IW-280,17,ice,750);
        rubberStamp(secBadges.summon,IR-268,y-6,268,{color:"#ff9b94",bg:"rgba(176,39,34,0.24)",align:"right",size:17,angle:0.032});
        line(IL,y+34,IR,y+34,"rgba(134,212,255,0.34)",1.4);
        y+=52;

        const bpLW=504,bpRX=IL+bpLW+24,bpRW=IR-bpRX;
        let bly=y,bry=y;

        // 蓝图左半：发光星门双环「幸运 A」+ 超大烫金「437 位五星」绝对视觉 C 位 + 双出率对照
        if(luckGrade||num(s.rate_before)||num(s.rate_after)||ssrTotal!=null){
          const hasHeroSsr=ssrTotal!=null;
          const bpBoxH=hasHeroSsr?246:196;
          tacticalPanel(IL,bly,bpLW,bpBoxH,{bg:"rgba(8,22,44,0.74)",border:"rgba(240,200,109,0.50)",accent:gold});
          sceneOverlay("gate",IL+74,bly+bpBoxH/2,154,154,0.36,"screen");
          ring(IL+74,bly+bpBoxH/2,54,gold,2.6,"rgba(6,16,32,0.88)");
          ring(IL+74,bly+bpBoxH/2,46,"rgba(134,212,255,0.45)",1,null);
          text("幸运",IL+20,bly+bpBoxH/2-26,108,17,ice,700,"center");
          text(luckGrade||"待启",IL+20,bly+bpBoxH/2+14,108,luckGrade?42:22,gold,900,"center",displayNum);

          calligraphyArt(secBadges.luck,IL+148,bly+36,bpLW-164,34,{align:"left",wings:false});
          if(hasHeroSsr){
            // 头等 C 位金色高光条：超大号双出货率（扣除福袋保底 & 含福袋保底）
            const hY=bly+64,hH=96;
            rect(IL+146,hY,bpLW-162,hH,"rgba(240,200,109,0.14)");
            rect(IL+146,hY,5,hH,gold);
            radialGlow(IL+276,hY+44,88,"rgba(255,210,102,0.22)");
            calligraphyArt(percent(s.rate_after),IL+160,hY+38,168,38,{align:"left",family:displayNum,skew:false,weight:900});
            text("扣除福袋保底后",IL+160,hY+76,168,15,"#ffeab6",650);
            line(IL+330,hY+14,IL+330,hY+hH-14,"rgba(240,200,109,0.36)",1.2);
            text(percent(s.rate_before),IL+342,hY+38,bpLW-360,32,gold,900,"left",displayNum);
            text("含福袋保底",IL+342,hY+76,bpLW-360,15,"#dcebfa",600);

            // 下方五星数量对照
            const rY=bly+176;
            text("累计抽到五星",IL+148,rY+12,162,15,"#a8c4e4",600);
            text(fmt(ssrTotal)+" 五星",IL+148,rY+42,162,28,"#ffffff",900,"left",displayNum);
            line(IL+322,rY+4,IL+322,rY+56,"rgba(134,212,255,0.25)",1);
            text("扣福袋保底",IL+338,rY+12,150,15,"#a8c4e4",600);
            text(fmt(ssrAfter!=null?ssrAfter:ssrTotal)+" 五星",IL+338,rY+42,150,26,"#ffeab6",850,"left",displayNum);
          }else{
            line(IL+148,bly+72,IL+bpLW-18,bly+72,"rgba(134,212,255,0.25)",1);
            text(percent(s.rate_after),IL+148,bly+116,172,40,"#ffffff",900,"left",displayNum);
            text("扣除福袋保底",IL+148,bly+156,172,16,"#a8c4e4",550);
            line(IL+328,bly+94,IL+328,bly+168,"rgba(134,212,255,0.25)",1);
            text(percent(s.rate_before),IL+342,bly+116,144,32,gold,850,"center",displayNum);
            text("含福袋保底",IL+342,bly+156,144,16,"#a8c4e4",550,"center");
          }
          bly+=bpBoxH+14;
          for(const note of luckNotes){
            const nl=wrap(note,bpLW-6,18,500,bodySerif);
            block(nl,IL+3,bly,bpLW-6,18,27,"#dcebfa",500,"left",bodySerif);
            bly+=nl.length*27+6;
          }
        }

        // 蓝图右半：打字机式召唤抽数、五星获取与福袋清点表
        text("SUMMON LOG  ·  召唤清点记录",bpRX,bry+12,bpRW,17,gold,800);
        bry+=32;
        if((pullsAllowed&&[s.pulls,s.year_pulls,s.friend_pulls].some(num))||ssrTotal!=null){
          const logRows=[
            ...(pullsAllowed&&num(s.pulls)?[["累计圣晶石召唤",fmt(s.pulls)+" 抽"]]:[]),
            ...(pullsAllowed&&num(s.year_pulls)?[[yearStr+"至少",fmt(s.year_pulls)+" 抽"]]:[]),
            ...(ssrTotal!=null?[["累计抽到五星",fmt(ssrTotal)+" 五星"]]:[]),
            ...(pullsAllowed&&num(s.friend_pulls)?[["友情召唤",fmt(s.friend_pulls)+" 抽"]]:[]),
          ];
          for(const [k,v] of logRows){
            text(k,bpRX,bry+20,174,18,"#b3cde8",600);
            text(v,bpRX+170,bry+20,bpRW-170,25,k==="累计抽到五星"?"#ffe69c":gold,850,"right",displayNum);
            dashedLine(bpRX,bry+42,bpRX+bpRW,bry+42,"rgba(134,212,255,0.24)",1,[4,4]);
            bry+=44;
          }
          const xNotes=[];
          if(pullsAllowed&&s.cross_year_pulls>0)xNotes.push("跨年 "+fmt(s.cross_year_pulls)+" 抽");
          if(pullsAllowed&&s.unknown_pulls>0)xNotes.push("年份不明 "+fmt(s.unknown_pulls)+" 抽");
          if(xNotes.length){text(xNotes.join(" · ")+"，未计入单年。",bpRX,bry+16,bpRW,16,"#98b7d8",500);bry+=34;}
        }
        if(num(s.bags)){
          tacticalPanel(bpRX,bry+8,bpRW,116,{bg:"rgba(240,200,109,0.16)",border:"rgba(240,200,109,0.68)",accent:gold});
          text("LUCKY BAG  ·  福袋专项核查",bpRX+14,bry+26,bpRW-28,14,gold,800);
          dashedLine(bpRX+12,bry+40,bpRX+bpRW-12,bry+40,"rgba(240,200,109,0.36)",1,[4,4]);
          art("item-4001",bpRX+14,bry+54,54,54);
          text(fmt(s.bags)+" 个福袋",bpRX+78,bry+72,bpRW-90,40,"#ffe8a6",900,"left",displayNum);
          const bagSub=num(s.year_bags)&&s.year_bags>0?yearStr+"至少 "+fmt(s.year_bags)+" 个":bags[0]?.name?"最近："+bags[0].name:"累计开启福袋召唤";
          text(wrap(bagSub,bpRW-90,16,600)[0]||"",bpRX+78,bry+106,bpRW-90,16,"#dcebfa",600,"left");
          bry+=134;
        }
        y=Math.max(bly,bry)+26;
        const bpEnd=y;
        paint.splice(bpBgIdx,0,()=>{
          if(c.save){
            c.save();c.shadowColor="rgba(0,4,12,0.58)";c.shadowBlur=22;c.shadowOffsetY=8;
            c.fillStyle="#0e203a";c.fillRect(SL,bpTop,SW,bpEnd-bpTop);
            c.restore();
          }else{c.fillStyle="#0e203a";c.fillRect(SL,bpTop,SW,bpEnd-bpTop);}
          if(c.save&&c.rect&&c.clip){
            c.save();c.beginPath();c.rect(SL,bpTop,SW,bpEnd-bpTop);c.clip();
            const sImg=scenePic("summon");
            if(sImg){
              c.globalAlpha=0.18;
              const sc=Math.max(SW/sImg.naturalWidth,(bpEnd-bpTop)/sImg.naturalHeight);
              c.drawImage(sImg,SL+(SW-sImg.naturalWidth*sc)/2,bpTop,sImg.naturalWidth*sc,sImg.naturalHeight*sc);
            }
            c.globalAlpha=1;
            // 蓝图极淡网格线
            c.strokeStyle="rgba(134,212,255,0.065)";c.lineWidth=1;
            for(let gx=SL+36;gx<SR;gx+=36){c.beginPath();c.moveTo(gx,bpTop);c.lineTo(gx,bpEnd);c.stroke();}
            for(let gy=bpTop+36;gy<bpEnd;gy+=36){c.beginPath();c.moveTo(SL,gy);c.lineTo(SR,gy);c.stroke();}
            c.restore();
          }
          c.strokeStyle="rgba(134,212,255,0.48)";c.lineWidth=1.8;
          c.beginPath();c.moveTo(SL,bpTop);c.lineTo(SR,bpTop);c.lineTo(SR,bpEnd);c.lineTo(SL,bpEnd);c.closePath();c.stroke();
          c.strokeStyle="rgba(240,200,109,0.28)";c.lineWidth=1;
          c.beginPath();c.moveTo(SL+6,bpTop+6);c.lineTo(SR-6,bpTop+6);c.lineTo(SR-6,bpEnd-6);c.lineTo(SL+6,bpEnd-6);c.closePath();c.stroke();
        });
        paperClip(SR-48,bpTop,0.16);
        y=bpEnd+48;

        // 2B：微黄卡池证物夹（左右双列并排：历年 TOP 3 | 今年 TOP 3，缺图用官方剧情召唤横幅！）
        if(poolsAll.length||poolsYear.length){
          const pTop=y,pBgIdx=paint.length;
          y+=24;
          const twoCols=poolsAll.length>0&&poolsYear.length>0;
          const colW=twoCols?(IW-22)/2:IW;
          const drawPoolCol=(x0,heading,codePref,list)=>{
            let cy=y;
            rect(x0,cy,colW,34,"#242c38");
            rect(x0,cy,6,34,red);
            text(heading,x0+16,cy+17,colW-26,18,"#f7efdf",800,"left",serif);
            cy+=44;
            list.forEach((p,idx)=>{
              const ch=104;
              rect(x0,cy,colW,ch,paperCard);
              strokeRect(x0,cy,colW,ch,rule,1.2);
              const bw=twoCols?188:254;
              const got=id(p.image_id)&&art(stampPrefix+p.image_id,x0+10,cy+10,bw,84);
              if(!got)drawPoolFallback(x0+10,cy+10,bw,84,52,paperAlt);
              strokeRect(x0+10,cy+10,bw,84,"rgba(25,28,34,0.34)",1);
              text(codePref+(idx+1)+" · "+poolRankLabel(p,idx),x0+bw+22,cy+26,colW-bw-32,19,red,850,"left",serif);
              const pn=wrap(p.name||"未收录新卡池",colW-bw-32,18,650).slice(0,2);
              block(pn,x0+bw+22,cy+46,colW-bw-32,18,25,ink,650);
              cy+=ch+10;
            });
            return cy;
          };
          let py1=y,py2=y;
          if(poolsAll.length)py1=drawPoolCol(IL,"历年抽得最多的卡池 TOP 3","EV-A",poolsAll);
          if(poolsYear.length)py2=drawPoolCol(twoCols?IL+colW+22:IL,yearStr+"抽得最多的卡池 TOP 3","EV-B",poolsYear);
          y=Math.max(py1,py2)+18;
          const pEnd=y;
          const beforeLen=paint.length;
          dossierSheet(SL,pTop,SW,pEnd-pTop,{bg:paper,border:rule,tab:"DOC-02 · 召唤卡池证物夹",tabW:280,tabBg:paperAlt,seed:20221,holes:true});
          const added=paint.splice(beforeLen);
          paint.splice(pBgIdx,0,...added);
          y=pEnd+56;
        }
      }

      // ---- 附件三：《DOC-03 · 达·芬奇工房核销单 & 证物箱开箱清点（3 列大号 3D 敞开宝箱 + 全 9 项素材！）》----
      if(hasWorkshop){
        const wTop=y,wBgIdx=paint.length;
        y+=26;
        pressArt("达·芬奇工房核销单",IL,y+20,IW-300,42,{align:"left",color:ink,emboss:"#fffaf0"});
        rubberStamp(secBadges.workshop,IR-286,y+2,286,{color:navy,bg:"rgba(25,56,100,0.08)",align:"right",size:18,angle:-0.025});
        line(IL,y+50,IR,y+50,navy,2.2);
        y+=66;

        // 财务核销大栏：左养成估算 | 右仓库现存
        if(num(cost.qp)||num(data.qp)){
          rect(IL,y,IW,94,paperCard);
          strokeRect(IL,y,IW,94,rule,1.4);
          rect(IL,y,6,94,red);
          art("item-1",IL+18,y+19,56,56);
          if(num(cost.qp)){
            text("养成累计耗费估算（核销总额）",IL+86,y+28,420,17,muted,700);
            text(fmt(cost.qp)+" QP",IL+86,y+64,430,34,red,900,"left",displayNum);
          }
          if(num(data.qp)){
            line(IL+526,y+16,IL+526,y+78,rule,1.2);
            text("当前仓库结余",IL+546,y+28,IW-562,17,muted,700);
            text(fmt(data.qp)+" QP",IL+546,y+64,IW-562,30,ink,850,"left",displayNum);
          }
          y+=108;
        }
        // 成长资源合计核销表（全宽醒目大字「合计」+ 已用/剩余）
        if(resList.length){
          rect(IL,y,IW,32,navy);
          text("【成长资源合计核销】PRECIOUS RESOURCES TOTAL",IL+12,y+16,IW-24,16,"#f8efe0",800);
          y+=40;
          const rGap=10,rW=(IW-rGap*(resList.length-1))/resList.length,rH=134;
          resList.forEach(([key,n,label,v],idx)=>{
            const ux=IL+idx*(rW+rGap);
            rect(ux,y,rW,rH,paperCard);
            strokeRect(ux,y,rW,rH,rule,1.3);
            rect(ux,y,rW,4,navy);
            art("item-"+n,ux+10,y+12,42,42);
            text(label,ux+58,y+33,rW-66,17,ink,850);
            const tot=resTotal(v);
            const mainTxt=tot!=null?"合计 "+fmt(tot):(key==="unregistered_spirit"&&num(v.exchange_count)?"换 "+fmt(v.exchange_count)+" 次":"用 "+fmt(v.represented_consumed));
            text(mainTxt,ux+8,y+76,rW-16,26,red,900,"center",displayNum);
            dashedLine(ux+12,y+98,ux+rW-12,y+98,rule,1,[4,4]);
            text(resDetail(key,v),ux+8,y+116,rW-16,15,muted,650,"center");
          });
          y+=rH+22;
        }

        // 战利品证物箱清点：三列横向大证物箱（无突兀黑底！暖纸标本窗 + 柔光底座 + 大号 3D 敞开宝箱 + 全 9 项素材！）
        if(matGroups.length){
          dashedLine(IL,y,IR,y,rule,1.4,[6,5]);
          y+=18;
          text("【证物库清点】战利品证物箱 · 金/银/铜消耗前三",IL,y+16,IW-270,21,ink,850,"left",serif);
          rubberStamp(secBadges.materials,IR-260,y-2,260,{color:red,align:"right",size:17,angle:0.028});
          y+=48;

          const cols=matGroups.length;
          const gGap=14,cW=(IW-gGap*(cols-1))/cols;
          let maxCardH=0;
          const cardHeights=matGroups.map(([list])=>286+list.slice(1,3).length*64+14);
          maxCardH=Math.max(...cardHeights);

          matGroups.forEach(([list,label,fg,kind],idx)=>{
            const cx=IL+idx*(cW+gGap);
            const m1=list[0],subs=list.slice(1,3);
            rect(cx,y,cW,maxCardH,paperCard);
            strokeRect(cx,y,cW,maxCardH,rule,1.4);
            rect(cx,y,cW,5,fg);

            // 顶部温润档案标本窗（浅牛皮暖底 + 柔和金属光晕，彻底去黑块！）+ 大号 3D 敞开宝箱 + 悬浮 No.1 素材！
            const winH=182;
            rect(cx+10,y+12,cW-20,winH,"#eae0cb");
            strokeRect(cx+10,y+12,cW-20,winH,rule,1.2);
            dashedRect(cx+14,y+16,cW-28,winH-8,"rgba(122,102,72,0.34)",1,[5,4]);
            const glowHue=kind==="gold"?"rgba(218,158,52,0.36)":kind==="silver"?"rgba(116,154,196,0.34)":"rgba(176,104,58,0.32)";
            radialGlow(cx+cW/2,y+114,76,glowHue);
            text(label+"证物",cx+20,y+30,110,14,muted,750);
            drawRealChest(kind,cx+cW/2,y+winH-6,0.40);
            art("item-"+m1.id,cx+cW/2-30,y+24,60,60);

            // No.1 主项信息
            text("No.1 · "+m1.name,cx+12,y+214,cW-24,20,ink,850,"center",serif);
            text(fmt(m1.count)+" 个",cx+12,y+244,cW-24,26,fg,900,"center",displayNum);
            if(str(m1.servant_name)){
              text("大户："+m1.servant_name+"（"+fmt(m1.servant_count)+"）",cx+12,y+272,cW-24,16,muted,600,"center");
            }

            // 02 & 03 完整两行证据清单（每行双层：名称+数量 / 头号消耗者）
            let sy=y+292;
            subs.forEach((sm,si)=>{
              dashedLine(cx+12,sy,cx+cW-12,sy,rule,1,[4,4]);
              text("0"+(si+2),cx+12,sy+20,28,15,fg,850,"center",displayNum);
              art("item-"+sm.id,cx+40,sy+12,38,38);
              text(sm.name,cx+84,sy+22,cW-176,17,ink,750);
              text(fmt(sm.count),cx+cW-90,sy+22,78,19,fg,850,"right",displayNum);
              if(str(sm.servant_name)){
                text(sm.servant_name+" · "+fmt(sm.servant_count)+" 个",cx+84,sy+46,cW-96,15,muted,550);
              }
              sy+=64;
            });
          });
          y+=maxCardH+16;
        }
        y+=12;
        const wEnd=y;
        const beforeLen=paint.length;
        dossierSheet(SL,wTop,SW,wEnd-wTop,{bg:paper,border:rule,tab:"DOC-03 · 工房核销与证物库",tabW:290,tabBg:paperAlt,seed:30331,holes:true});
        const added=paint.splice(beforeLen);
        paint.splice(wBgIdx,0,...added);
        y=wEnd+56;
      }

      // ---- 附件四：《DOC-04 · 羁绊证物夹 & 终章作战卷宗》（全幅宽裕展示，彻底告别窄框挤字！）----
      if(hasBond||hasBattle){
        const bTop=y,bBgIdx=paint.length;
        y+=26;
        if(hasBond){
          pressArt("契约礼装物证夹",IL,y+20,IW-290,40,{align:"left",color:ink,emboss:"#fffaf0"});
          rubberStamp(secBadges.bond,IR-276,y+2,276,{color:navy,bg:"rgba(25,56,100,0.08)",align:"right",size:18,angle:-0.024});
          line(IL,y+50,IR,y+50,navy,2);
          y+=64;

          const bTags=[num(album?.currently_held_bond_ces)?"珍藏羁绊礼装 "+fmt(album.currently_held_bond_ces)+" 张":"",num(r.bond15)?"羁绊 15+ 共 "+fmt(r.bond15)+" 位":"",jp&&num(r.bond16)?"羁绊 16+ 共 "+fmt(r.bond16)+" 位":""].filter(Boolean).join("   ·   ");
          if(bTags){text(bTags,IL,y+12,IW,20,red,800);y+=36;}

          // 左右并排两张宽幅羁绊礼装证物卡（每张 450px 宽，超长从者名与日期完全不挤不碰边！）
          if(bondShown.length){
            const bCols=bondShown.length,bGap=16,bW=(IW-bGap*(bCols-1))/bCols,bH=124;
            bondShown.forEach((m,idx)=>{
              const bx=IL+idx*(bW+bGap);
              rect(bx,y,bW,bH,paperCard);
              strokeRect(bx,y,bW,bH,rule,1.3);
              if(!art("ce-"+m.id,bx+12,y+14,96,96)){rect(bx+12,y+14,96,96,paperAlt);text("礼装",bx+16,y+62,88,18,muted,600,"center");}
              strokeRect(bx+12,y+14,96,96,navy,1);
              text(bondShown.length>1?(idx?"最近归档证物":"最早归档证物"):"珍藏礼装证物",bx+122,y+26,bW-138,16,red,800);
              const mn=wrap(m.name||"羁绊礼装",bW-138,21,800).slice(0,2);
              block(mn,bx+122,y+42,bW-138,21,28,ink,800);
              text(str(m.servant_name)+" · "+day(m.day),bx+122,y+106,bW-138,17,muted,600);
            });
            y+=bH+14;
          }
          if(bondYears.length){
            rect(IL,y,IW,44,paperAlt);
            strokeRect(IL,y,IW,44,rule,1);
            const yLine=bondYears.map(v=>v.year+"年:"+fmt(v.count)).join("   ");
            text("历年归档："+yLine,IL+14,y+22,IW-28,17,ink,650);
            y+=58;
          }
        }
        if(hasBattle){
          if(hasBond){dashedLine(IL,y,IR,y,rule,1.4,[6,5]);y+=22;}
          pressArt("特异点出击日志",IL,y+20,IW-290,40,{align:"left",color:ink,emboss:"#fffaf0"});
          rubberStamp(secBadges.battle,IR-276,y+2,276,{color:red,align:"right",size:18,angle:0.025});
          line(IL,y+50,IR,y+50,navy,2);
          y+=64;

          if(questRows.length){
            const qGap=12,qW=(IW-qGap*(questRows.length-1))/questRows.length,qH=84;
            questRows.forEach(([label,q],idx)=>{
              const qx=IL+idx*(qW+qGap);
              rect(qx,y,qW,qH,paperCard);
              strokeRect(qx,y,qW,qH,rule,1.2);
              rect(qx,y,qW,4,navy);
              text(label,qx+12,y+22,qW-24,15,navy,800);
              text(q.name,qx+12,y+46,qW-116,18,ink,750);
              text(fmt(q.count)+" 次",qx+qW-108,y+56,96,24,red,900,"right",displayNum);
            });
            y+=qH+16;
          }
          if(hasRaid){
            rect(IL,y,IW,90,"#112038");
            strokeRect(IL+4,y+4,IW-8,82,"rgba(240,200,109,0.48)",1);
            art("war-407",IL+16,y+16,184,58);
            text("终章作战简报  ·  支柱七树战",IL+216,y+30,440,24,"#ffe8a6",850,"left",serif);
            text("经核验，全线追忆战累计通关 "+fmt(raid.total)+" 次",IL+216,y+64,520,20,"#ffffff",700);
            text(fmt(raid.total)+" 次",IR-160,y+46,144,34,gold,900,"right",displayNum);
            y+=100;
            const pillars=rows(raid.pillars);
            const pGap=10,pW=(IW-pGap*3)/4,pH=64;
            pillars.forEach((p,idx)=>{
              const px=IL+(idx%4)*(pW+pGap),py=y+Math.floor(idx/4)*(pH+pGap);
              rect(px,py,pW,pH,paperCard);
              strokeRect(px,py,pW,pH,rule,1.1);
              art("class-"+p.class_id,px+8,py+14,36,36);
              text(p.name,px+50,py+22,pW-58,15,muted,700);
              text(fmt(p.count)+" 次",px+50,py+46,pW-58,20,navy,850,"left",displayNum);
            });
            y+=Math.ceil(pillars.length/4)*(pH+pGap)+12;
          }
          if(hasGrandDuel){
            rect(IL,y,IW,64,navy);
            art("class-1001",IL+14,y+12,40,40);
            text("冠位作战简报  ·  冠位钻研战",IL+66,y+32,460,22,"#ffe8a6",850,"left",serif);
            text(fmt(grandDuel.total)+" 次",IR-170,y+32,154,30,gold,900,"right",displayNum);
            y+=76;
            const gdRows=rows(grandDuel.classes);
            const gGap=10,gW=(IW-gGap*2)/3,gH=56;
            gdRows.forEach((g,idx)=>{
              const gx=IL+(idx%3)*(gW+gGap),gy=y+Math.floor(idx/3)*(gH+gGap);
              rect(gx,gy,gW,gH,paperCard);
              strokeRect(gx,gy,gW,gH,rule,1.1);
              art("class-"+g.class_id,gx+10,gy+10,36,36);
              text(g.name,gx+54,gy+28,96,17,ink,700);
              text(fmt(g.clear)+" 次",gx+gW-110,gy+28,98,20,navy,850,"right",displayNum);
            });
            y+=Math.ceil(gdRows.length/3)*(gH+gGap)+10;
          }
        }
        y+=14;
        const bEnd=y;
        const beforeLen=paint.length;
        dossierSheet(SL,bTop,SW,bEnd-bTop,{bg:paper,border:rule,tab:"DOC-04 · 羁绊与作战卷宗",tabW:286,tabBg:paperAlt,seed:40441,holes:true});
        const added=paint.splice(beforeLen);
        paint.splice(bBgIdx,0,...added);
        y=bEnd+56;
      }

      // ---- 可选全宽助战编成附录（同样作为独立实体纸件）----
      if(hasSupports){
        const supTop=y,supBgIdx=paint.length;
        y+=20;
        y=drawSupportsBlock(y,{
          left:IL,right:IR,accent:navy,gold:"#b5791a",ink,muted,rule,cardBg:paperCard,cardBorder:rule,
          grandBg:"#101d32",grandInk:"#ffffff",grandSub:"#c3d9f2",
          header:(t,e,h,yp,ic)=>{
            art(ic,IL,yp+4,32,32);
            pressArt("APPENDIX · "+t,IL+42,yp+20,420,34,{align:"left",color:ink,emboss:"#fffaf0"});
            rubberStamp(h,IR-264,yp+2,264,{color:red,align:"right",size:17,angle:0.025});
            line(IL,yp+48,IR,yp+48,navy,2);
            return yp+64;
          }
        });
        const supEnd=y+10;
        const beforeLen=paint.length;
        dossierSheet(SL,supTop,SW,supEnd-supTop,{bg:paper,border:rule,tab:"DOC-05 · 助战编成附录",tabW:268,tabBg:paperAlt,seed:50551,holes:true});
        const added=paint.splice(beforeLen);
        paint.splice(supBgIdx,0,...added);
        y=supEnd+56;
      }

      // ---- 封底：《结案归档核准回执》（压轴实体牛皮纸结案单 + 手盖朱红印记 + 核准归档戳 + 墨笔落款）----
      const cTop=y,cBgIdx=paint.length;
      y+=28;
      text("CHALDEA CASE CLOSURE  //  结案归档核准回执",IL,y+12,500,17,"#4b3820",800);
      redactedBar(IR-196,y+2,92,20);
      text("VERIFIED",IR-96,y+12,96,16,red,850,"right");
      line(IL,y+34,IR,y+34,"#7e623a",2);
      y+=52;

      if(remembrances.length){
        text("档案员批注 · 关键纪要",IL,y+12,IW,20,"#3b2b18",800,"left",serif);
        y+=36;
        for(const fact of remembrances){
          const lines=wrap(fact,IW-30,20,550,bodySerif);
          diamond(IL+10,y+15,4.5,red);
          block(lines,IL+26,y,IW-30,20,30,ink,550,"left",bodySerif);
          y+=lines.length*30+8;
        }
        y+=10;
      }
      if(unlockedHonors.length>=2){
        dashedLine(IL,y,IR,y,"#8e734c",1.2,[6,5]);
        y+=18;
        text("解锁的御主印记",IL,y+12,IW,21,"#3b2b18",850,"left",serif);
        y+=36;
        const cols=3,gap=16,cell=(IW-gap*(cols-1))/cols,pillH=44;
        unlockedHonors.forEach((h,idx)=>{
          const ux=IL+(idx%cols)*(cell+gap),uv=y+Math.floor(idx/cols)*(pillH+14);
          const col=idx%2===0?red:navy;
          const ang=idx%2===0?-0.025:0.025;
          rubberStamp(h.name,ux,uv,cell,{color:col,bg:idx%2===0?"rgba(168,35,30,0.08)":"rgba(25,56,100,0.08)",align:"center",size:18,angle:ang});
        });
        y+=Math.ceil(unlockedHonors.length/cols)*(pillH+14)+16;
      }
      if(answer){
        line(IL,y,IR,y,"#8e734c",1.2);
        pressArt("“"+answer+"”",IL,y+44,IW-220,44,{align:"left",color:"#1b1510",emboss:"#e5d3b0"});
        rubberStamp("核准归档 · APPROVED",IR-216,y+24,216,{color:red,bg:"rgba(168,35,30,0.12)",align:"right",size:17,angle:-0.06,prefix:""});
        y+=86;
      }
      const cEnd=y+16;
      const beforeLen=paint.length;
      dossierSheet(SL,cTop,SW,cEnd-cTop,{bg:"#dcc8a4",border:"#9e8358",tab:"END · 归档核准回执",tabW:246,tabBg:kraft,seed:60661});
      const added=paint.splice(beforeLen);
      paint.splice(cBgIdx,0,...added);
      y=cEnd+32;

      // 桌面最底端版权注脚
      text("御主自制纪念册   ·   非官方作品   ·   素材版权归原权利人所有",SL,y+22,SW,18,"#8098b4",450,"center");
      y+=52;

      const finalH=y;
      paint.splice(pageBgIdx,0,()=>{
        // 暗青迦勒底档案室桌面底色 + 顶部极淡 chaldea 实景微光 + 桌面细纹
        c.fillStyle=deskBg;c.fillRect(0,0,width,finalH);
        if(!c.save||!c.rect||!c.clip)return;
        c.save();c.beginPath();c.rect(0,0,width,finalH);c.clip();
        const ch=scenePic("chaldea");
        if(ch){
          c.globalAlpha=0.16;
          const sc=Math.max(width/ch.naturalWidth,780/ch.naturalHeight);
          c.drawImage(ch,(width-ch.naturalWidth*sc)/2,0,ch.naturalWidth*sc,ch.naturalHeight*sc);
        }
        c.globalAlpha=1;
        const gf=c.createLinearGradient(0,480,0,820);
        gf.addColorStop(0,"rgba(21,31,43,0)");gf.addColorStop(1,deskBg);
        c.fillStyle=gf;c.fillRect(0,480,width,340);
        // 极细微桌面暗色横纹质感
        c.fillStyle="rgba(255,255,255,0.016)";
        for(let gy=16;gy<finalH;gy+=28)c.fillRect(0,gy,width,1);
        c.restore();
      });
      return finalH;
    }

    // =========================================================================
    // 布局 4：gallery — 《羊皮纸魔导手卷》（彻底重构：做旧烧边羊皮纸 + 哥特鎏金拱门 + 立体红火漆印 + 炼金手抄书图文绕排 + 古地图远征录）
    // 彻底告别纯白网页简历与方块堆叠！整卷如摊开的中世纪鎏金羊皮魔导手抄典籍
    // =========================================================================
    function layoutGallery(){
      const L=64,R=1016,W=R-L,CX=width/2;
      const parchment="#eee0c2",parchDeep="#e2cfa8",parchCard="#f6edd9",ink="#261b12",muted="#6a563e",crimson="#9c221d",royal="#1f4478",gold="#a6721c",goldLine="#c29542",rule="#c7b085";
      const pageBgIdx=paint.length;
      let y=42;

      // ---- 卷首：中世纪手抄魔导书扉页（哥特尖顶鎏金拱门 + 铜版星盘 + 立体红火漆印 + 玩家核心称号大题！）----
      const heroBgIdx=paint.length;
      text("FOLIO  ·  CHALDEA ILLUMINATED GRIMOIRE",L,y+12,W,16,gold,800,"center");
      text(headerTag,L,y+36,W,16,muted,650,"center");
      y+=60;

      // 居中巨大的纯矢量铜版炼金星盘 + 哥特尖顶鎏金拱门（内置 chaldea 星空与中意从者）+ 右下立体红火漆印
      alchemyAstrolabe(CX,y+210,248,"rgba(166,114,28,0.26)");
      sceneOverlay("gallery-a-saber",CX-176,y+228,176,276,0.68,null,-0.20);
      sceneOverlay("gallery-a-ruler",CX+176,y+228,176,276,0.68,null,0.20);
      const archW=346,archH=418;
      gothicArch(CX,y,archW,archH,"#121d33",gold);
      if(portraitKey)art(portraitKey,CX-132,y+72,264,322);
      else art("class-1001",CX-64,y+150,128,128);
      waxSeal(CX+archW/2-18,y+archH-28,38,"★");
      y+=archH+28;

      const fav0=favorites[0];
      if(fav0){
        text("✦  "+fav0.name+"   ·   Lv."+fmt(fav0.level)+" · 宝具 "+fmt(fav0.np_level)+" · 羁绊 "+fmt(fav0.bond_level)+"  ✦",L,y+12,W,19,crimson,750,"center",serif);
        y+=38;
      }

      // 扉页最大号 FgoBrush 墨黑朱金压印主标题 = 玩家核心称号！
      pressArt(heroTitle,L,y+40,W,74,{color:ink,emboss:"#fbf3e1",ornament:true});
      y+=88;
      text(annivLabel,L,y+12,W,21,gold,750,"center",serif);
      y+=38;
      if(nameAllowed&&nickname){
        const nl=wrap("御主 · "+nickname,W-80,28,750,serif);
        block(nl,L+40,y,W-80,28,38,royal,750,"center",serif);
        y+=nl.length*38+8;
      }
      rubberStamp(subHonor,CX-180,y+4,360,{color:crimson,bg:"rgba(156,34,29,0.08)",align:"center",size:19,angle:-0.022});
      y+=60;

      // 无边框手抄书红金双线纪年条
      const gMeta=[
        ["建号初章",day(a.created_day)],
        ["同行岁月",num(a.tenure_days)?fmt(a.tenure_days)+" 天":""],
        ["累计回访",num(a.total_login_days)?fmt(a.total_login_days)+" 天":""],
        ["连续登录",num(a.consecutive_login_days)?fmt(a.consecutive_login_days)+" 天":""],
        ["好友 ID",friendCode],
      ].filter(([,v])=>v);
      if(gMeta.length){
        const cw=W/gMeta.length;
        line(L,y,R,y,goldLine,2);
        line(L,y+5,R,y+5,crimson,1);
        gMeta.forEach(([k,v],idx)=>{
          const x=L+idx*cw;
          if(idx)line(x,y+18,x,y+76,rule,1);
          text(v,x+6,y+36,cw-12,28,ink,850,"center",displayNum);
          text(k,x+6,y+70,cw-12,16,muted,650,"center");
        });
        line(L,y+92,R,y+92,crimson,1);
        line(L,y+97,R,y+97,goldLine,2);
        y+=126;
      }
      const heroEnd=y;
      paint.splice(heroBgIdx,0,()=>{
        const skyImg=scenePic("sky");
        if(!c.save||!c.rect||!c.clip||!skyImg)return;
        c.save();c.beginPath();c.rect(36,0,width-72,heroEnd);c.clip();
        c.globalAlpha=0.10;
        const sc=Math.max(width/skyImg.naturalWidth,heroEnd/skyImg.naturalHeight);
        c.drawImage(skyImg,(width-skyImg.naturalWidth*sc)/2,0,skyImg.naturalWidth*sc,skyImg.naturalHeight*sc);
        const gf=c.createLinearGradient(0,heroEnd-200,0,heroEnd);
        gf.addColorStop(0,"rgba(238,224,194,0)");gf.addColorStop(1,parchment);
        c.globalAlpha=1;c.fillStyle=gf;c.fillRect(36,heroEnd-200,width-72,200);
        c.restore();
      });

      let folio=0;
      const folioHead=(title,latin,honorText,yPos)=>{
        const rNum=["Ⅰ","Ⅱ","Ⅲ","Ⅳ","Ⅴ","Ⅵ"][folio++]||String(folio);
        const heading="FOLIO "+rNum+"   ·   "+latin;
        const hw=measure(heading,16,800,face);
        diamond(CX-hw/2-16,yPos+14,4,crimson);
        text(heading,L,yPos+14,W,16,crimson,800,"center");
        diamond(CX+hw/2+16,yPos+14,4,crimson);
        pressArt(title,L,yPos+58,W,50,{color:ink,emboss:"#fbf3e1",ornament:true});
        if(honorText){
          rubberStamp(honorText,CX-180,yPos+94,360,{color:royal,bg:"rgba(31,68,120,0.07)",align:"center",size:18,angle:folio%2===0?-0.02:0.02});
          return yPos+154;
        }
        return yPos+112;
      };

      // ---- 卷一：《群星抄本》（无外框手抄绕排：左发光金环 + 右手抄书记录 + 星级手抄行 + 纹章织锦九职阶）----
      if(hasCollection){
        y=folioHead("群星抄本","CODEX OF HEROIC SPIRITS",secBadges.archive,y);
        if(collection){
          // 左发光首字金环 + 右侧无框手抄记录（纯矢量炼金星盘零方块边缘！）
          const rX=L+118,rY=y+98;
          alchemyAstrolabe(rX,rY,104,"rgba(166,114,28,0.24)");
          ring(rX,rY,82,goldLine,3,parchCard);
          ring(rX,rY,72,crimson,1.2,null);
          if(collectRatio!=null)arcGauge(rX,rY,77,collectRatio,crimson,5);
          text(collectRatio!=null?(collectRatio*100).toFixed(2)+"%":"—",rX-68,rY-8,136,30,ink,900,"center",displayNum);
          text("灵基收集率",rX-68,rY+26,136,15,muted,650,"center");

          const tx=L+244,tw=R-tx;
          text("已缔结契约之英灵总数",tx,y+24,tw,17,muted,700);
          text(ownedText,tx,y+68,tw,52,ink,900,"left",displayNum);
          if(num(collection.owned_ssr_types)){
            text("其中五星从者 "+fmt(collection.owned_ssr_types)+" 骑",tx,y+112,tw,21,crimson,800,"left",serif);
          }
          // 星级手抄进度行（紧贴右侧下方，干净红黑墨水排开，无笨重灰框）
          if(rarityRows.length){
            dashedLine(tx,y+134,R,y+134,rule,1.2,[5,4]);
            const rcW=tw/rarityRows.length;
            rarityRows.forEach((rr,idx)=>{
              const rx0=tx+idx*rcW;
              if(idx)line(rx0,y+144,rx0,y+204,rule,1);
              text(rr.label,rx0+2,y+154,rcW-4,15,gold,800,"center",displayNum);
              const cntTxt=rr.released>0?fmt(rr.owned)+"/"+fmt(rr.released):fmt(rr.owned);
              text(cntTxt,rx0+2,y+178,rcW-4,17,ink,850,"center",displayNum);
              const missTxt=rr.miss===0?"全齐":rr.miss>0?"缺 "+fmt(rr.miss):"已持有";
              text(missTxt,rx0+2,y+198,rcW-4,14,rr.miss===0?"#246e48":crimson,750,"center");
            });
          }
          y+=228;

          // 九职阶纹章织锦横带（上下双金红饰线夹住九大职阶，零方框！）
          if(collection.by_class){
            line(L,y,R,y,goldLine,1.8);
            line(L,y+4,R,y+4,rule,1);
            const cell=W/9;
            classes.forEach(([field,cid,label],idx)=>{
              const x=L+idx*cell;
              art("class-"+cid,x+(cell-54)/2,y+16,54,54);
              const n=collection.by_class[field]??(data.collection_complete?0:null);
              text(label,x+2,y+84,cell-4,16,muted,650,"center");
              text(fmt(n),x+2,y+112,cell-4,24,ink,850,"center",displayNum);
            });
            line(L,y+134,R,y+134,rule,1);
            line(L,y+138,R,y+138,goldLine,1.8);
            y+=158;
          }
        }
        // 4 项养成古铜菱钻手抄行
        if(marks.length){
          const cell=W/marks.length;
          marks.forEach(([k,v],idx)=>{
            const x=L+idx*cell;
            if(idx)diamond(x,y+34,4,goldLine);
            text(fmt(v),x+8,y+24,cell-16,34,crimson,900,"center",displayNum);
            text(k,x+8,y+58,cell-16,17,muted,700,"center");
          });
          y+=92;
        }
      }

      // ---- 卷二：《星石占卜录》（铜版星盘 + 正中超大 58px 朱红压印「437 五星」C 位 + 错落插画卡池页！）----
      if(hasSummon){
        const sStart=y,sBgIdx=paint.length;
        y=folioHead("星石占卜录","ASTROLOGY OF SUMMONING",secBadges.summon,y);
        if(luckGrade||num(s.rate_before)||num(s.rate_after)||ssrTotal!=null){
          // 无死板灰盒子：直接用双细金红拱线托起左占星环 + 中超大「437 五星」+ 右双出率！
          line(L,y,R,y,goldLine,2);
          const stageH=ssrTotal!=null?234:182;
          alchemyAstrolabe(CX,y+stageH/2,108,"rgba(166,114,28,0.18)");

          // 左占星环：幸运 A
          ring(L+128,y+stageH/2,62,crimson,2.6,parchCard);
          ring(L+128,y+stageH/2,54,goldLine,1.2,null);
          text("幸运",L+68,y+stageH/2-24,120,17,crimson,750,"center");
          text(luckGrade||"待启",L+68,y+stageH/2+16,120,luckGrade?42:22,ink,900,"center",displayNum);

          if(ssrTotal!=null){
            // 正中绝对 C 位：超大朱红压印双出率（扣除福袋保底后 & 含福袋保底）
            pressArt(secBadges.luck,L+244,y+38,424,32,{align:"center",color:royal,emboss:"#fbf3e1"});
            pressArt(percent(s.rate_after),L+238,y+112,222,48,{align:"center",color:crimson,emboss:"#fff8e8",family:displayNum,weight:900});
            text("扣除福袋保底后",L+238,y+156,222,17,ink,700,"center",serif);
            line(L+468,y+78,L+468,y+172,goldLine,1.2);
            pressArt(percent(s.rate_before),L+478,y+112,198,40,{align:"center",color:gold,emboss:"#fff8e8",family:displayNum,weight:900});
            text("含福袋保底",L+478,y+156,198,17,muted,650,"center",serif);
            dashedLine(L+286,y+198,L+622,y+198,goldLine,1.2,[5,4]);

            // 右占星栏：累计五星数量与扣保底数
            line(L+690,y+26,L+690,y+stageH-26,rule,1.2);
            text(fmt(ssrTotal)+" 五星",L+706,y+64,W-714,38,ink,900,"center",displayNum);
            text("累计抽到五星",L+706,y+100,W-714,16,muted,650,"center");
            if(ssrAfter!=null&&ssrAfter!==ssrTotal){
              dashedLine(L+736,y+122,R-24,y+122,rule,1,[4,4]);
              text(fmt(ssrAfter)+" 五星",L+706,y+158,W-714,30,crimson,850,"center",displayNum);
              text("扣除福袋保底后",L+706,y+194,W-714,16,muted,650,"center");
            }
          }else{
            pressArt(secBadges.luck,L+244,y+40,W-260,34,{align:"center",color:royal,emboss:"#fbf3e1"});
            text(percent(s.rate_after),L+264,y+108,320,46,crimson,900,"center",displayNum);
            text("扣除福袋保底后",L+264,y+148,320,17,muted,650,"center");
            line(L+600,y+80,L+600,y+162,rule,1.2);
            text(percent(s.rate_before),L+616,y+108,310,38,gold,850,"center",displayNum);
            text("含福袋保底",L+616,y+148,310,17,muted,650,"center");
          }
          line(L,y+stageH,R,y+stageH,goldLine,2);
          y+=stageH+18;

          for(const note of luckNotes){
            const nl=wrap(note,W-50,19,550,bodySerif);
            block(nl,L+25,y,W-50,19,29,ink,550,"center",bodySerif);
            y+=nl.length*29+6;
          }
          if(luckNotes.length)y+=12;
        }
        if(pullsAllowed&&[s.pulls,s.year_pulls,s.friend_pulls].some(num)){
          const pItems=[["累计圣晶石召唤",s.pulls],[yearStr+"至少",s.year_pulls],["友情召唤",s.friend_pulls]].filter(([,v])=>num(v));
          const cw=W/pItems.length;
          pItems.forEach(([k,v],idx)=>{
            const x=L+idx*cw;
            if(idx)line(x,y+10,x,y+70,rule,1);
            text(fmt(v)+" 抽",x+6,y+28,cw-12,34,ink,850,"center",displayNum);
            text(k,x+6,y+64,cw-12,17,muted,650,"center");
          });
          y+=86;
          const xNotes=[];
          if(s.cross_year_pulls>0)xNotes.push("跨年卡池 "+fmt(s.cross_year_pulls)+" 抽");
          if(s.unknown_pulls>0)xNotes.push("年份不明 "+fmt(s.unknown_pulls)+" 抽");
          if(xNotes.length){text(xNotes.join("、")+"，没有算进单年抽数。",L,y+12,W,17,muted,550,"center");y+=34;}
        }
        if(num(s.bags)){
          rect(L,y,W,104,"rgba(182,138,56,0.11)");
          line(L,y,R,y,goldLine,1.8);line(L,y+5,R,y+5,rule,0.9);
          line(L,y+99,R,y+99,rule,0.9);line(L,y+104,R,y+104,goldLine,1.8);
          art("item-4001",L+26,y+22,60,60);
          text(fmt(s.bags)+" 个福袋",L+104,y+40,360,46,crimson,900,"left",displayNum);
          text("庆典福袋契约 · 累计开启",L+106,y+80,360,18,muted,650,"left",serif);
          line(L+478,y+18,L+478,y+86,goldLine,1.2);
          const bagRX=L+502,bagRW=W-522,lastBag=bags[0]?.name||"";
          if(num(s.year_bags)&&s.year_bags>0&&lastBag){
            text(yearStr+"至少 "+fmt(s.year_bags)+" 个",bagRX,y+38,bagRW,26,ink,850,"left",displayNum);
            text(wrap("最近 · "+lastBag,bagRW,17,600)[0]||"",bagRX,y+76,bagRW,17,muted,600,"left");
          }else if(num(s.year_bags)&&s.year_bags>0){
            text(yearStr+"至少 "+fmt(s.year_bags)+" 个",bagRX,y+52,bagRW,28,ink,850,"center",displayNum);
          }else if(lastBag){
            text("最近祈愿之袋",bagRX,y+34,bagRW,16,muted,650,"left",serif);
            text(wrap(lastBag,bagRW,21,700)[0]||"",bagRX,y+72,bagRW,21,ink,700,"left",serif);
          }else{
            text("历届庆典皆留祈愿之印",bagRX,y+52,bagRW,20,muted,650,"center",serif);
          }
          y+=120;
        }

        // 错落插画页：历年第 1 名跨栏大插画 + 第 2/3 名双联插画 + 今年 TOP 3 三联铜版插页（绝不摞相同长条！）
        if(poolsAll.length){
          text("✦  历年抽得最多的卡池  ·  手抄插画页",L,y+16,W,21,ink,850,"left",serif);
          line(L,y+38,R,y+38,goldLine,1.4);
          y+=52;
          const p0=poolsAll[0];
          const p0H=190;
          rect(L,y,W,p0H,parchCard);
          strokeRect(L,y,W,p0H,goldLine,1.6);
          strokeRect(L+5,y+5,W-10,p0H-10,rule,1);
          const g0=id(p0.image_id)&&art(stampPrefix+p0.image_id,L+18,y+18,454,p0H-36);
          if(!g0)drawPoolFallback(L+18,y+18,454,p0H-36,80,parchDeep);
          strokeRect(L+18,y+18,454,p0H-36,gold,1.2);
          text("PLATE Ⅰ · "+poolRankLabel(p0,0),L+496,y+48,W-516,24,crimson,850,"left",serif);
          const n0=wrap(p0.name||"未收录新卡池",W-516,23,700).slice(0,3);
          block(n0,L+496,y+80,W-516,23,33,ink,700);
          y+=p0H+14;
          const rest=poolsAll.slice(1,3);
          if(rest.length){
            const gap=16,cw=(W-gap*(rest.length-1))/rest.length;
            const rNames=rest.map(p=>wrap(p.name||"未收录新卡池",cw-28,19,650).slice(0,2));
            const rH=184+Math.max(...rNames.map(a=>a.length))*27+10;
            rest.forEach((p,idx)=>{
              const x=L+idx*(cw+gap);
              rect(x,y,cw,rH,parchCard);
              strokeRect(x,y,cw,rH,rule,1.3);
              const g=id(p.image_id)&&art(stampPrefix+p.image_id,x+14,y+14,cw-28,136);
              if(!g)drawPoolFallback(x+14,y+14,cw-28,136,68,parchDeep);
              strokeRect(x+14,y+14,cw-28,136,goldLine,1);
              text(poolRankLabel(p,idx+1),x+16,y+170,cw-32,20,crimson,850,"left",serif);
              block(rNames[idx],x+16,y+188,cw-32,19,27,ink,650);
            });
            y+=rH+20;
          }
        }
        if(poolsYear.length){
          text("✦  "+yearStr+"抽得最多的卡池  ·  三联铜版插页",L,y+16,W,21,ink,850,"left",serif);
          line(L,y+38,R,y+38,goldLine,1.4);
          y+=52;
          const gap=14,cw=(W-gap*(poolsYear.length-1))/poolsYear.length;
          const yNames=poolsYear.map(p=>wrap(p.name||"未收录新卡池",cw-20,18,650).slice(0,2));
          const yH=162+Math.max(...yNames.map(a=>a.length))*25+8;
          poolsYear.forEach((p,idx)=>{
            const x=L+idx*(cw+gap);
            rect(x,y,cw,yH,parchCard);
            strokeRect(x,y,cw,yH,rule,1.2);
            const g=id(p.image_id)&&art(stampPrefix+p.image_id,x+10,y+12,cw-20,108);
            if(!g)drawPoolFallback(x+10,y+12,cw-20,108,58,parchDeep);
            strokeRect(x+10,y+12,cw-20,108,goldLine,1);
            text(poolRankLabel(p,idx),x+12,y+140,cw-24,19,crimson,850,"left",serif);
            block(yNames[idx],x+12,y+156,cw-24,18,25,ink,650);
          });
          y+=yH+20;
        }
        const sEnd=y;
        paint.splice(sBgIdx,0,()=>{
          const sImg=scenePic("summon");
          if(!c.save||!c.rect||!c.clip||!sImg)return;
          c.save();c.beginPath();c.rect(0,sStart,width,sEnd-sStart);c.clip();
          c.globalAlpha=0.065;
          const sc=Math.max(width/sImg.naturalWidth,(sEnd-sStart)/sImg.naturalHeight);
          c.drawImage(sImg,(width-sImg.naturalWidth*sc)/2,sStart,sImg.naturalWidth*sc,sImg.naturalHeight*sc);
          c.restore();
        });
      }

      // ---- 卷三：《达·芬奇炼金手稿》（无框祭品横轴 + 直接立在羊皮古卷上的三座无黑底 3D 敞开宝箱与全 9 项素材！）----
      if(hasWorkshop){
        const wStart=y,wBgIdx=paint.length;
        y=folioHead("达·芬奇炼金手稿","ALCHEMICAL LEDGER",secBadges.workshop,y);
        if(num(cost.qp)||num(data.qp)){
          if(num(cost.qp)){
            text("炼成养成累计耗费估算",L,y+14,W,18,muted,700,"center");
            pressArt(fmt(cost.qp)+" QP",L,y+60,W,52,{color:crimson,emboss:"#fbf3e1",family:displayNum,weight:900});
            y+=94;
          }
          if(num(data.qp)){text("当前金库结余  "+fmt(data.qp)+" QP",L,y+14,W,22,ink,800,"center",displayNum);y+=46;}
        }
        // 无外框炼金成长资源合计横轴（大号朱红压印「合计」+ 已用/剩余）
        if(resList.length){
          line(L,y,R,y,goldLine,1.8);
          text("成长资源合计  ·  PRECIOUS ALCHEMY",L,y+22,W,17,royal,800,"center",serif);
          dashedLine(L+40,y+38,R-40,y+38,goldLine,1,[4,4]);
          const cw=W/resList.length;
          resList.forEach(([key,n,label,v],idx)=>{
            const x=L+idx*cw;
            if(idx)line(x,y+50,x,y+206,rule,1);
            radialGlow(x+cw/2,y+86,44,"rgba(218,162,56,0.24)");
            art("item-"+n,x+cw/2-34,y+50,68,68);
            text(label,x+6,y+132,cw-12,19,ink,800,"center",serif);
            const tot=resTotal(v);
            const mainTxt=tot!=null?"合计 "+fmt(tot):(key==="unregistered_spirit"&&num(v.exchange_count)?"兑换 "+fmt(v.exchange_count)+" 次":"用了 "+fmt(v.represented_consumed));
            pressArt(mainTxt,x+6,y+168,cw-12,28,{align:"center",color:crimson,emboss:"#fff8e8",family:displayNum,weight:900});
            text(resDetail(key,v),x+6,y+200,cw-12,16,muted,650,"center");
          });
          line(L,y+222,R,y+222,goldLine,1.8);
          y+=244;
        }
        // 直接坐落在羊皮纸上的三座无黑底 3D 敞开宝箱 + 红黑手抄点线表（全 9 项素材！）
        if(matGroups.length){
          rubberStamp(secBadges.materials,CX-180,y,360,{color:crimson,align:"center",size:18,angle:-0.02});
          y+=56;
          const cols=matGroups.length,gap=20,cw=(W-gap*(cols-1))/cols;
          const maxSubs=Math.max(0,...matGroups.map(([l])=>l.slice(1,3).length));
          const colH=296+maxSubs*62+10;
          matGroups.forEach(([list,label,fg,kind],idx)=>{
            const x=L+idx*(cw+gap);
            const m1=list[0],subs=list.slice(1,3);
            if(idx)dashedLine(x-gap/2,y+14,x-gap/2,y+colH-10,rule,1.2,[5,5]);
            const glowHue=kind==="gold"?"rgba(218,158,48,0.38)":kind==="silver"?"rgba(104,148,196,0.32)":"rgba(182,102,52,0.34)";
            radialGlow(x+cw/2,y+118,86,glowHue);
            text("【"+label+"】",x+8,y+18,cw-16,16,fg,800,"center",serif);
            drawRealChest(kind,x+cw/2,y+182,0.42);
            art("item-"+m1.id,x+cw/2-30,y+30,60,60);

            text(m1.name,x+8,y+212,cw-16,21,ink,850,"center",serif);
            text(fmt(m1.count)+" 个",x+8,y+244,cw-16,28,crimson,900,"center",displayNum);
            if(str(m1.servant_name))text(m1.servant_name+" · "+fmt(m1.servant_count)+" 个",x+8,y+274,cw-16,16,muted,600,"center");

            let sy=y+296;
            subs.forEach((sm,si)=>{
              dashedLine(x+6,sy,x+cw-6,sy,rule,1,[4,4]);
              text("0"+(si+2),x+4,sy+20,28,15,fg,850,"center",displayNum);
              art("item-"+sm.id,x+34,sy+12,36,36);
              text(sm.name,x+76,sy+22,cw-164,17,ink,750);
              text(fmt(sm.count),x+cw-84,sy+22,78,19,ink,850,"right",displayNum);
              if(str(sm.servant_name))text(sm.servant_name+" · "+fmt(sm.servant_count),x+76,sy+46,cw-82,15,muted,550);
              sy+=62;
            });
          });
          y+=colH+24;
        }
        const wEnd=y;
        paint.splice(wBgIdx,0,()=>{
          const aImg=scenePic("atelier");
          if(!c.save||!c.rect||!c.clip||!aImg)return;
          c.save();c.beginPath();c.rect(0,wStart,width,wEnd-wStart);c.clip();
          c.globalAlpha=0.065;
          const sc=Math.max(width/aImg.naturalWidth,(wEnd-wStart)/aImg.naturalHeight);
          c.drawImage(aImg,(width-aImg.naturalWidth*sc)/2,wStart,aImg.naturalWidth*sc,aImg.naturalHeight*sc);
          c.restore();
        });
      }

      // 可选助战编成插页
      y=drawSupportsBlock(y,{
        left:L,right:R,accent:crimson,gold,ink,muted,rule,cardBg:parchCard,cardBorder:rule,
        grandBg:"#2b1e14",grandInk:"#fff5e2",grandSub:"#e2cfb2",
        header:(t,e,h,yp)=>folioHead(t,e,h,yp)
      });

      // ---- 卷四：《誓约插画与古地图远征录》（双联镶金插画 + 古地图棕褐淡印战记！）----
      if(hasBond){
        y=folioHead("誓约插画页","ILLUMINATED BONDS",secBadges.bond,y);
        const bTags=[];
        if(num(album?.currently_held_bond_ces))bTags.push("珍藏羁绊礼装 "+fmt(album.currently_held_bond_ces)+" 张");
        if(num(r.bond15))bTags.push("羁绊 15+ "+fmt(r.bond15)+" 位");
        if(jp&&num(r.bond16))bTags.push("羁绊 16+ "+fmt(r.bond16)+" 位");
        if(bTags.length){text(bTags.join("   ·   "),L,y+12,W,20,crimson,750,"center");y+=42;}
        if(bondShown.length){
          const gap=22,cw=(W-gap*(bondShown.length-1))/bondShown.length;
          bondShown.forEach((m,idx)=>{
            const x=L+idx*(cw+gap);
            rect(x,y,cw,152,parchCard);
            strokeRect(x,y,cw,152,goldLine,1.5);
            strokeRect(x+5,y+5,cw-10,142,rule,1);
            if(!art("ce-"+m.id,x+16,y+18,116,116)){rect(x+16,y+18,116,116,parchDeep);text("礼装",x+20,y+76,108,18,muted,600,"center");}
            strokeRect(x+16,y+18,116,116,gold,1.2);
            text(bondShown.length>1?(idx?"最近收下":"最早收下"):"珍藏礼装",x+146,y+30,cw-160,17,crimson,800);
            const mn=wrap(m.name||"羁绊礼装",cw-160,20,800).slice(0,2);
            block(mn,x+146,y+48,cw-160,20,27,ink,800);
            text(str(m.servant_name)+" · "+day(m.day),x+146,y+124,cw-160,17,muted,600);
          });
          y+=170;
        }
        if(bondYears.length){
          const yl=wrapTokens(bondYears.map(v=>v.year+"年 "+fmt(v.count)+"张"),"   ·   ",W-20,18,650);
          block(yl,L+10,y+4,W-20,18,28,ink,650,"center");
          y+=yl.length*28+18;
        }
      }

      if(hasBattle){
        const bStart=y,bBgIdx=paint.length;
        y=folioHead("古地图远征录","EXPEDITION CARTOGRAPHY",secBadges.battle,y);
        if(hasRaid){
          // 羊皮卷轴压顶战报
          rect(L,y,W,108,parchCard);
          strokeRect(L,y,W,108,goldLine,1.8);
          strokeRect(L+5,y+5,W-10,98,crimson,1);
          art("war-407",L+20,y+18,232,72);
          text("终章追忆远征 · 支柱七树战",L+272,y+36,420,23,ink,850,"left",serif);
          text("全线追忆战累计征伐实绩",L+272,y+72,420,18,muted,600);
          pressArt(fmt(raid.total)+" 次",R-230,y+54,206,44,{align:"right",color:crimson,emboss:"#fbf3e1",family:displayNum,weight:900});
          y+=124;
          // 4×2 无笨重外框古地图标尺八柱列阵
          const pillars=rows(raid.pillars);
          const cols=4,cw=W/4,ch=84;
          pillars.forEach((p,idx)=>{
            const x=L+(idx%cols)*cw,v=y+Math.floor(idx/cols)*ch;
            if(idx%cols>0)line(x,v+10,x,v+ch-10,rule,1);
            if(Math.floor(idx/cols)>0)dashedLine(x+12,v,x+cw-12,v,rule,1,[4,4]);
            art("class-"+p.class_id,x+16,v+22,40,40);
            text(p.name,x+64,v+28,cw-72,17,ink,700);
            text(fmt(p.count)+" 次",x+64,v+56,cw-72,21,crimson,850,"left",displayNum);
          });
          y+=Math.ceil(pillars.length/cols)*ch+18;
        }
        if(hasGrandDuel){
          rect(L,y,W,74,parchCard);
          strokeRect(L,y,W,74,goldLine,1.6);
          art("class-1001",L+18,y+17,40,40);
          text("冠位研钻远征 · 冠位钻研战",L+70,y+37,480,22,ink,850,"left",serif);
          pressArt(fmt(grandDuel.total)+" 次",R-220,y+37,200,36,{align:"right",color:crimson,emboss:"#fbf3e1",family:displayNum,weight:900});
          y+=86;
          const gdRows=rows(grandDuel.classes);
          const gCols=3,gcw=W/3,gch=66;
          gdRows.forEach((g,idx)=>{
            const x=L+(idx%gCols)*gcw,v=y+Math.floor(idx/gCols)*gch;
            if(idx%gCols>0)line(x,v+10,x,v+gch-10,rule,1);
            if(Math.floor(idx/gCols)>0)dashedLine(x+12,v,x+gcw-12,v,rule,1,[4,4]);
            art("class-"+g.class_id,x+16,v+13,38,38);
            text(g.name,x+64,v+33,100,18,ink,700);
            text(fmt(g.clear)+" 次",x+gcw-124,v+33,108,21,crimson,850,"right",displayNum);
          });
          y+=Math.ceil(gdRows.length/gCols)*gch+16;
        }
        for(const [label,q] of questRows){
          text("◆ ["+label+"]  "+q.name,L+6,y+20,W-160,20,ink,750);
          text(fmt(q.count)+" 次",R-148,y+20,142,24,crimson,900,"right",displayNum);
          dashedLine(L,y+42,R,y+42,rule,1.2,[5,4]);
          y+=46;
        }
        y+=14;
        const bEnd=y;
        paint.splice(bBgIdx,0,()=>{
          const mImg=scenePic("map");
          if(!c.save||!c.rect||!c.clip||!mImg)return;
          c.save();c.beginPath();c.rect(36,bStart,width-72,bEnd-bStart);c.clip();
          c.globalAlpha=0.09;
          const sc=Math.max(width/mImg.naturalWidth,(bEnd-bStart)/mImg.naturalHeight);
          c.drawImage(mImg,(width-mImg.naturalWidth*sc)/2,bStart,mImg.naturalWidth*sc,mImg.naturalHeight*sc);
          c.globalAlpha=1;
          const gt=c.createLinearGradient(0,bStart,0,bStart+90);
          gt.addColorStop(0,parchment);gt.addColorStop(1,"rgba(238,224,194,0)");
          c.fillStyle=gt;c.fillRect(36,bStart,width-72,90);
          const gb=c.createLinearGradient(0,bEnd-90,0,bEnd);
          gb.addColorStop(0,"rgba(238,224,194,0)");gb.addColorStop(1,parchment);
          c.fillStyle=gb;c.fillRect(36,bEnd-90,width-72,90);
          c.restore();
        });
      }

      // ---- 卷尾：手抄书封底 + 压轴立体朱红火漆封缄 ----
      line(L,y,R,y,goldLine,2.2);
      line(L,y+6,R,y+6,crimson,1);
      y+=34;
      if(remembrances.length){
        text("✦  手卷批注 · 珍藏纪事  ✦",L,y+12,W,20,crimson,800,"center",serif);
        y+=38;
        for(const fact of remembrances){
          const lines=wrap(fact,W-50,20,550,bodySerif);
          block(lines,L+25,y,W-50,20,30,ink,550,"center",bodySerif);
          y+=lines.length*30+8;
        }
        y+=12;
      }
      if(unlockedHonors.length>=2){
        text("解锁的御主印记",L,y+14,W,21,ink,850,"center",serif);
        y+=40;
        const cols=3,gap=16,cell=(W-gap*(cols-1))/cols,pillH=44;
        unlockedHonors.forEach((h,idx)=>{
          const x=L+(idx%cols)*(cell+gap),v=y+Math.floor(idx/cols)*(pillH+14);
          const col=idx%2===0?crimson:royal;
          rubberStamp(h.name,x,v,cell,{color:col,bg:idx%2===0?"rgba(156,34,29,0.065)":"rgba(31,68,120,0.065)",align:"center",size:18,angle:idx%2===0?-0.02:0.02});
        });
        y+=Math.ceil(unlockedHonors.length/cols)*(pillH+14)+20;
      }
      if(answer){
        pressArt("“"+answer+"”",L,y+34,W,48,{color:ink,emboss:"#fbf3e1",ornament:true});
        y+=86;
      }
      // 压轴居中立体红火漆封缄印
      line(L+120,y+32,CX-56,y+32,goldLine,1.5);
      line(CX+56,y+32,R-120,y+32,goldLine,1.5);
      waxSeal(CX,y+32,34,"✦");
      y+=82;

      text("御主自制纪念册   ·   非官方作品   ·   素材版权归原权利人所有",L,y+20,W,17,muted,500,"center");
      y+=52;

      const finalH=y;
      paint.splice(pageBgIdx,0,()=>{c.fillStyle=parchment;c.fillRect(0,0,width,finalH);});
      // 纸面颗粒底纹放在最底层；左右烧边阴影与红金边线画在最上层边缘，避免被任何首屏或章节淡出横切
      paint.splice(pageBgIdx+1,0,()=>{
        if(!c.save||!c.rect||!c.clip)return;
        c.save();c.beginPath();c.rect(0,0,width,finalH);c.clip();
        let sv=73939;
        const rnd=()=>{sv=(sv*1664525+1013904223)>>>0;return sv/4294967296;};
        c.fillStyle="rgba(136,98,52,0.055)";
        for(let i=0;i<420;i++)c.fillRect(rnd()*width,rnd()*finalH,22+rnd()*78,1.2);
        c.fillStyle="rgba(96,64,30,0.065)";
        for(let i=0;i<780;i++)c.fillRect(rnd()*width,rnd()*finalH,1.5,1.5);
        c.restore();
      });
      paint.push(()=>{
        if(!c.save||!c.rect||!c.clip)return;
        c.save();c.beginPath();c.rect(0,0,width,finalH);c.clip();
        const gx=c.createLinearGradient(0,0,width,0);
        gx.addColorStop(0,"rgba(104,70,32,0.28)");gx.addColorStop(0.06,"rgba(0,0,0,0)");
        gx.addColorStop(0.94,"rgba(0,0,0,0)");gx.addColorStop(1,"rgba(104,70,32,0.28)");
        c.fillStyle=gx;c.fillRect(0,0,width,finalH);
        c.strokeStyle="rgba(166,114,28,0.48)";c.lineWidth=2;
        c.beginPath();c.moveTo(26,22);c.lineTo(26,finalH-22);c.moveTo(width-26,22);c.lineTo(width-26,finalH-22);c.stroke();
        c.strokeStyle="rgba(156,34,29,0.34)";c.lineWidth=1;
        c.beginPath();c.moveTo(33,22);c.lineTo(33,finalH-22);c.moveTo(width-33,22);c.lineTo(width-33,finalH-22);c.stroke();
        c.restore();
      });
      return finalH;
    }

    // =========================================================================
    // 布局 5：finale — 《35mm 星海剧场》（彻底重构：IMAX 剧场版电影海报 + 35mm 胶片齿孔分镜长卷 + 横向胶片卡池带 + 无框宝库实景开箱 + 拂晓海岸片尾演职表）
    // 彻底告别深红黑框摞盒子！每一幕都是一格无边框全幅 FGO 宽银幕实景镜头，左右贯穿 35mm 胶片齿孔
    // =========================================================================
    function layoutFinale(){
      const FL=36,FR=width-36,FW=FR-FL; // 胶片中间有效宽银幕画幅（1008px）
      const L=64,R=1016,W=R-L,CX=width/2;
      const bg="#05070c",ink="#f5f7fc",muted="#b6c3d8",gold="#f5cb6e",ice="#86d4ff",amber="#ff9a5c",lineCol="rgba(255,255,255,0.18)";
      const pageBgIdx=paint.length;
      let y=0;

      // 电影胶片黑色切镜间隔条（左帧号 | 右 35MM 胶片标码）
      let frameNo=0;
      const filmCut=(tag,subtitle,yPos)=>{
        const fn="FRAME "+pad(++frameNo)+"A";
        rect(FL,yPos,FW,34,"#040508");
        line(FL,yPos,FR,yPos,"rgba(255,255,255,0.16)",1);
        line(FL,yPos+34,FR,yPos+34,"rgba(255,255,255,0.16)",1);
        text(fn+"  //  "+tag,L,yPos+17,460,14,"#d6b268",750);
        text(subtitle+"  ·  35MM",R-420,yPos+17,420,14,"#8b9bb2",650,"right");
        return yPos+34;
      };

      // ---- FRAME 00：IMAX 剧场版主海报（全幅 arena+stars+gate + 右侧大立绘 + 左侧电影片名=玩家核心称号 + 底部演职员表）----
      const heroH=664;
      sceneBand("arena",FL,0,FW,heroH,{alpha:0.68,tint:"rgba(7,11,22,0.52)",fadeTop:0,fadeBottom:150,focusY:0.28});
      sceneOverlay("gate",776,272,520,520,0.40,"screen");
      sceneOverlay("stars",CX,heroH*0.44,FW,heroH,0.38,"screen");
      rect(FL,0,590,heroH,gradient(FL,0,FL+590,0,"rgba(4,7,16,0.92)","rgba(5,10,22,0.68)","rgba(5,10,22,0)"));

      // 右侧大号电影主视觉从者半身立绘
      radialGlow(780,300,210,"rgba(245,203,110,0.28)");
      if(portraitKey)art(portraitKey,588,42,400,heroH-158);
      else art("class-1001",710,196,156,156);
      sceneOverlay("star",936,96,76,76,0.85,"screen");

      // 左侧电影海报主片名区
      text("A CHALDEA ORIGINAL MEMORIAL FILM",L,44,520,15,gold,800);
      text(headerTag,L,70,520,17,muted,600);
      line(L,92,L+300,92,gradient(L,0,L+300,0,gold,"rgba(245,203,110,0)"),1.4);

      // 巨幅电影主片名 = 玩家专属核心称号！
      calligraphyArt(heroTitle,L,176,526,82,{align:"left",wings:false});
      text(annivLabel,L,248,500,21,"#ffe6a8",650,"left",serif);
      if(nameAllowed&&nickname){
        text("STARRING   "+nickname,L,296,500,28,"#ffffff",750,"left",serif,{color:"rgba(0,0,0,0.8)",blur:10,oy:2});
      }
      // 副称号：电影节获奖金标样式 ⟨ 称号 ⟩
      text("⟨  "+subHonor+"  ⟩",L,352,480,23,ice,750,"left",serif);

      const fav0=favorites[0];
      if(fav0){
        text("CO-STARRING  ·  "+fav0.name+"  (Lv."+fmt(fav0.level)+" / 宝具"+fmt(fav0.np_level)+")",L,396,510,18,muted,600);
      }

      // 底部经典电影海报演职员表（Billing Block）
      const billY=heroH-134;
      rect(FL,billY,FW,134,gradient(0,billY,0,heroH,"rgba(4,6,12,0.0)","rgba(4,6,12,0.92)","rgba(4,6,12,0.98)"));
      line(L,billY+22,R,billY+22,"rgba(245,203,110,0.38)",1);
      const bItems=[
        ["PREMIERE · 建号初映",day(a.created_day)],
        ["RUNTIME · 相伴天数",num(a.tenure_days)?fmt(a.tenure_days)+" 天":""],
        ["SCREENINGS · 累计登录",num(a.total_login_days)?fmt(a.total_login_days)+" 天":""],
        ["STREAK · 连续登录",num(a.consecutive_login_days)?fmt(a.consecutive_login_days)+" 天":""],
        ["FRIEND · 好友 ID",friendCode],
      ].filter(([,v])=>v);
      if(bItems.length){
        const bw=W/bItems.length;
        bItems.forEach(([k,v],idx)=>{
          const bx=L+idx*bw;
          if(idx)line(bx,billY+36,bx,heroH-22,"rgba(255,255,255,0.16)",1);
          text(k,bx+6,billY+44,bw-12,13,"#98abc4",700,"center");
          text(v,bx+6,billY+82,bw-12,30,"#ffffff",850,"center",displayNum);
        });
      }
      y=heroH;

      // ---- FRAME 01：《群星集结》（全幅 sky 深邃星海宽银幕镜头，零矩形方块！）----
      if(hasCollection){
        y=filmCut("CAST & ARCHIVE","群星集结",y);
        const sTop=y,sBgIdx=paint.length;
        y+=30;
        text("SCENE 01  ·  CAST OF HEROIC SPIRITS",L,y+12,W-280,16,ice,750);
        text("⟨ "+secBadges.archive+" ⟩",R-300,y+12,300,19,gold,750,"right",serif);
        y+=44;

        if(collection){
          // 宽银幕无框电影大字幕：左巨字收集率 | 右实装总数与五星数
          if(collectRatio!=null){
            calligraphyArt((collectRatio*100).toFixed(2)+"%",L,y+44,370,74,{align:"left",family:displayNum,skew:false,weight:900});
          }
          text("灵基总集结  "+ownedText,L+392,y+28,W-392,34,"#ffffff",850,"left",displayNum);
          if(num(collection.owned_ssr_types)){
            text("其中五星从者 "+fmt(collection.owned_ssr_types)+" 骑已加入阵营",L+392,y+72,W-392,20,gold,650,"left",serif);
          }
          y+=112;

          // 无笨重盒子的半透明电影进度条：5★..0★ 星级缺口一目了然
          if(rarityRows.length){
            line(L,y,R,y,lineCol,1);
            const cell=W/rarityRows.length;
            rarityRows.forEach((rr,idx)=>{
              const x=L+idx*cell;
              if(idx)line(x,y+14,x,y+76,"rgba(255,255,255,0.12)",1);
              text(rr.label,x+4,y+20,cell-8,16,gold,800,"center",displayNum);
              const cntTxt=rr.released>0?fmt(rr.owned)+"/"+fmt(rr.released):fmt(rr.owned);
              text(cntTxt,x+4,y+46,cell-8,20,"#ffffff",800,"center",displayNum);
              const missTxt=rr.miss===0?"全齐":rr.miss>0?"缺 "+fmt(rr.miss):"已持有";
              text(missTxt,x+4,y+70,cell-8,15,rr.miss===0?"#9cf0be":"#ffb88a",700,"center");
            });
            line(L,y+88,R,y+88,lineCol,1);
            y+=106;
          }

          // 九职阶发光图标横列（直接悬浮在深邃星空之上！）
          if(collection.by_class){
            const cell=W/9;
            classes.forEach(([field,cid,label],idx)=>{
              const x=L+idx*cell;
              radialGlow(x+cell/2,y+34,34,"rgba(134,212,255,0.18)");
              art("class-"+cid,x+(cell-54)/2,y+6,54,54);
              const n=collection.by_class[field]??(data.collection_complete?0:null);
              text(label,x+2,y+74,cell-4,16,muted,650,"center");
              text(fmt(n),x+2,y+102,cell-4,25,"#ffffff",850,"center",displayNum);
            });
            y+=130;
          }
        }
        // 四项电影金色字幕成就
        if(marks.length){
          line(L,y,R,y,"rgba(245,203,110,0.28)",1);
          const cell=W/marks.length;
          marks.forEach(([k,v],idx)=>{
            const x=L+idx*cell;
            if(idx)line(x,y+16,x,y+72,"rgba(255,255,255,0.14)",1);
            text(fmt(v),x+6,y+34,cell-12,34,gold,900,"center",displayNum);
            text(k,x+6,y+68,cell-12,17,muted,600,"center");
          });
          y+=94;
        }
        y+=16;
        const sEnd=y;
        const skyImg=scenePic("sky");
        paint.splice(sBgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(FL,sTop,FW,sEnd-sTop);c.clip();
          if(skyImg){
            c.globalAlpha=0.58;
            const sc=Math.max(FW/skyImg.naturalWidth,(sEnd-sTop)/skyImg.naturalHeight);
            c.drawImage(skyImg,FL+(FW-skyImg.naturalWidth*sc)/2,sTop,skyImg.naturalWidth*sc,skyImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(6,12,26,0.62)";c.fillRect(FL,sTop,FW,sEnd-sTop);
        });
      }

      // ---- FRAME 02：《彩圈降临》（全幅 summon 召唤室实景 + 超大 62px 烫金「437 五星」+ 两卷横向 35mm 胶片卡池带！）----
      if(hasSummon){
        y=filmCut("SUMMONING REEL","彩圈降临",y);
        const sTop=y,sBgIdx=paint.length;
        y+=30;
        text("SCENE 02  ·  SUMMONING CIRCLE",L,y+12,W-280,16,ice,750);
        text("⟨ "+secBadges.summon+" ⟩",R-300,y+12,300,19,gold,750,"right",serif);
        y+=46;

        // 实景召唤室无框三元布局：左星门幸运环 | 中 62px 炽金「437 五星」+ 扣保底 | 右双出率
        if(luckGrade||num(s.rate_before)||num(s.rate_after)||ssrTotal!=null){
          const hH=ssrTotal!=null?210:166;
          sceneOverlay("gate",CX,y+hH/2,360,360,0.24,"screen");
          ring(L+118,y+hH/2,62,gold,2.6,"rgba(5,12,26,0.78)");
          ring(L+118,y+hH/2,52,"rgba(134,212,255,0.45)",1,null);
          text("幸运",L+58,y+hH/2-24,120,17,ice,700,"center");
          calligraphyArt(luckGrade||"待启",L+58,y+hH/2+18,120,luckGrade?46:24,{align:"center",family:displayNum,skew:false,weight:800});

          if(ssrTotal!=null){
            radialGlow(L+446,y+hH/2,130,"rgba(245,203,110,0.28)");
            calligraphyArt(secBadges.luck,L+228,y+30,436,32,{align:"center",wings:false});
            calligraphyArt(percent(s.rate_after),L+224,y+104,228,50,{align:"center",family:displayNum,skew:false,weight:900});
            text("扣除福袋保底后",L+224,y+154,228,17,"#ffefc2",650,"center",serif);
            line(L+458,y+68,L+458,y+168,lineCol,1.2);
            text(percent(s.rate_before),L+468,y+104,204,42,gold,900,"center",displayNum);
            text("含福袋保底",L+468,y+154,204,17,muted,600,"center",serif);

            line(L+686,y+20,L+686,y+hH-20,lineCol,1.2);
            text(fmt(ssrTotal)+" 五星",L+702,y+52,W-702,38,"#ffffff",900,"center",displayNum);
            text("累计抽到五星",L+702,y+90,W-702,16,muted,600,"center");
            if(ssrAfter!=null&&ssrAfter!==ssrTotal){
              dashedLine(L+734,y+112,R-20,y+112,lineCol,1,[4,4]);
              text(fmt(ssrAfter)+" 五星",L+702,y+148,W-702,30,"#ffefc2",850,"center",displayNum);
              text("扣除福袋保底后",L+702,y+184,W-702,16,muted,600,"center");
            }
          }else{
            calligraphyArt(secBadges.luck,L+236,y+34,W-240,34,{align:"center",wings:false});
            text(percent(s.rate_after),L+244,y+98,320,46,"#ffffff",900,"center",displayNum);
            text("扣除福袋保底后",L+244,y+138,320,17,muted,600,"center");
            line(L+588,y+70,L+588,y+146,lineCol,1.2);
            text(percent(s.rate_before),L+608,y+98,320,38,gold,850,"center",displayNum);
            text("含福袋保底",L+608,y+138,320,17,muted,600,"center");
          }
          y+=hH+14;
          for(const note of luckNotes){
            const nl=wrap(note,W-40,19,450,bodySerif);
            block(nl,L+20,y,W-40,19,29,"#e6f0ff",450,"center",bodySerif);
            y+=nl.length*29+4;
          }
          y+=12;
        }

        if(pullsAllowed&&[s.pulls,s.year_pulls,s.friend_pulls].some(num)){
          const pItems=[["累计圣晶石召唤",s.pulls],[yearStr+"至少",s.year_pulls],["友情召唤",s.friend_pulls]].filter(([,v])=>num(v));
          const cw=W/pItems.length;
          line(L,y,R,y,lineCol,1);
          pItems.forEach(([k,v],idx)=>{
            const x=L+idx*cw;
            if(idx)line(x,y+14,x,y+68,lineCol,1);
            text(fmt(v)+" 抽",x+6,y+32,cw-12,32,gold,850,"center",displayNum);
            text(k,x+6,y+66,cw-12,17,muted,600,"center");
          });
          line(L,y+84,R,y+84,lineCol,1);
          y+=98;
          const xNotes=[];
          if(s.cross_year_pulls>0)xNotes.push("跨年卡池 "+fmt(s.cross_year_pulls)+" 抽");
          if(s.unknown_pulls>0)xNotes.push("年份不明 "+fmt(s.unknown_pulls)+" 抽");
          if(xNotes.length){text(xNotes.join("、")+"，没有算进单年抽数。",L,y+10,W,17,muted,500,"center");y+=32;}
        }
        if(num(s.bags)){
          rect(L,y,W,108,"rgba(245,203,110,0.11)");
          strokeRect(L,y,W,108,"rgba(245,203,110,0.56)",1.5);
          dashedLine(L+512,y+10,L+512,y+98,"rgba(245,203,110,0.48)",1.4,[5,5]);
          art("item-4001",L+22,y+23,62,62);
          text("SPECIAL SCREENING  ·  福袋特映场",L+102,y+26,392,14,"#ffe8a6",800);
          text(fmt(s.bags)+" 个福袋",L+100,y+68,396,46,gold,900,"left",displayNum);
          const bagRX=L+534,bagRW=W-552,lastBag=bags[0]?.name||"";
          if(num(s.year_bags)&&s.year_bags>0&&lastBag){
            text(yearStr+"至少 "+fmt(s.year_bags)+" 个",bagRX,y+38,bagRW,26,"#ffffff",850,"left",displayNum);
            text(wrap("最近 · "+lastBag,bagRW,17,550)[0]||"",bagRX,y+76,bagRW,17,muted,550,"left");
          }else if(num(s.year_bags)&&s.year_bags>0){
            text(fmt(s.year_bags)+" 个",bagRX,y+38,bagRW,34,"#ffffff",850,"center",displayNum);
            text(yearStr+"至少开启福袋",bagRX,y+76,bagRW,17,muted,600,"center");
          }else if(lastBag){
            text("最近特映福袋",bagRX,y+34,bagRW,16,muted,600,"left");
            text(wrap(lastBag,bagRW,21,700)[0]||"",bagRX,y+72,bagRW,21,"#ffe8a6",700,"left",serif);
          }else{
            text("庆典特映 · 累计祈愿",bagRX,y+54,bagRW,19,"#ffe8a6",650,"center",serif);
          }
          y+=124;
        }

        // 独家视觉亮点：横向 35mm 电影胶片卡池条（上下真实白色胶片齿孔 + 三格定格画幅！）
        const drawFilmPools=(heading,list)=>{
          if(!list.length)return;
          text("REEL  ·  "+heading,L,y+14,W,20,"#ffe8a6",800,"left",serif);
          y+=36;
          const stripH=246,stripY=y;
          // 纯黑胶片底 + 上下横排白色小齿孔（底部留足 12px 呼吸空隙，长名称两行不贴齿孔）
          paint.push(()=>{
            c.fillStyle="#06080d";c.fillRect(L,stripY,W,stripH);
            c.fillStyle="rgba(235,240,248,0.28)";
            for(let hx=L+16;hx<R-20;hx+=36){
              c.fillRect(hx,stripY+6,18,10);
              c.fillRect(hx,stripY+stripH-16,18,10);
            }
          });
          strokeRect(L,y,W,stripH,"rgba(245,203,110,0.34)",1.2);
          const cols=list.length,gap=14,cw=(W-28-gap*(cols-1))/cols;
          list.forEach((p,idx)=>{
            const x=L+14+idx*(cw+gap);
            const g=id(p.image_id)&&art(stampPrefix+p.image_id,x,y+24,cw,112);
            if(!g)drawPoolFallback(x,y+24,cw,112,56,"#121d33");
            strokeRect(x,y+24,cw,112,"rgba(255,255,255,0.22)",1);
            text(poolRankLabel(p,idx),x+4,y+154,cw-8,18,gold,850,"center",serif);
            const pn=wrap(p.name||"未收录新卡池",cw-8,17,600).slice(0,2);
            block(pn,x+4,y+170,cw-8,17,22,ink,600,"center");
          });
          y+=stripH+18;
        };
        drawFilmPools("历年抽得最多的卡池 TOP 3",poolsAll);
        drawFilmPools(yearStr+"抽得最多的卡池 TOP 3",poolsYear);

        y+=10;
        const sEnd=y;
        const sumImg=scenePic("summon");
        paint.splice(sBgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(FL,sTop,FW,sEnd-sTop);c.clip();
          if(sumImg){
            c.globalAlpha=0.52;
            const sc=Math.max(FW/sumImg.naturalWidth,(sEnd-sTop)/sumImg.naturalHeight);
            c.drawImage(sumImg,FL+(FW-sumImg.naturalWidth*sc)/2,sTop,sumImg.naturalWidth*sc,sumImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(6,11,24,0.68)";c.fillRect(FL,sTop,FW,sEnd-sTop);
        });
      }

      // ---- FRAME 03：《宝库开箱》（全幅 vault 真实宝库暗景 + 无外框三座大号 3D 敞开宝箱冲天金光 + 全 9 项素材！）----
      if(hasWorkshop){
        y=filmCut("TREASURY VAULT","宝库开箱",y);
        const wTop=y,wBgIdx=paint.length;
        y+=30;
        text("SCENE 03  ·  DA VINCI TREASURY",L,y+12,W-280,16,ice,750);
        text("⟨ "+secBadges.workshop+" ⟩",R-300,y+12,300,19,gold,750,"right",serif);
        y+=42;

        if(num(cost.qp)||num(data.qp)){
          radialGlow(CX,y+52,180,"rgba(246,204,112,0.14)");
          if(num(cost.qp)){
            text("养成累计耗费估算",L,y+16,W/2-16,17,muted,650,"center");
            calligraphyArt(fmt(cost.qp)+" QP",L,y+64,W/2-16,38,{align:"center",family:displayNum,skew:false,weight:850});
          }
          if(num(data.qp)){
            line(CX,y+12,CX,y+92,lineCol,1.2);
            text("仓库现有结余",CX+16,y+16,W/2-16,17,muted,650,"center");
            text(fmt(data.qp)+" QP",CX+16,y+64,W/2-16,34,"#ffffff",850,"center",displayNum);
          }
          y+=112;
        }
        // 无外框成长资源合计悬浮横轴（大号炽金「合计」+ 已用/剩余）
        if(resList.length){
          line(L,y,R,y,lineCol,1.2);
          text("PRECIOUS RESOURCES  ·  成长资源合计",L,y+20,W,16,ice,750,"center");
          dashedLine(L+40,y+36,R-40,y+36,"rgba(255,255,255,0.14)",1,[4,4]);
          const cell=W/resList.length;
          resList.forEach(([key,n,label,v],idx)=>{
            const x=L+idx*cell;
            if(idx)line(x,y+48,x,y+204,"rgba(255,255,255,0.12)",1);
            radialGlow(x+cell/2,y+84,44,"rgba(245,203,110,0.26)");
            art("item-"+n,x+cell/2-34,y+48,68,68);
            text(label,x+6,y+130,cell-12,19,"#ffffff",750,"center",serif);
            const tot=resTotal(v);
            const mainTxt=tot!=null?"合计 "+fmt(tot):(key==="unregistered_spirit"&&num(v.exchange_count)?"兑换 "+fmt(v.exchange_count)+" 次":"用了 "+fmt(v.represented_consumed));
            calligraphyArt(mainTxt,x+6,y+166,cell-12,28,{align:"center",family:displayNum,skew:false,weight:900});
            text(resDetail(key,v),x+6,y+198,cell-12,16,muted,600,"center");
          });
          line(L,y+220,R,y+220,lineCol,1.2);
          y+=242;
        }

        // 无外框三只大号 3D 敞开宝箱直接立在 vault 实景地面上！箱口金光冲天托起 No.1 + 下方电影细线字幕列出 02/03 全 9 项！
        if(matGroups.length){
          text("⟨  "+secBadges.materials+"  ⟩",L,y+14,W,22,gold,800,"center",serif);
          y+=44;
          const cols=matGroups.length,gap=20,cw=(W-gap*(cols-1))/cols;
          const maxSubs=Math.max(0,...matGroups.map(([l])=>l.slice(1,3).length));
          const colH=306+maxSubs*62+10;
          matGroups.forEach(([list,label,fg,kind],idx)=>{
            const x=L+idx*(cw+gap);
            const m1=list[0],subs=list.slice(1,3);
            const glowHue=kind==="gold"?"rgba(255,204,76,0.36)":kind==="silver"?"rgba(154,214,255,0.32)":"rgba(232,146,84,0.32)";
            if(idx)line(x-gap/2,y+24,x-gap/2,y+colH-16,"rgba(255,255,255,0.12)",1);
            radialGlow(x+cw/2,y+122,94,glowHue);
            text(label,x+8,y+16,cw-16,15,muted,700,"center");
            drawRealChest(kind,x+cw/2,y+192,0.44);
            art("item-"+m1.id,x+cw/2-32,y+30,64,64);

            text(m1.name,x+8,y+220,cw-16,21,"#fff6de",800,"center",serif);
            calligraphyArt(fmt(m1.count)+" 个",x+8,y+254,cw-16,30,{align:"center",family:displayNum,skew:false,weight:850,foil:kind==="silver"?"silver":"gold"});
            if(str(m1.servant_name))text(m1.servant_name+" · "+fmt(m1.servant_count)+" 个",x+8,y+286,cw-16,15,muted,550,"center");

            let sy=y+306;
            subs.forEach((sm,si)=>{
              dashedLine(x+6,sy,x+cw-6,sy,"rgba(255,255,255,0.16)",1,[4,4]);
              text("0"+(si+2),x+4,sy+20,28,15,gold,800,"center",displayNum);
              art("item-"+sm.id,x+34,sy+12,36,36);
              text(sm.name,x+76,sy+22,cw-164,17,ink,700);
              text(fmt(sm.count),x+cw-84,sy+22,78,19,gold,850,"right",displayNum);
              if(str(sm.servant_name))text(sm.servant_name+" · "+fmt(sm.servant_count),x+76,sy+46,cw-82,14,muted,550);
              sy+=62;
            });
          });
          y+=colH+20;
        }
        const wEnd=y;
        const vImg=scenePic("vault");
        paint.splice(wBgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(FL,wTop,FW,wEnd-wTop);c.clip();
          if(vImg){
            c.globalAlpha=0.58;
            const sc=Math.max(FW/vImg.naturalWidth,(wEnd-wTop)/vImg.naturalHeight);
            c.drawImage(vImg,FL+(FW-vImg.naturalWidth*sc)/2,wTop,vImg.naturalWidth*sc,vImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(8,6,12,0.68)";c.fillRect(FL,wTop,FW,wEnd-wTop);
        });
      }

      // 可选助战编成分镜
      if(hasSupports){
        y=filmCut("SUPPORT LINEUP","助战编成",y);
        y=drawSupportsBlock(y+14,{
          left:L,right:R,accent:ice,gold,ink,muted,rule:lineCol,cardBg:"rgba(12,20,38,0.78)",cardBorder:"rgba(134,212,255,0.28)",
          grandBg:"rgba(30,18,22,0.88)",grandInk:"#ffffff",grandSub:"#f2d7ae",
          header:(t,e,h,yp)=>{
            text("SPECIAL FEATURE  ·  "+t,L,yp+16,W-280,24,gold,800,"left",serif);
            text("⟨ "+h+" ⟩",R-280,yp+16,280,18,ice,750,"right",serif);
            return yp+46;
          }
        });
      }

      // ---- FRAME 04A：《羁绊定格》（全幅 canopy 星林实景剧照！）----
      if(hasBond){
        y=filmCut("BOND STILL","羁绊定格",y);
        const bTop=y,bBgIdx=paint.length;
        y+=28;
        text("SCENE 04  ·  TIMELESS BONDS",L,y+12,W-280,16,ice,750);
        text("⟨ "+secBadges.bond+" ⟩",R-300,y+12,300,19,gold,750,"right",serif);
        y+=40;
        const bTags=[];
        if(num(album?.currently_held_bond_ces))bTags.push("珍藏羁绊礼装 "+fmt(album.currently_held_bond_ces)+" 张");
        if(num(r.bond15))bTags.push("羁绊 15+ "+fmt(r.bond15)+" 位");
        if(jp&&num(r.bond16))bTags.push("羁绊 16+ "+fmt(r.bond16)+" 位");
        if(bTags.length){text(bTags.join("   ·   "),L,y+14,W,21,"#ffe8a6",700,"center");y+=44;}

        if(bondShown.length){
          const gap=20,cw=(W-gap*(bondShown.length-1))/bondShown.length;
          bondShown.forEach((m,idx)=>{
            const x=L+idx*(cw+gap);
            rect(x,y,cw,148,"rgba(6,14,28,0.68)");
            strokeRect(x,y,cw,148,"rgba(245,203,110,0.34)",1.2);
            if(!art("ce-"+m.id,x+14,y+16,116,116)){rect(x+14,y+16,116,116,"#162640");text("礼装",x+18,y+74,108,17,muted,600,"center");}
            text("REC  ·  "+(bondShown.length>1?(idx?"最近收到":"最早收到"):"珍藏礼装"),x+144,y+28,cw-158,16,gold,750);
            const mn=wrap(m.name||"羁绊礼装",cw-158,20,750).slice(0,2);
            block(mn,x+144,y+46,cw-158,20,27,"#ffffff",750);
            text(str(m.servant_name)+" · "+day(m.day),x+144,y+122,cw-158,16,muted,550);
          });
          y+=168;
        }
        if(bondYears.length){
          const yl=wrapTokens(bondYears.map(v=>v.year+"年 "+fmt(v.count)+"张"),"   ·   ",W-20,18,600);
          block(yl,L+10,y+4,W-20,18,28,"#dce8fa",600,"center");
          y+=yl.length*28+18;
        }
        const bEnd=y+8;
        const cImg=scenePic("grove");
        paint.splice(bBgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(FL,bTop,FW,bEnd-bTop);c.clip();
          if(cImg){
            c.globalAlpha=0.58;
            const sc=Math.max(FW/cImg.naturalWidth,(bEnd-bTop)/cImg.naturalHeight);
            c.drawImage(cImg,FL+(FW-cImg.naturalWidth*sc)/2,bTop,cImg.naturalWidth*sc,cImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(6,14,28,0.62)";c.fillRect(FL,bTop,FW,bEnd-bTop);
        });
        y=bEnd;
      }

      // ---- FRAME 04B：《终章决战》（全幅 arena 宽银幕分镜：支柱七树战置顶压轴！）----
      if(hasBattle){
        y=filmCut("CLIMAX BATTLE","终章决战",y);
        const fTop=y,fBgIdx=paint.length;
        y+=28;
        text("SCENE 05  ·  FINALE & EXPEDITION",L,y+12,W-280,16,amber,750);
        text("⟨ "+secBadges.battle+" ⟩",R-300,y+12,300,19,gold,750,"right",serif);
        y+=42;

        if(hasRaid){
          line(L,y,R,y,"rgba(245,203,110,0.44)",1.4);
          art("war-407",L+8,y+18,232,72);
          text("支柱七树战  ·  终章追忆总通关",L+258,y+38,420,24,"#fff4d8",800,"left",serif);
          text("第二部终章实绩定格",L+258,y+74,420,18,muted,550);
          calligraphyArt(fmt(raid.total)+" 次",R-250,y+54,242,48,{align:"right",family:displayNum,skew:false,weight:900});
          line(L,y+106,R,y+106,"rgba(245,203,110,0.44)",1.4);
          y+=122;

          // 无笨重红框：半透明电影字幕 4×2 八柱列阵
          const pillars=rows(raid.pillars);
          const cols=4,cw=W/4,ch=84;
          pillars.forEach((p,idx)=>{
            const x=L+(idx%cols)*cw,v=y+Math.floor(idx/cols)*ch;
            if(idx%cols>0)line(x,v+12,x,v+ch-12,"rgba(255,255,255,0.12)",1);
            if(Math.floor(idx/cols)>0)dashedLine(x+12,v,x+cw-12,v,"rgba(255,255,255,0.12)",1,[4,4]);
            art("class-"+p.class_id,x+14,v+20,42,42);
            text(p.name,x+64,v+28,cw-70,17,ink,700);
            text(fmt(p.count)+" 次",x+64,v+56,cw-70,22,gold,850,"left",displayNum);
          });
          y+=Math.ceil(pillars.length/cols)*ch+18;
        }
        if(hasGrandDuel){
          art("class-1001",L+10,y+12,42,42);
          text("冠位钻研战  ·  累计通关",L+64,y+33,440,23,"#fff4d8",800,"left",serif);
          calligraphyArt(fmt(grandDuel.total)+" 次",R-240,y+33,230,38,{align:"right",family:displayNum,skew:false,weight:900});
          line(L,y+66,R,y+66,"rgba(245,203,110,0.4)",1.2);
          y+=76;
          const gdRows=rows(grandDuel.classes);
          const gCols=3,gcw=W/3,gch=66;
          gdRows.forEach((g,idx)=>{
            const x=L+(idx%gCols)*gcw,v=y+Math.floor(idx/gCols)*gch;
            if(idx%gCols>0)line(x,v+10,x,v+gch-10,"rgba(255,255,255,0.12)",1);
            if(Math.floor(idx/gCols)>0)dashedLine(x+12,v,x+gcw-12,v,"rgba(255,255,255,0.12)",1,[4,4]);
            art("class-"+g.class_id,x+14,v+13,38,38);
            text(g.name,x+62,v+33,100,18,ink,700);
            text(fmt(g.clear)+" 次",x+gcw-120,v+33,106,21,gold,850,"right",displayNum);
          });
          y+=Math.ceil(gdRows.length/gCols)*gch+16;
        }
        if(questRows.length){
          line(L,y,R,y,lineCol,1);
          const cw=W/questRows.length;
          questRows.forEach(([label,q],idx)=>{
            const x=L+idx*cw;
            if(idx)line(x,y+14,x,y+104,"rgba(255,255,255,0.14)",1);
            text(label,x+10,y+24,cw-20,16,ice,750,"center");
            const qn=wrap(q.name,cw-20,18,650).slice(0,2);
            block(qn,x+10,y+40,cw-20,18,24,"#ffffff",650,"center");
            text(fmt(q.count)+" 次",x+10,y+98,cw-20,24,gold,850,"center",displayNum);
          });
          y+=120;
        }
        const fEnd=y+12;
        const arImg=scenePic("arena");
        paint.splice(fBgIdx,0,()=>{
          if(!c.save||!c.rect||!c.clip)return;
          c.save();c.beginPath();c.rect(FL,fTop,FW,fEnd-fTop);c.clip();
          if(arImg){
            c.globalAlpha=0.50;
            const sc=Math.max(FW/arImg.naturalWidth,(fEnd-fTop)/arImg.naturalHeight);
            c.drawImage(arImg,FL+(FW-arImg.naturalWidth*sc)/2,fTop,arImg.naturalWidth*sc,arImg.naturalHeight*sc);
          }
          c.restore();
          c.fillStyle="rgba(10,6,14,0.68)";c.fillRect(FL,fTop,FW,fEnd-fTop);
        });
        y=fEnd;
      }

      // ---- END CREDITS：拂晓海岸片尾演职表（全幅 shore.webp 实景 + 电影节月桂金标印记 + 谢幕台词）----
      y=filmCut("END CREDITS","片尾字幕",y);
      const footStart=y,footBgIdx=paint.length;
      y+=36;
      if(remembrances.length){
        text("HIGHLIGHTS  ·  难忘瞬间",L,y+14,W,19,gold,750,"center",serif);
        y+=42;
        for(const fact of remembrances){
          const lines=wrap(fact,W-40,20,450,bodySerif);
          block(lines,L+20,y,W-40,20,31,"#eef4ff",450,"center",bodySerif);
          y+=lines.length*31+8;
        }
        y+=14;
      }
      if(unlockedHonors.length>=2){
        text("AWARDS  ·  解锁的御主印记",L,y+14,W,20,gold,800,"center",serif);
        y+=42;
        const cols=3,gap=14,cell=(W-gap*(cols-1))/cols,pillH=44;
        unlockedHonors.forEach((h,idx)=>{
          const x=L+(idx%cols)*(cell+gap),v=y+Math.floor(idx/cols)*(pillH+12);
          text("⟨  "+h.name+"  ⟩",x+4,v+pillH/2,cell-8,19,"#ffe7a8",750,"center",serif);
          line(x+24,v+pillH-4,x+cell-24,v+pillH-4,"rgba(245,203,110,0.28)",1);
        });
        y+=Math.ceil(unlockedHonors.length/cols)*(pillH+12)+22;
      }
      if(answer){
        calligraphyArt("“"+answer+"”",L,y+36,W,50,{align:"center",wings:true});
        y+=92;
      }
      line(L,y,R,y,"rgba(245,203,110,0.34)",1.2);
      text("FIN   ·   御主自制纪念册   ·   非官方作品   ·   素材版权归原权利人所有",L,y+34,W,17,"#889bb4",450,"center");
      y+=64;
      const footEnd=y;
      const shImg=scenePic("shore");
      paint.splice(footBgIdx,0,()=>{
        if(!c.save||!c.rect||!c.clip)return;
        c.save();c.beginPath();c.rect(FL,footStart,FW,footEnd-footStart);c.clip();
        if(shImg){
          c.globalAlpha=0.46;
          const sc=Math.max(FW/shImg.naturalWidth,(footEnd-footStart)/shImg.naturalHeight);
          c.drawImage(shImg,FL+(FW-shImg.naturalWidth*sc)/2,footStart,shImg.naturalWidth*sc,shImg.naturalHeight*sc);
        }
        c.restore();
        c.fillStyle=gradient(0,footStart,0,footEnd,"rgba(6,11,22,0.72)","rgba(4,7,14,0.92)");
        c.fillRect(FL,footStart,FW,footEnd-footStart);
      });

      const finalH=y;
      // 贯穿整卷的 35mm 左右胶片齿孔轨道（最后叠加在左右 36px 边缘，不覆盖任何文字！）
      filmSprockets(0,finalH);
      paint.splice(pageBgIdx,0,()=>{c.fillStyle=bg;c.fillRect(0,0,width,finalH);});
      return finalH;
    }

    // =========================================================================
    // 风格六：经典蓝白统计图（Classic Chaldea — 与前 5 套完全共用同一套极速 Canvas 引擎）
    // =========================================================================
    function layoutClassic(){
      const L=48,R=width-48,W=R-L;
      const bg="#e9f4f9",card="#ffffff",cardTint="#f3f9fc",border="#c7dfec",deep="#133a56",mid="#3a6580",muted="#62869c",accent="#1c74a8",gold="#b87b16",rose="#b83b4a";
      let y=0;
      const pageBgIdx=paint.length;
      const asOfText=day(data.as_of);

      // 顶部经典迦勒底天蓝渐变抬头
      const hdrH=friendCode?218:192;
      rect(0,0,width,hdrH,gradient(0,0,width,hdrH,"#123c62","#1d5e8e","#2a7fb3"));
      sceneOverlay("gate",width-130,hdrH/2,240,240,0.18,"screen");
      rect(0,hdrH-5,width,5,"#f0c46c");
      text((jp?"FGO JP":"FGO CN")+"  ·  CHALDEA ACCOUNT STATISTICS",L,36,W-260,17,"#bce4ff",700,"left",displayNum);
      text(asOfText?"统计截止 "+asOfText:"个人抓包统计",R-250,36,250,17,"#d4eefc",600,"right",displayNum);
      const titleLine=nameAllowed&&nickname?nickname:(jp?"迦勒底御主（日服）":"迦勒底御主（国服）");
      text(titleLine,L,88,W-268,42,"#ffffff",800,"left",face);
      const honorTag=badge||secBadges.tenure||"迦勒底御主";
      rect(R-248,66,248,40,"rgba(255,255,255,0.16)");
      strokeRect(R-248,66,248,40,"rgba(240,196,108,0.75)",1.4);
      text("✦ "+honorTag,R-240,86,232,19,"#ffe7a8",750,"center",serif);

      const metaParts=[
        jp?"日服 JP":"国服 CN",
        day(a.created_day)?"建号 "+day(a.created_day):"",
        num(a.tenure_days)?"同行 "+fmt(a.tenure_days)+" 天":"",
        num(a.total_login_days)?"累计登录 "+fmt(a.total_login_days)+" 天":"",
        num(a.consecutive_login_days)?"连续 "+fmt(a.consecutive_login_days)+" 天":"",
      ].filter(Boolean).join("   ·   ");
      text(metaParts,L,146,W,20,"#e3f4ff",600,"left",face);
      if(friendCode){
        rect(L,168,340,34,"rgba(11,30,52,0.34)");
        strokeRect(L,168,340,34,"rgba(188,228,255,0.45)",1);
        text("好友 ID："+friendCode,L+14,185,312,19,"#ffffff",700,"left",displayNum);
      }
      y=hdrH+24;

      const secHeader=(no,title,rightNote,yPos)=>{
        rect(L,yPos,W,42,"#dff0f8");
        rect(L,yPos,6,42,accent);
        strokeRect(L,yPos,W,42,border,1);
        text(no,L+16,yPos+21,42,18,accent,800,"left",displayNum);
        text(title,L+56,yPos+21,W-290,22,deep,800,"left",face);
        if(rightNote)text(rightNote,R-224,yPos+21,210,17,mid,650,"right",face);
        return yPos+54;
      };

      // 区块 01：中意从者 + 圣晶石召唤与幸运评级（双列）
      if(favorites.length||hasSummon){
        y=secHeader("01","账号焦点与圣晶石召唤",luckGrade?"幸运评级 "+luckGrade:"",y);
        const gap=18;
        const leftW=favorites.length?340:0;
        const rightX=leftW?L+leftW+gap:L;
        const rightW=R-rightX;
        const boxH=328;
        if(favorites.length){
          const f=favorites[0];
          rect(L,y,leftW,boxH,card);
          strokeRect(L,y,leftW,boxH,border,1.2);
          art(portraitKey,L+16,y+16,leftW-32,208);
          text(str(f.name)||"中意从者",L+16,y+246,leftW-32,22,deep,800,"center",face);
          const fMeta=[num(f.level)?"Lv."+f.level:"",num(f.np_level)?"宝具"+f.np_level:"",num(f.bond_level)?"羁绊"+f.bond_level:"",f.grand?"冠位":""].filter(Boolean).join(" · ");
          text(fMeta,L+16,y+278,leftW-32,17,mid,650,"center",displayNum);
          text(f.roles?.includes("favorite")?"中意从者":"展示从者",L+16,y+306,leftW-32,15,muted,600,"center");
        }
        if(hasSummon){
          rect(rightX,y,rightW,boxH,card);
          strokeRect(rightX,y,rightW,boxH,border,1.2);
          const padX=rightX+20;
          if(ssrTotal!=null){
            text("五星累计获得",padX,y+32,220,17,mid,700);
            text(fmt(ssrTotal)+" 五星",padX,y+74,300,42,gold,850,"left",displayNum);
          }
          if(luckGrade){
            rect(rightX+rightW-166,y+20,146,84,cardTint);
            strokeRect(rightX+rightW-166,y+20,146,84,accent,1.4);
            text("幸运等级",rightX+rightW-166,y+40,146,16,mid,700,"center");
            text(luckGrade,rightX+rightW-166,y+78,146,36,accent,850,"center",displayNum);
          }
          line(padX,y+118,rightX+rightW-20,y+118,border,1);
          const sMetrics=[
            pullsAllowed&&num(s.pulls)?["累计圣晶石抽数",fmt(s.pulls)+" 抽"]:null,
            pullsAllowed&&num(s.year_pulls)?[String(s.year||"今年")+" 年抽数",fmt(s.year_pulls)+" 抽"]:null,
            num(s.bags)?["福袋记录",fmt(s.bags)+" 个"]:null,
            num(s.rate_after)?["扣保底出率",percent(s.rate_after)]:null,
            num(s.rate_before)?["含保底出率",percent(s.rate_before)]:null,
            pullsAllowed&&num(s.friend_pulls)?["友情池抽数",fmt(s.friend_pulls)+" 抽"]:null,
          ].filter(Boolean);
          const cols=3,cellW=(rightW-40)/cols;
          sMetrics.slice(0,6).forEach(([k,v],idx)=>{
            const cx=padX+(idx%cols)*cellW,cy=y+134+Math.floor(idx/cols)*64;
            text(k,cx,cy+12,cellW-10,15,muted,600);
            text(v,cx,cy+42,cellW-10,21,deep,800,"left",displayNum);
          });
          if(beatText){
            rect(padX,y+boxH-44,rightW-40,30,cardTint);
            text(beatText,padX+10,y+boxH-29,rightW-60,16,accent,700);
          }
        }
        y+=boxH+22;
      }

      // 区块 02：灵基图鉴与养成进度
      if(hasCollection){
        const pctText=num(collection?.owned_types)&&num(collection?.released_types)?((collection.owned_types/collection.released_types)*100).toFixed(2)+"%":"";
        y=secHeader("02","灵基图鉴与从者养成",pctText?"图鉴完成率 "+pctText:"",y);
        const topH=108;
        rect(L,y,W,topH,card);
        strokeRect(L,y,W,topH,border,1.2);
        const dexMetrics=[
          ["图鉴已收集",num(collection?.owned_types)&&num(collection?.released_types)?fmt(collection.owned_types)+" / "+fmt(collection.released_types):fmt(collection?.owned_types)],
          ["五星图鉴",num(collection?.owned_ssr_types)?fmt(collection.owned_ssr_types)+" 位":"—"],
          ["五宝从者",num(r.np5)?fmt(r.np5)+" 位":"—"],
          ["五星五宝",num(r.ssr_np5)?fmt(r.ssr_np5)+" 位":"—"],
          ["Lv.120 从者",num(r.level120)?fmt(r.level120)+" 位":"—"],
          ["圣杯从者",num(r.grailed)?fmt(r.grailed)+" 位":"—"],
        ];
        const mW=(W-24)/dexMetrics.length;
        dexMetrics.forEach(([k,v],idx)=>{
          const x=L+12+idx*mW;
          if(idx)line(x,y+20,x,y+topH-20,border,1);
          text(k,x+6,y+32,mW-12,15,muted,650,"center");
          text(v,x+6,y+70,mW-12,23,idx===0?accent:deep,800,"center",displayNum);
        });
        y+=topH+12;

        // 九职阶分布
        const cH=98,cW=(W-16)/9;
        rect(L,y,W,cH,card);
        strokeRect(L,y,W,cH,border,1.2);
        classes.forEach(([key,cid,label],idx)=>{
          const x=L+8+idx*cW;
          if(idx)line(x,y+14,x,y+cH-14,border,1);
          art("class-"+cid,x+cW/2-18,y+10,36,36);
          text(label,x+4,y+60,cW-8,14,mid,650,"center");
          text(fmt(collection?.by_class?.[key]??0),x+4,y+82,cW-8,18,deep,800,"center",displayNum);
        });
        y+=cH+22;
      }

      // 区块 03：最难忘的卡池（历年与今年）
      if(pullsAllowed&&(poolsAll.length||poolsYear.length)){
        y=secHeader("03","重点卡池抽数记录",poolsYear.length?String(s.year||"今年")+" 年抽得最多的卡池":"",y);
        const groups=[
          poolsAll.length?["历年最多",poolsAll]:null,
          poolsYear.length?[String(s.year||"今年")+" 年最多",poolsYear]:null,
        ].filter(Boolean);
        const colW=groups.length===2?(W-16)/2:W;
        let maxGH=0;
        groups.forEach(([title,list],gIdx)=>{
          const gx=L+gIdx*(colW+16);
          const gh=44+list.length*82+10;
          if(gh>maxGH)maxGH=gh;
          rect(gx,y,colW,gh,card);
          strokeRect(gx,y,colW,gh,border,1.2);
          rect(gx,y,colW,40,cardTint);
          text(title,gx+16,y+20,colW-32,18,deep,800);
          list.forEach((p,idx)=>{
            const py=y+46+idx*82;
            if(idx)line(gx+14,py-4,gx+colW-14,py-4,border,1);
            const bk=p.image_id?(jp?"banner-jp-image-":"banner-image-")+p.image_id:"";
            if(bk&&photo(bk))art(bk,gx+14,py+6,154,60);
            else drawPoolFallback(gx+14,py+6,154,60,36,cardTint);
            text(str(p.name)||"未知卡池",gx+180,py+24,colW-278,17,deep,700);
            text(p.tied?"并列第 "+(p.rank||1)+" 名":"第 "+(p.rank||idx+1)+" 名",gx+180,py+52,colW-278,14,muted,600);
            text(fmt(p.pulls)+" 抽",gx+colW-92,py+38,78,19,gold,800,"right",displayNum);
          });
        });
        y+=maxGH+22;
      }

      // 区块 04：养成资源、QP 与金银铜素材宝箱
      if(hasWorkshop){
        y=secHeader("04","养成消耗、珍贵资源与高频素材",num(cost.qp)?"累计养成约 "+fmt(cost.qp)+" QP":"",y);
        if(num(cost.qp)||num(data.qp)||resList.length){
          const rH=120;
          rect(L,y,W,rH,card);
          strokeRect(L,y,W,rH,border,1.2);
          const rItems=[];
          if(num(cost.qp))rItems.push(["1","养成 QP",fmt(cost.qp)+" QP"]);
          if(num(data.qp))rItems.push(["1","当前 QP",fmt(data.qp)+" QP"]);
          for(const [,iid,label,res] of resList){
            const used=num(res.represented_consumed)?fmt(res.represented_consumed):"—";
            const inv=num(res.current_inventory)?fmt(res.current_inventory):"—";
            rItems.push([String(iid),label,"已用 "+used+" / 余 "+inv]);
          }
          const cellW=(W-20)/Math.max(1,rItems.length);
          rItems.forEach(([iid,label,val],idx)=>{
            const x=L+10+idx*cellW;
            if(idx)line(x,y+16,x,y+rH-16,border,1);
            art("item-"+iid,x+cellW/2-22,y+12,44,44);
            text(label,x+6,y+72,cellW-12,15,mid,700,"center");
            text(val,x+6,y+98,cellW-12,14,deep,750,"center",displayNum);
          });
          y+=rH+14;
        }
        if(matGroups.length){
          const cW=(W-16*(matGroups.length-1))/matGroups.length;
          const mH=276;
          matGroups.forEach(([list,label,,kind],gIdx)=>{
            const gx=L+gIdx*(cW+16);
            rect(gx,y,cW,mH,card);
            strokeRect(gx,y,cW,mH,border,1.2);
            rect(gx,y,cW,36,cardTint);
            text(label+"消耗前三",gx+14,y+18,cW-28,17,deep,800);
            drawRealChest(kind,gx+62,y+134,0.34);
            const top=list[0];
            if(top){
              art("item-"+top.id,gx+118,y+52,58,58);
              text(str(top.name),gx+184,y+66,cW-196,17,deep,800);
              text(fmt(top.count)+" 个",gx+184,y+96,cW-196,19,gold,850,"left",displayNum);
              if(top.servant_name)text("消耗最多："+top.servant_name,gx+14,y+148,cW-28,14,muted,600);
            }
            list.slice(1,3).forEach((m,i)=>{
              const sy=y+176+i*44;
              line(gx+12,sy-4,gx+cW-12,sy-4,border,1);
              art("item-"+m.id,gx+14,sy+4,32,32);
              text(str(m.name),gx+54,sy+20,cW-148,15,deep,700);
              text(fmt(m.count)+" 个",gx+cW-90,sy+20,76,16,mid,750,"right",displayNum);
            });
          });
          y+=mH+22;
        }
      }

      // 区块 05：羁绊、周回、支柱七树战与冠位钻研战
      if(hasBond||hasBattle){
        y=secHeader("05","羁绊同行、周回与终章/冠位战绩","",y);
        const gap=16;
        const leftW=hasBond&&hasBattle?Math.floor((W-gap)*0.44):W;
        const rightX=hasBond&&hasBattle?L+leftW+gap:L;
        const rightW=R-rightX;
        let ly=y,ry=y;
        if(hasBond){
          const bH=124+(memories.length?Math.min(2,memories.length)*66+12:0);
          rect(L,ly,leftW,bH,card);
          strokeRect(L,ly,leftW,bH,border,1.2);
          rect(L,ly,leftW,36,cardTint);
          text("羁绊礼装与满绊从者",L+14,ly+18,leftW-28,17,deep,800);
          const bStats=[
            ["持有羁绊礼装",fmt(album?.currently_held_bond_ces)],
            ["羁绊 15 级",fmt(r.bond15)],
            ...(jp&&num(r.bond16)&&r.bond16>0?[["羁绊 16 级及以上",fmt(r.bond16)]]:[]),
          ];
          const bw=(leftW-20)/bStats.length;
          bStats.forEach(([k,v],idx)=>{
            const bx=L+10+idx*bw;
            if(idx)line(bx,ly+48,bx,ly+108,border,1);
            text(k,bx+4,ly+60,bw-8,14,muted,650,"center");
            text(v,bx+4,ly+94,bw-8,24,accent,800,"center",displayNum);
          });
          memories.slice(0,2).forEach((m,idx)=>{
            const my=ly+128+idx*66;
            line(L+14,my-4,L+leftW-14,my-4,border,1);
            art("ce-"+m.id,L+14,my+6,48,48);
            text(str(m.name),L+72,my+20,leftW-86,16,deep,750);
            text([str(m.servant_name),day(m.day)].filter(Boolean).join(" · "),L+72,my+44,leftW-86,14,muted,600);
          });
          ly+=bH+12;
        }
        if(hasBattle){
          if(questRows.length){
            const qH=42+questRows.length*38+10;
            rect(rightX,ry,rightW,qH,card);
            strokeRect(rightX,ry,rightW,qH,border,1.2);
            rect(rightX,ry,rightW,36,cardTint);
            text("最高周回关卡",rightX+14,ry+18,rightW-28,17,deep,800);
            questRows.forEach(([tag,item],idx)=>{
              const qy=ry+44+idx*38;
              if(idx)line(rightX+12,qy-4,rightX+rightW-12,qy-4,border,1);
              text(tag,rightX+14,qy+16,74,14,accent,750);
              text(str(item.name),rightX+92,qy+16,rightW-188,15,deep,700);
              text(fmt(item.count)+" 次",rightX+rightW-92,qy+16,78,16,gold,800,"right",displayNum);
            });
            ry+=qH+12;
          }
          if(hasRaid){
            const pillars=rows(raid.pillars);
            const rH=50+Math.ceil(pillars.length/2)*38+10;
            rect(rightX,ry,rightW,rH,card);
            strokeRect(rightX,ry,rightW,rH,border,1.2);
            rect(rightX,ry,rightW,40,"#143d63");
            art("war-407",rightX+10,ry+6,92,28);
            text("终章 · 支柱七树战",rightX+110,ry+20,rightW-220,16,"#ffffff",750);
            text(fmt(raid.total)+" 次",rightX+rightW-104,ry+20,90,18,"#ffe399",850,"right",displayNum);
            const pW=(rightW-20)/2;
            pillars.forEach((p,idx)=>{
              const px=rightX+10+(idx%2)*pW,py=ry+48+Math.floor(idx/2)*38;
              art("class-"+p.class_id,px+4,py+4,26,26);
              text(p.name,px+36,py+17,pW-100,15,deep,700);
              text(fmt(p.count),px+pW-60,py+17,52,16,accent,800,"right",displayNum);
            });
            ry+=rH+12;
          }
          if(hasGrandDuel){
            const gdRows=rows(grandDuel.classes);
            const gdH=50+Math.ceil(gdRows.length/3)*38+10;
            rect(rightX,ry,rightW,gdH,card);
            strokeRect(rightX,ry,rightW,gdH,border,1.2);
            rect(rightX,ry,rightW,40,"#1d557e");
            text("冠位钻研战（9 职阶）",rightX+14,ry+20,rightW-136,16,"#ffffff",750);
            text(fmt(grandDuel.total)+" 次",rightX+rightW-116,ry+20,102,18,"#ffe399",850,"right",displayNum);
            const gW=(rightW-20)/3;
            gdRows.forEach((g,idx)=>{
              const gx=rightX+10+(idx%3)*gW,gy=ry+48+Math.floor(idx/3)*38;
              art("class-"+g.class_id,gx+4,gy+5,26,26);
              text(g.name,gx+34,gy+18,48,15,deep,700);
              text(fmt(g.clear),gx+gW-58,gy+18,50,16,rose,800,"right",displayNum);
            });
            ry+=gdH+12;
          }
        }
        y=Math.max(ly,ry)+10;
      }

      // 区块 06：助战编成（勾选显示助战时呈现普通助战 + 原生 9/11 列冠位盘）
      if(hasSupports){
        y=drawSupportsBlock(y,{
          left:L,right:R,accent,panelBg:card,cardBg:cardTint,border,ink:deep,sub:mid,muted,pillBg:"#e3f2fa",
          header:(title,eng,honor,yPos)=>secHeader("06",title,honor||eng,yPos)
        });
        y+=10;
      }

      // 页脚版权说明
      line(L,y+4,R,y+4,border,1.2);
      text("非官方个人统计工具 · 本图由浏览器本地绘制",L,y+30,W,15,muted,500,"center");
      const finalH=y+56;
      paint.splice(pageBgIdx,0,()=>{c.fillStyle=bg;c.fillRect(0,0,width,finalH);});
      return finalH;
    }

    // 分发至 5 套独立骨架排版引擎（「经典统计图」直接走原版报表视图）
    const dispatch={
      chaldea:layoutChaldea,
      newspaper:layoutNewspaper,
      dossier:layoutDossier,
      gallery:layoutGallery,
      finale:layoutFinale,
    };
    const totalHeight=Math.max(760,Math.ceil((dispatch[styleId]||layoutChaldea)()));
    sheet.height=totalHeight;
    for(const step of paint)step();
    return sheet;
  }

  return {draw,STYLES,allHonors};
})();
