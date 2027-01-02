// 直接运行安装包共用的统计脚本。用人工抽数验证榜单和宝具校准。
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const ctx = {
  window: {addEventListener() {}},
  document: {querySelector() {return null;}, getElementById() {return null;}},
  fetch() {assert.fail("榜单计算不应联网");},
};
const source = fs.readFileSync(process.argv[2], "utf8");
const anchor = "  function makeExpandBox";
assert.equal(source.split(anchor).length, 2);
vm.runInNewContext(source.replace(anchor, `  globalThis.clearTestDecisions=()=>{bagChoices.clear();bagDeductions.clear();};
  globalThis.choices=(data,pos,delta,compare)=>{
    payload=data;compareBefore=compare;
    const m=buildDigest(), row=m.bags.rows[0], u=m.bagList[0];
    if (pos!==null) toggleSource(row,row.sources[pos]);
    if (delta) setDeduction(row.sid,u.deducted+delta,u.automatic);
    return {ded:buildDigest().bagList[0].deducted,
      confirmed:row.sources.filter(s=>canConfirm(s)&&sourceEnabled(s)).length,
      hint:m.unresolvedBags[0].bagHint};
  };
  globalThis.rank = (data, deductions, prior=false) => {
    compareBefore = prior;
    payload = data;
    bagDeductions = new Map(deductions);
    return buildDigest();
  };
  function makeExpandBox`), ctx);

function testBagEvidence() {
  const sid = 204800, id = 50031251, bag = 50045161;
  const data = {region:"JP", servants:{[sid]:{copies:1}}, records:[
    {id,kind:"stone",pulls:13},
    {id:bag,kind:"lucky",pulls:11,bag_matches:[{reason:"auto",inferred:true,svt_id:sid,count:1}]},
    {id:50040501,kind:"lucky",pulls:11,bag_hint:700600,bag_clue:"window"},
    {id:503,kind:"lucky",pulls:11,bag_candidates:[1100900,2500400],bag_clue:"copies"}
  ]};
  const digest = (manual=[],prior=false)=>ctx.rank(data,manual,prior);
  ctx.clearTestDecisions();
  const m=digest();
  assert.equal(m.bags.matched,1);
  assert.equal(m.bags.byId.get(sid).sources[0].inferred,true);
  assert.equal(m.unresolvedBags.length,2);
  assert.equal(m.unresolvedBags[0].bagClue,"window");
  assert.equal(m.unresolvedBags[1].bagCandidates.length,2);
  assert.equal(m.luckyBagPulls,33);
  assert.equal(m.snipe1.length,0);
  assert.equal(m.missed.length,0);
  assert.equal(m.bagList[0].totalPulls,13);
  assert.equal(m.bagList[0].effCopies,0);
  assert.equal(digest([],true).snipe1[0].svtId,sid);
  assert.equal(digest([[sid,0]]).snipe1[0].totalPulls,13);
  ctx.clearTestDecisions();
  const coin = {...data,servants:{[sid]:{copies:2}},records:[
    data.records[0],{id:50044781,kind:"lucky",pulls:11,bag_matches:[{reason:"coin",svt_id:sid,count:1}]},
    data.records[2]
  ]};
  const act = (pos=null,delta=0,prior=false)=>ctx.choices(coin,pos,delta,prior);
  assert.equal(act().ded,0);
  assert.equal(act(0).ded,1);
  assert.equal(act().confirmed,1);
  assert.equal(act(null,0,true).ded,0);
  assert.equal(act().ded,1);
  assert.equal(act(0).ded,0);
  assert.equal(act(null,1).ded,1);
  assert.equal(act(0).ded,1);
  assert.equal(act().confirmed,0);
  ctx.clearTestDecisions();
}
testBagEvidence();

for (const [region,id,sid] of [["CN",5001138,203200], ["JP",50044531,506200]]) {
  for (const pulls of [0,1,10,11,33,49,50,51]) {
    for (const copies of [0,1,2,3,4,5,6]) {
      for (let minus = 0; minus <= copies; ++minus) {
        const input = {region, records:[{id,pulls}], servants:{[sid]:{copies}}};
        const data = ctx.rank(input, [[sid,minus]]);
        const effective = copies - minus;
        const expected = {
          brightest: pulls > 0 && effective >= 2,
          smoothestNp5: pulls > 0 && effective >= 5,
          toughest: pulls >= 50 && effective >= 1,
          snipe1: pulls > 0 && effective === 1,
          missed: pulls > 0 && copies === 0,
        };
        for (const [board, included] of Object.entries(expected)) {
          const rows = data[board];
          const note = JSON.stringify({region,pulls,copies,minus,board});
          assert.deepEqual([...rows].map(u=>u.svtId), included ? [sid] : [], note);
          if (included && effective > 0) assert.equal(rows[0].avg, pulls / effective, note);
        }
        assert.equal(data.totalSummonPulls, pulls);
      }
    }
  }
}

// 福袋抽数、自动校准和手动撤销相互独立。
for (const [region, id, bag] of [["CN",5001138,5001546], ["JP",50006541,50010531]]) {
  const sid = 203200;
  const digest = (copies, reason, count=1, manual=[], earlier=false) => {
    const hits = reason ? [{svt_id:sid, reason, count}] : [];
    const records = [{id,pulls:10},{id:bag,kind:"lucky",pulls:11,bag_matches:hits}];
    return ctx.rank({region,records,servants:{[sid]:{copies}}},manual,earlier);
  };
  const auto = digest(1,"auto");
  assert.equal(auto.bags.matched,1);
  assert.equal(auto.bagList[0].effCopies,0);
  assert.equal(auto.snipe1.length,0);
  assert.equal(auto.missed.length,0);
  assert.equal(auto.totalSummonPulls,21);
  assert.equal(auto.luckyBagPulls,11);
  assert.equal(auto.topPoolsAll.length,1);
  assert.equal(auto.topUnitsAll[0].rawCopies,1);
  assert.equal(auto.topUnitsAll[0].totalPulls,10);
  assert.equal(digest(1,"auto",1,[],true).snipe1.length,1);
  assert.equal(digest(1,"auto",1,[[sid,0]]).snipe1.length,1);
  assert.equal(digest(2,"auto",1,[[sid,1]]).snipe1.length,1);
  assert.equal(digest(5,"auto").smoothestNp5.length,0);
  assert.equal(digest(6,"auto").smoothestNp5[0].avg,2);
  assert.equal(digest(3,"auto",2).snipe1.length,1);
  assert.equal(digest(1,"auto",2).bags.matched,0);
  assert.equal(digest(1,"auto",2).bags.pending,2);
  assert.equal(digest(1,"auto",2).snipe1.length,1);
  assert.equal(digest(1,null).unresolvedBags.length,1);
  assert.equal(digest(1,null).snipe1.length,1);
  for (const reason of ["period","unknown","outside","conflict"]) {
    const pending = digest(1,reason);
    assert.equal(pending.bags.pending,1);
    assert.equal(pending.snipe1.length,1);
    assert.equal(digest(1,reason,1,[[sid,1]]).snipe1.length,0);
  }
}

// 国服梅芙一宝来自自选，历史投入保留，撤销后可回到一发入魂。
{
  const run = (data,manual=[]) => ctx.rank(data,manual);
  const sid = 401300;
  ctx.clearTestDecisions();
  for (const kind of ["special", "ticket"]) {
    const data = {region:"CN", servants:{[sid]:{copies:1,story:true,exchanges:{[kind]:1}}},
      records:[{id:5001104,kind:"stone",pulls:9}]};
    const m = run(data);
    assert.equal(m.snipe1.length,0);
    assert.equal(m.missed.length,0);
    assert.equal(m.topUnitsAll[0].rawCopies,1);
    assert.equal(m.topUnitsAll[0].totalPulls,9);
    assert.equal(m.bagList[0].effCopies,0);
    assert.equal(run(data,[[sid,0]]).snipe1[0].svtId,sid);
    assert.equal(run({...data,servants:{[sid]:{copies:1,story:true}}}).snipe1[0].svtId,sid);
  }
}

const path = require("node:path");
const ui = path.resolve(path.dirname(process.argv[2]), "..");

function checkPityCounts(ctx, run, tw) {
  for (const [region, first, second, bag] of [
    ["CN",5002314,5002346,5001546], ["JP",50018531,50020251,50010531],
    ["TW",5002210,5002346,5003019],
  ]) {
    ctx.clearTestDecisions();
    const sid = 100100;
    const sample = (copies, pools = [second, first]) => ({
      region, tw_index:region === "TW" ? tw : undefined,
      servants:{[sid]:{copies:8, limited:true, pickup:{copies,pools}, exchanges:{uso:1}}},
      records:[
        {id:first,kind:"stone",pulls:10,opened_at:1691470800},
        {id:second,kind:"stone",pulls:45,opened_at:1746781200},
        {id:bag,kind:"lucky",pulls:11,bag_matches:[{svt_id:sid,reason:"auto",count:1}]},
      ],
    });
    for (const n of [0,1,2,5,6]) {
      const data = sample(n), m = run(data);
      const unit = m.bagList[0];
      assert.equal(unit.pickupCopies,n);
      assert.equal(unit.effCopies,n);
      assert.equal(unit.deducted,8-n);
      assert.equal(m.bags.matched,1);
      assert.equal(m.bags.exchanged,1);
      assert.equal(m.snipe1.length,Number(n===1));
      assert.equal(m.brightest.length,Number(n>=2));
      assert.equal(m.toughest.length,Number(n>=1));
      assert.equal(m.smoothestNp5.length,Number(n>=5));
      assert.equal(m.missed.length,0);
      assert.equal(m.topUnitsAll[0].rawCopies,8);
      assert.equal(m.topUnitsAll[0].totalPulls,55);
      assert.equal(m.totalSummonPulls,66);
      assert.equal(run(data, [], true).bagList[0].effCopies,8);
      assert.equal(run(data, [[sid,0]]).bagList[0].effCopies,8);
      assert.equal(run(data, [[sid,4]]).bagList[0].effCopies,4);
      assert.equal(run(data).bagList[0].effCopies,n);
    }
    // 组不齐、编号不符、计数异常时整位回到原先的福袋和兑换算法。
    for (const data of [sample(0,[first]), sample(0,[first,first]), sample(0,[first,999]),
                        sample(0,[first,second,999]),sample(-1),sample(null),sample(1.5),sample(9)]) {
      const u = run(data).bagList[0];
      assert.equal(u.pickupCopies, null);
      assert.equal(u.effCopies,6);
    }
    const only = sample(1);
    only.records.pop();
    delete only.servants[sid].exchanges;
    assert.equal(run(only).snipe1[0].svtId,sid);
    assert.equal(run(only,[[sid,0]]).bagList[0].effCopies,8);
  }
  const mixed = {region:"CN", records:[
    {id:35506,kind:"stone",pulls:7}, {id:5002319,kind:"stone",pulls:11},
  ],servants:{701400:{copies:3,limited:true,pickup:{copies:0,pools:[5002319]},exchanges:{uso:1}}}};
  const kept = run(mixed).bagList[0];
  assert.equal(kept.totalPulls,18);
  assert.equal(kept.pickupCopies,null);
  assert.equal(kept.effCopies,2);
  const shared = {region:"JP",records:[
    {id:50032751,kind:"stone",pulls:11},{id:50034591,kind:"stone",pulls:22},
  ],servants:{100100:{copies:4,limited:true,pickup:{copies:2,pools:[50032751,50034591]}}}};
  assert.equal(run(shared).brightest[0].avg,16.5);
  const old = {region:"JP", records:[{id:50010031,kind:"stone",pulls:110}],
    servants:{1100900:{copies:5,limited:true}}};
  assert.equal(run(old).smoothestNp5[0].effCopies,5);
  ctx.clearTestDecisions();
}
checkPityCounts(ctx, (data, manual=[], before=false) => ctx.rank(data,manual,before),
  JSON.parse(fs.readFileSync(path.join(ui,"career/gacha-pickups-tw.json"),"utf8")));

const html = fs.readFileSync(path.join(ui, "index.html"), "utf8");
const styles = fs.readFileSync(path.join(ui, "career/draws-stats.css"), "utf8");
  for (const [region, first, second, bag] of [
    ["CN",5001138,5001139,5001546], ["JP",50006541,50006551,50010531], ["TW",5001138,5001139,5003019],
  ]) {
    const sid = 203200;
    const tw_index = region === "TW" ? JSON.parse(fs.readFileSync(
      path.join(ui,"career","gacha-pickups-tw.json"),"utf8")) : undefined;
    const sample = (copies,exchanges) => ({region,tw_index,records:[
      {id:first,kind:"stone",pulls:10},{id:second,kind:"stone",pulls:50},
    ],servants:{[sid]:{copies,limited:true,exchanges}}});
    const run = (input,manual=[],before=false) => ctx.rank(input,manual,before);
    ctx.clearTestDecisions();
    for (const kind of ["ticket","special","bundle","uso"]) {
      for (const copies of [1,2,3,5,6]) {
        const data = sample(copies,{[kind]:1});
        const m = run(data), n = copies-1;
        assert.equal(m.bags.matched,0);
        assert.equal(m.bags.exchanged,1);
        assert.equal(m.bagList[0].effCopies,n);
        assert.equal(m.topUnitsAll[0].rawCopies,copies);
        assert.equal(m.topUnitsAll[0].totalPulls,60);
        assert.equal(m.topPoolsAll[0].copies,copies);
        assert.equal(m.totalSummonPulls,60);
        assert.equal(m.missed.length,0);
        assert.equal(m.snipe1.length,Number(n===1));
        assert.equal(m.brightest.length,Number(n>=2));
        assert.equal(m.smoothestNp5.length,Number(n>=5));
        assert.equal(m.toughest.length,Number(n>=1));
        if (n) assert.equal(m.toughest[0].avg,60/n);
        assert.equal(run(data,[],true).bagList[0].effCopies,copies);
        assert.equal(run(data,[[sid,0]]).bagList[0].effCopies,copies);
      }
    }
    const combo = sample(6,{ticket:1,uso:2});
    combo.records.push({id:bag,pulls:11,kind:"lucky",bag_matches:[{svt_id:sid,count:1,reason:"auto"}]},
      {id:bag+1,pulls:11,kind:"lucky"});
    const result = run(combo);
    assert.equal(result.bags.matched,1);
    assert.equal(result.bags.exchanged,3);
    assert.equal(result.bagList[0].effCopies,2);
    assert.equal(result.brightest[0].avg,30);
    assert.equal(ctx.choices(combo,1,0,false).ded,3); // 单独取消自选
    assert.equal(ctx.choices(combo,2,0,false).ded,1); // 福袋仍然扣除
    assert.equal(ctx.choices(combo,1,0,false).ded,2);
    assert.equal(ctx.choices(combo,2,0,false).ded,4);
    assert.equal(run(combo,[[sid,2]]).bagList[0].effCopies,4);
    ctx.clearTestDecisions();
    const overflow = {...combo,servants:{[sid]:{...combo.servants[sid],copies:1}}};
    assert.equal(run(overflow).bags.exchanged,0);
    assert.equal(run(overflow).bags.matched,1);
    assert.equal(run(sample(1,{unknown:1,uso:-1})).bagList[0].effCopies,1);
    ctx.clearTestDecisions();
  }

assert.doesNotMatch(html + styles + source,
  /draws-estimate|includeCalendar|纳入本次试算|欧非三榜均不含福袋|编号组和公告时间吻合/);
assert.equal(html.split('id="draws-ranking-note"').length, 2);
const note = html.match(/<template id="draws-ranking-note">[\s\S]*?<\/template>/)[0];
assert(note.replace(/<[^>]+>/g, "").replace(/\s+/g," ").includes(
  "欧非榜为估算，抓包无法还原每一宝的来源（包括部分自选），仅供参考！！！ 效率榜只计已关联的单五星 UP 池抽数，匹配到的福袋宝具自动扣除。"));
assert.match(html, /data-rank-jump="review"[^>]*>福袋宝具核对<\/button>/);
assert.match(html, /data-rank-jump="adjust"[^>]*>宝具校准<\/button>/);
assert.match(styles, /\.a-ranking-note strong \{[^}]*color:#a52824;[^}]*font-weight:800/);
assert(source.includes("bindRankingNote(wrap)"));
const records = [
  [29111,1486224000,100], [35505,1493308800,100], [450006,1504368000,100],
  [500007,1516032000,100], [50000227,1491235200,22],
].map(([id,recorded_at,pulls])=>({id,recorded_at,pulls}));
const servants = Object.fromEntries([201100,701400,401200,300800,900200].map(id=>[id,{copies:5}]));
const data = ctx.rank({region:"CN",records,servants},[]);
assert.equal(data.totalSummonPulls,422);
assert.equal(data.allPools.length,5);
assert.equal(data.categories.get(14).pulls,422);
assert.equal(data.categories.get(14).count,5);
for (const k of ["topUnitsAll","snipe1","brightest","smoothestNp5","toughest"]) {
  assert.equal(data[k].length,0);
}

function independentSources() {
  // 同一名从者有两袋自动、两袋未核和三种相互矛盾的证据。
  for (const [region, solo, bag] of [["CN",5001138,5001546],["JP",50006541,50010531]]) {
    const sid=203200;
    const sources=["auto","auto","unknown","missing_period","outside","conflict","period"];
    const input={region, servants:{[sid]:{copies:9}}, records:[
      {id:solo,kind:"stone",pulls:11},
      ...sources.map((reason,i)=>({id:bag+i,kind:"lucky",pulls:11,
        bag_matches:[{reason,svt_id:sid,count:1}]})),
      {id:bag+8,kind:"lucky",pulls:11,bag_hint:sid}
    ]};
    const act=(pos=null,delta=0,compare=false)=>ctx.choices(input,pos,delta,compare);
    let m=act();
    assert.equal(m.ded,2);
    assert.equal(m.confirmed,0);
    assert.match(m.hint,/贞德|ジャンヌ/);
    m=act(null,1);
    assert.equal(m.confirmed,0);
    assert.equal(m.ded,3);
    assert.equal(act(0).ded,2);
    assert.equal(act(1).ded,1);
    assert.equal(act(0).ded,2);
    m=act(2);
    assert.equal(m.ded,3);
    assert.equal(m.confirmed,1);
    m=act(3);
    assert.equal(m.ded,4);
    assert.equal(m.confirmed,2);
    for (const i of [4,5,6]) assert.equal(act(i).ded,4);
    assert.equal(act(2,0,true).ded,0);
    assert.equal(act().ded,4);
    assert.equal(act(2).ded,3);
    assert.equal(act(3).ded,2);
    assert.equal(act(1).ded,3);
    assert.equal(act(null,-1).ded,2);
    assert.equal(act().confirmed,0);
    ctx.clearTestDecisions();
  }
}
independentSources();
