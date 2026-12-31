"use strict";
// 迦勒底召唤手记：分主题原创工作台（一发入魂 / 欧非双极对照 / 紫金五宝殿堂 / 侧栏零溢出校准 + 全部卡池分页）
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  };
  const csrf = () => document.querySelector('meta[name="fgo-csrf"]')?.content || "";
  const BASE = (document.querySelector('meta[name="fgo-base"]')?.content || "").replace(/\/+$/, "");
  const CDN_META = (document.querySelector('meta[name="fgo-career-cdn"]')?.content || "").replace(/\/+$/, "");
  const CAREER_CDN = CDN_META || `${BASE}/career`;
  const IS_CDN = Boolean(CDN_META);
  const careerFetchOpts = () => (IS_CDN ? {mode: "cors", cache: "force-cache"} : {credentials: "same-origin", cache: "force-cache"});
  const fmt = n => n == null ? "—" : Number(n).toLocaleString("zh-CN");
  const fmtAvg = n => Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, "") : "—";
  const CLASSES = {1:"剑阶",2:"弓阶",3:"枪阶",4:"骑阶",5:"术阶",6:"杀阶",7:"狂阶",8:"盾阶",9:"尺阶",10:"丑阶",11:"仇阶",23:"月阶",25:"降阶",28:"伪阶",33:"兽阶",38:"兽阶",40:"兽阶"};
  const KINDS = {stone:"圣晶石",lucky:"福袋",friend:"友情点",ticket:"兑换券",unknown:"其他"};
  const MIN_EFF_PULLS = 50, MIN_SNIPE_PULLS = 1, MAX_MORE_ITEMS = 50, PAGE_SIZE = 30;

  let serverActive = false, generation = -1, cachedGen = -1, loading = false;
  let payload = null, pickupCache = {};
  let subView = "boards", groupByServant = false, includePermanent = false, showNameOnPoster = true, selectedBoardYear = null;
  let bagDeductions = new Map();
  let filterKind = "all", filterYear = "all", filterSort = "default", filterQuery = "", bagQuery = "", recordPage = 1;
  let posterCanvas = null, posterUrl = "";
  const imgCache = new Map(), imgPending = new Map();

  const faceUrl = sid => `${BASE}/api/gachas/face/${sid}.png?generation=${generation}`;
  const bannerUrl = (_reg, gachaId) => `${BASE}/api/gachas/${gachaId}/image?generation=${generation}`;
  const QUARTZ_URL = `${CAREER_CDN}/saint-quartz.webp`;
  const tzYear = (ts, reg) => ts ? Number(new Intl.DateTimeFormat("en-US", {timeZone: reg === "JP" ? "Asia/Tokyo" : "Asia/Shanghai", year: "numeric"}).format(new Date(ts * 1000))) : null;
  const tzDate = (ts, reg) => ts ? new Intl.DateTimeFormat("zh-CN", {timeZone: reg === "JP" ? "Asia/Tokyo" : "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date(ts * 1000)).replaceAll("/", ".") : "时间未提供";

  const imgQueue = [];
  let imgActive = 0;
  const IMG_MAX_CONCURRENCY = 3;

  function pumpImgQueue() {
    while (imgActive < IMG_MAX_CONCURRENCY && imgQueue.length) {
      const job = imgQueue.shift();
      imgActive++;
      job().finally(() => { imgActive--; pumpImgQueue(); });
    }
  }

  function loadPublicUrl(cacheKey, url, priority = false) {
    if (imgCache.has(cacheKey)) return Promise.resolve(imgCache.get(cacheKey));
    if (imgPending.has(cacheKey)) return imgPending.get(cacheKey);
    const task = new Promise(resolve => {
      const run = async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const r = await fetch(url, {credentials: "same-origin", cache: "force-cache"});
            if (r.status === 429 && attempt < 2) {
              await new Promise(t => setTimeout(t, 450 * (attempt + 1)));
              continue;
            }
            if (!r.ok) { resolve(""); return; }
            const blob = await r.blob();
            if (!blob || !blob.size) { resolve(""); return; }
            const u = URL.createObjectURL(blob);
            imgCache.set(cacheKey, u);
            resolve(u);
            return;
          } catch (_) {
            if (attempt < 2) {
              await new Promise(t => setTimeout(t, 300 * (attempt + 1)));
              continue;
            }
            resolve("");
            return;
          }
        }
        resolve("");
      };
      if (priority) imgQueue.unshift(run);
      else imgQueue.push(run);
      pumpImgQueue();
    }).finally(() => imgPending.delete(cacheKey));
    imgPending.set(cacheKey, task);
    return task;
  }

  function thumbEl({sid, imageId, gachaId, region, alt, cls = ""}) {
    const fallbackPh = () => {
      const q = el("img", "draws-ava is-quartz" + (cls ? " " + cls : ""));
      q.src = QUARTZ_URL;
      q.alt = alt || "圣晶石";
      q.decoding = "async";
      return q;
    };
    if (!sid && (!imageId || !gachaId)) return fallbackPh();
    const isBanner = !sid;
    const key = isBanner ? `b:${region}:${gachaId}` : `f:${sid}`;
    const url = isBanner ? bannerUrl(region, gachaId) : faceUrl(sid);
    const img = el("img", (isBanner ? "draws-ava is-banner" : "draws-ava") + (cls ? " " + cls : ""));
    img.alt = alt || "";
    img.decoding = "async";
    const hit = imgCache.get(key);
    if (hit) img.src = hit;
    else {
      loadPublicUrl(key, url).then(u => {
        if (!img.isConnected) return;
        if (u) img.src = u;
        else img.replaceWith(fallbackPh());
      });
    }
    return img;
  }

  function npBadge(copies, prefix = "") {
    if (!Number.isFinite(copies)) return null;
    const n = Math.max(0, Math.floor(copies));
    return el("span", "draws-np " + (n === 0 ? "np-0" : n === 1 ? "np-1" : n >= 5 ? "np-5" : "np-gold"), n === 0 ? "未持有" : `${prefix}${n} 宝`);
  }

  async function loadPickups(region) {
    const k = region === "JP" ? "jp" : "cn";
    if (pickupCache[k]) return pickupCache[k];
    try {
      const r = await fetch(`${CAREER_CDN}/gacha-pickups-${k}.json?v=20261230-v3`, careerFetchOpts());
      if (r.ok) return (pickupCache[k] = await r.json());
    } catch (_) {}
    return (pickupCache[k] = {});
  }

  function buildDigest() {
    const region = payload.region === "JP" ? "JP" : "CN";
    const yearNow = payload.as_of_year || new Date().getFullYear();
    const pickups = pickupCache[region === "JP" ? "jp" : "cn"] || {};
    const svts = payload.servants || {};
    const allPools = [], stonePools = [], bySvt = new Map();
    let luckyBags = 0, luckyBagPulls = 0;

    for (const rec of (payload.records || [])) {
      const year = tzYear(rec.opened_at, region);
      const upIds = (pickups[String(rec.id)] || (Array.isArray(rec.pickup_ids) && rec.pickup_ids.length ? rec.pickup_ids : [])).filter(id => svts[String(id)]);
      const headSvtId = upIds[0] || null;
      const headSvt = headSvtId ? svts[String(headSvtId)] : null;
      const row = {
        id: rec.id, name: rec.name || `早期未收录卡池 #${rec.id}`, kind: rec.kind || "unknown",
        pulls: rec.pulls || 0, opened_at: rec.opened_at, closed_at: rec.closed_at,
        image_id: rec.image_id || null, year, upIds, headSvtId,
        svtName: headSvt?.name || "", className: CLASSES[headSvt?.class_id] || "",
        copies: headSvt?.copies ?? null,
      };
      allPools.push(row);
      if (row.kind === "lucky" && row.pulls > 0 && row.id >= 100) { luckyBags++; luckyBagPulls += row.pulls; }
      if ((row.kind !== "stone" && row.kind !== "unknown") || row.pulls <= 0 || row.id < 100) continue;
      stonePools.push(row);
      if (upIds.length === 1) {
        const sid = upIds[0], meta = svts[String(sid)];
        let b = bySvt.get(sid);
        if (!b) {
          const isLimited = Boolean(meta.limited), isStory = Boolean(meta.story);
          b = {
            svtId: sid, name: meta.name || `#${sid}`, className: CLASSES[meta.class_id] || "",
            limited: isLimited, story: isStory, nonPermanent: isLimited || isStory,
            poolTag: isLimited ? "" : (isStory ? "剧情" : "常驻"),
            rawCopies: meta.copies, totalPulls: 0, yearPulls: 0, pools: [], yearPools: [],
          };
          bySvt.set(sid, b);
        }
        b.totalPulls += row.pulls; b.pools.push(row);
      }
    }

    const minYear = region === "JP" ? 2015 : 2016;
    const stoneYears = [...new Set(stonePools.map(r => r.year).filter(y => y && y >= minYear && y <= yearNow))].sort((a, b) => b - a);
    const activeYear = (selectedBoardYear != null && stoneYears.includes(selectedBoardYear))
      ? selectedBoardYear
      : (stoneYears.includes(yearNow) ? yearNow : (stoneYears[0] || yearNow));

    const topPoolsAll = [...stonePools].sort((a, b) => b.pulls - a.pulls || a.id - b.id);
    const topPoolsYear = topPoolsAll.filter(r => r.year === activeYear);
    const units = [...bySvt.values()];
    units.forEach(u => {
      u.pools.sort((a, b) => b.pulls - a.pulls);
      u.yearPools = u.pools.filter(p => p.year === activeYear);
      u.yearPulls = u.yearPools.reduce((s, p) => s + p.pulls, 0);
    });
    const topUnitsAll = units.filter(u => u.totalPulls > 0).sort((a, b) => b.totalPulls - a.totalPulls || a.svtId - b.svtId);
    const topUnitsYear = units.filter(u => u.yearPulls > 0).sort((a, b) => b.yearPulls - a.yearPulls || a.svtId - b.svtId);

    // 单 UP 五星默认统计「期间限定 + 剧情限定」，开启「含常驻五星」后纳入全部单 UP 五星，统一先扣除校准宝具
    const permanentCount = units.filter(u => !u.nonPermanent && u.totalPulls >= MIN_SNIPE_PULLS && u.rawCopies != null && u.rawCopies > 0).length;
    const eligibleAll = units.filter(u => (includePermanent || u.nonPermanent) && u.totalPulls >= MIN_SNIPE_PULLS && u.rawCopies != null).map(u => {
      const ded = Math.max(0, Math.min(u.rawCopies, bagDeductions.get(u.svtId) || 0));
      const eff = Math.max(0, u.rawCopies - ded);
      return {...u, deducted: ded, effCopies: eff, avg: eff > 0 ? u.totalPulls / eff : Infinity};
    });
    const eff50 = eligibleAll.filter(u => u.totalPulls >= MIN_EFF_PULLS);

    const snipe1 = eligibleAll.filter(u => u.effCopies === 1).sort((a, b) => a.totalPulls - b.totalPulls || a.pools.length - b.pools.length || a.svtId - b.svtId);
    const brightest = eff50.filter(u => u.effCopies >= 2).sort((a, b) => a.avg - b.avg || b.totalPulls - a.totalPulls);
    const toughest = eff50.filter(u => u.effCopies >= 1).sort((a, b) => b.avg - a.avg || b.totalPulls - a.totalPulls);
    const smoothestNp5 = eff50.filter(u => u.effCopies >= 5).sort((a, b) => a.avg - b.avg || b.totalPulls - a.totalPulls);
    const missed = units.filter(u => u.rawCopies === 0 && u.totalPulls > 0).sort((a, b) => b.totalPulls - a.totalPulls || a.svtId - b.svtId);

    const bagList = eligibleAll.filter(u => u.rawCopies > 0).sort((a, b) => b.totalPulls - a.totalPulls);
    const years = [...new Set(allPools.map(r => r.year).filter(Boolean))].sort((a, b) => b - a);
    const summonPools = allPools.filter(r => r.pulls > 0 && r.id >= 100 && r.kind !== "friend");
    const totalSummonPulls = summonPools.reduce((s, r) => s + r.pulls, 0);
    return {
      region, yearNow, activeYear, stoneYears, allPools, stonePools, luckyBags, luckyBagPulls, years,
      totalStonePulls: stonePools.reduce((s, r) => s + r.pulls, 0),
      totalSummonPools: summonPools.length,
      totalSummonPulls,
      topPoolsAll, topPoolsYear, topUnitsAll, topUnitsYear,
      snipe1, brightest, toughest, smoothestNp5, missed, bagList, permanentCount,
    };
  }

  function makeExpandBox(details) {
    const exp = el("div", "draws-expand");
    for (const [k, v] of (details || [])) {
      const line = el("div", "draws-sub-line");
      line.append(el("span", "", k), el("strong", "", v));
      exp.append(line);
    }
    return exp;
  }

  function makeRankRow(rank, o) {
    const det = el("details", "draws-item");
    const sum = el("summary");
    const rk = el("span", "draws-rank" + (rank === 1 ? " r1" : rank === 2 ? " r2" : ""));
    rk.append(el("span", "", String(rank).padStart(2, "0")));
    const info = el("div", "draws-info");
    info.append(el("h5", "", o.title), el("p", "", o.sub));
    const met = el("div", "draws-metric");
    const numEl = el("span", "draws-num", o.value);
    numEl.append(el("small", "", o.unit));
    met.append(numEl);
    const b = npBadge(o.copies);
    if (b) met.append(b);
    sum.append(rk, thumbEl({sid: o.sid, imageId: o.imageId, gachaId: o.gachaId, region: o.region, alt: o.title}), info, met, el("span", "draws-caret", "▾"));
    det.append(sum, makeExpandBox(o.details));
    return det;
  }

  // ---- 「查看更多」完整榜单浮层（支持最多查看前 50 名，每次打开强制归零滚动条） ----
  function openFullBoardModal({title, subtitle, themeCls, items, unitLabel = "位"}) {
    let modal = $("draws-more-modal");
    if (!modal) {
      modal = el("div", "draws-poster-modal");
      modal.id = "draws-more-modal";
      modal.innerHTML = `<div class="draws-more-box"><div class="draws-more-head" id="draws-more-head"><div><h4 id="draws-more-title"></h4><p id="draws-more-sub"></p></div><button type="button" class="draws-more-close" id="draws-more-close">关闭 ×</button></div><div class="draws-more-list" id="draws-more-list"></div></div>`;
      document.body.append(modal);
      const closeModal = () => {
        const l = $("draws-more-list");
        if (l) l.scrollTop = 0;
        modal.hidden = true;
      };
      $("draws-more-close").addEventListener("click", closeModal);
      modal.addEventListener("click", e => { if (e.target === modal) closeModal(); });
    }
    const shown = items.slice(0, MAX_MORE_ITEMS);
    $("draws-more-head").className = "draws-more-head " + (themeCls || "");
    $("draws-more-title").textContent = `${title}（前 ${shown.length} / 共 ${items.length} ${unitLabel}）`;
    $("draws-more-sub").textContent = subtitle || "点击任意一行可展开详细卡池记录。";
    const list = $("draws-more-list");
    list.replaceChildren(...shown.map((it, idx) => makeRankRow(idx + 1, it)));
    modal.hidden = false;
    list.scrollTop = 0;
    modal.scrollTop = 0;
    requestAnimationFrame(() => { list.scrollTop = 0; });
  }

  function makeCardFooter(footText, moreCfg) {
    const ft = el("div", "draws-card-foot");
    if (footText) ft.append(el("span", "draws-foot-txt", footText));
    if (moreCfg && moreCfg.items.length > 3) {
      const cap = Math.min(moreCfg.items.length, MAX_MORE_ITEMS);
      const unitLabel = moreCfg.unitLabel || "位";
      const btn = el("button", "draws-more-btn", `查看更多（共 ${moreCfg.items.length} ${unitLabel} · 展前 ${cap}） ↗`);
      btn.type = "button";
      btn.addEventListener("click", () => openFullBoardModal(moreCfg));
      ft.append(btn);
    }
    return ft;
  }

  // 主题 0：青蓝鎏金领跑台（生涯投入最多 / 年度最上头，支持年份切换与查看更多）
  function makePodiumSection({title, chip, yearPicker, allItems, footText, unitLabel = "池"}) {
    const card = el("section", "draws-card theme-podium");
    const head = el("div", "draws-card-head");
    head.append(el("h4", "", title));
    if (yearPicker && yearPicker.years.length) {
      const sel = el("select", "podium-year-select");
      sel.setAttribute("aria-label", "选择统计年份");
      for (const yr of yearPicker.years) {
        const opt = el("option", "", `${yr} 年开池`);
        opt.value = String(yr);
        sel.append(opt);
      }
      sel.value = String(yearPicker.activeYear);
      sel.addEventListener("change", () => {
        selectedBoardYear = Number(sel.value);
        renderDraws();
      });
      head.append(sel);
    } else if (chip) {
      head.append(el("span", "", chip));
    }
    card.append(head);
    const items = allItems.slice(0, 3);
    if (!items.length) {
      card.append(el("div", "draws-empty", "暂无符合条件的记录"));
      return card;
    }
    const body = el("div", "podium-body");
    const lead = items[0];
    const leadDet = el("details", "podium-lead");
    const leadSum = el("summary");
    const leadTop = el("div", "podium-lead-main");
    leadTop.append(
      el("span", "podium-crown", "NO.1"),
      thumbEl({sid: lead.sid, imageId: lead.imageId, gachaId: lead.gachaId, region: lead.region, alt: lead.title, cls: "ava-lg"})
    );
    const leadInfo = el("div", "draws-info");
    leadInfo.append(el("h5", "", lead.title), el("p", "", lead.sub));
    const leadMet = el("div", "draws-metric");
    const lNum = el("span", "draws-num big", lead.value);
    lNum.append(el("small", "", lead.unit));
    leadMet.append(lNum);
    const lb = npBadge(lead.copies);
    if (lb) leadMet.append(lb);
    leadTop.append(leadInfo, leadMet);
    leadSum.append(leadTop);
    leadDet.append(leadSum, makeExpandBox(lead.details));
    body.append(leadDet);

    if (items.length > 1) {
      const subGrid = el("div", "podium-sub-grid");
      items.slice(1, 3).forEach((it, i) => {
        const d = el("details", "podium-sub");
        const s = el("summary");
        const row = el("div", "podium-sub-head");
        row.append(el("span", "draws-rank r2", String(i + 2).padStart(2, "0")), thumbEl({sid: it.sid, imageId: it.imageId, gachaId: it.gachaId, region: it.region, alt: it.title}));
        const inf = el("div", "draws-info");
        inf.append(el("h5", "", it.title), el("p", "", it.sub));
        row.append(inf);
        const foot = el("div", "podium-sub-foot");
        const nEl = el("span", "draws-num", it.value);
        nEl.append(el("small", "", it.unit));
        foot.append(nEl);
        const b = npBadge(it.copies);
        if (b) foot.append(b);
        s.append(row, foot);
        d.append(s, makeExpandBox(it.details));
        subGrid.append(d);
      });
      body.append(subGrid);
    }
    card.append(body, makeCardFooter(footText, {title, subtitle: footText, themeCls: "theme-podium", items: allItems, unitLabel}));
    return card;
  }

  // 横向三联特色榜（用于 主题1「青碧疾风 · 一发入魂」和 主题4「紫金皇冠 · 满宝殿堂」）
  function makeTrioBand({title, chip, allItems, footText, themeCls, badgePrefix = "", tagMark = "", emptyText = "暂无符合条件的记录"}) {
    const card = el("section", "draws-card trio-band " + themeCls);
    const head = el("div", "draws-card-head");
    head.append(el("h4", "", title), el("span", "", chip));
    card.append(head);
    const top3 = allItems.slice(0, 3);
    if (!top3.length) {
      card.append(el("div", "draws-empty", emptyText));
    } else {
      const grid = el("div", "trio-grid");
      top3.forEach((it, idx) => {
        const det = el("details", "trio-tile");
        const sum = el("summary");
        const top = el("div", "trio-top");
        top.append(el("span", "draws-rank" + (idx === 0 ? " r1" : idx === 1 ? " r2" : ""), tagMark ? `${tagMark}${idx + 1}` : String(idx + 1).padStart(2, "0")));
        const b = npBadge(it.copies, badgePrefix);
        if (b) top.append(b);
        const mid = el("div", "trio-mid");
        mid.append(thumbEl({sid: it.sid, region: it.region, alt: it.title, cls: "ava-md"}));
        const tx = el("div", "draws-info");
        tx.append(el("h5", "", it.title), el("p", "", it.sub));
        mid.append(tx);
        const val = el("div", "trio-val");
        const numEl = el("span", "draws-num big", it.value);
        numEl.append(el("small", "", it.unit));
        val.append(numEl, el("span", "draws-caret", "卡池 ▾"));
        sum.append(top, mid, val);
        det.append(sum, makeExpandBox(it.details));
        grid.append(det);
      });
      card.append(grid);
    }
    card.append(makeCardFooter(footText, {title, subtitle: footText, themeCls, items: allItems}));
    return card;
  }

  function makeBoard({title, chip, allItems, footText, themeCls, emptyText = "暂无符合条件的记录"}) {
    const card = el("section", "draws-card " + themeCls);
    const head = el("div", "draws-card-head");
    head.append(el("h4", "", title), el("span", "", chip));
    const list = el("div", "draws-card-list");
    const top3 = allItems.slice(0, 3);
    if (top3.length) list.append(...top3.map((it, i) => makeRankRow(i + 1, it)));
    else list.append(el("div", "draws-empty", emptyText));
    card.append(head, list, makeCardFooter(footText, {title, subtitle: footText, themeCls, items: allItems}));
    return card;
  }

  function renderBoards(wrap, m) {
    wrap.append(el("p", "draws-rule-note", groupByServant
      ? "当前按同一五星从者合并历次单独 UP 池抽数；点击任意榜单底部的「查看更多」可查看前 50 名完整榜单。"
      : "「一发入魂」及欧非三榜均不含福袋（可在右侧校准器随时扣除福袋宝具，左侧四榜实时重算；点击各榜底部可查看更多）。"));

    const toPoolItems = list => list.map(r => ({
      sid: r.headSvtId, imageId: r.image_id, gachaId: r.id, region: m.region,
      title: r.name, sub: [r.className, r.svtName, tzDate(r.opened_at, m.region)].filter(Boolean).join(" · "),
      value: fmt(r.pulls), unit: "抽", copies: r.copies,
      details: [
        ["卡池编号", `#${r.id}`],
        ["开放时间", `${tzDate(r.opened_at, m.region)} — ${tzDate(r.closed_at, m.region)}`],
        ...(r.upIds.length ? [["当期五星", r.upIds.map(id => payload.servants?.[String(id)]?.name || `#${id}`).join(" / ")]] : []),
      ],
    }));
    const toUnitItems = (list, yearly) => list.map(u => {
      const ps = yearly ? u.yearPools : u.pools;
      return {
        sid: u.svtId, region: m.region, title: u.name,
        sub: `${u.className} · 共出战 ${ps.length} 池`,
        value: fmt(yearly ? u.yearPulls : u.totalPulls), unit: "抽", copies: u.rawCopies,
        details: ps.map(p => [`${p.name}（${tzDate(p.opened_at, m.region)}）`, `${fmt(p.pulls)} 抽`]),
      };
    });

    // 区 1：青蓝鎏金领跑台（生涯投入最多 | 指定年份最上头）
    const podiumUnit = groupByServant ? "位" : "池";
    const podiumRow = el("div", "draws-grid-2");
    podiumRow.append(
      makePodiumSection({
        title: "生涯投入最多",
        chip: "全部年份",
        allItems: groupByServant ? toUnitItems(m.topUnitsAll, false) : toPoolItems(m.topPoolsAll),
        footText: groupByServant ? "按单 UP 五星从者汇总全时期圣晶石投入。" : "按单个圣晶石卡池统计全时期最高投入。",
        unitLabel: podiumUnit,
      }),
      makePodiumSection({
        title: `${m.activeYear} 年最上头`,
        yearPicker: {years: m.stoneYears, activeYear: m.activeYear},
        allItems: groupByServant ? toUnitItems(m.topUnitsYear, true) : toPoolItems(m.topPoolsYear),
        footText: `右上角可切换任意开池年份查看当年最上头排行。`,
        unitLabel: podiumUnit,
      })
    );
    wrap.append(podiumRow);

    // 区 2：分主题非对称双栏工作台
    const bench = el("div", "draws-workbench");
    const mainCol = el("div", "draws-wb-main");
    const sideCol = el("div", "draws-wb-side");

    const scopeLabel = includePermanent ? "单 UP 全部五星（含常驻）" : "单 UP 限定／剧情限定";
    const toEffItem = (u, isSnipe = false) => ({
      sid: u.svtId, region: m.region, title: u.name,
      sub: `${u.className}${u.poolTag ? ` · ${u.poolTag}` : ""} · ${u.pools.length} 池共 ${fmt(u.totalPulls)} 抽${u.deducted ? ` · 已扣 ${u.deducted} 宝` : ""}`,
      value: isSnipe ? fmt(u.totalPulls) : fmtAvg(u.avg),
      unit: isSnipe ? "抽" : "抽/宝",
      copies: u.effCopies,
      details: u.pools.map(p => [`${p.name}（${tzDate(p.opened_at, m.region)}）`, `${fmt(p.pulls)} 抽`]),
    });

    // ① 青碧疾风：一发入魂 · 低抽直出（支持查看更多）
    mainCol.append(makeTrioBand({
      title: "⚡ 一发入魂 · 低抽直出",
      chip: "1 宝 · 不含福袋",
      allItems: m.snipe1.map(u => toEffItem(u, true)),
      footText: `${scopeLabel}校准后为 1 宝，按投入抽数由低到高。`,
      themeCls: "theme-snipe",
      tagMark: "⚡",
    }));

    // ② 暖金圣光「欧气高光」 ⚔️ ③ 深绯警报「苦战沉船录」（强反差双极对照，均支持查看更多）
    const versus = el("div", "draws-versus");
    versus.append(
      makeBoard({
        title: "☀ 欧气高光",
        chip: "≥2 宝 · 均抽最低",
        allItems: m.brightest.map(u => toEffItem(u)),
        footText: `${scopeLabel}满 50 抽且 ≥ 2 宝（不含校准扣除）。`,
        themeCls: "theme-lucky",
      }),
      makeBoard({
        title: "▲ 苦战沉船录",
        chip: "≥1 宝 · 均抽最高",
        allItems: m.toughest.map(u => toEffItem(u)),
        footText: `${scopeLabel}满 50 抽且 ≥ 1 宝（不含校准扣除）。`,
        themeCls: "theme-unlucky",
      })
    );
    mainCol.append(versus);

    // ④ 皇室紫金：满宝最顺手 · 五宝殿堂（放最后一位，支持查看更多）
    mainCol.append(makeTrioBand({
      title: "♛ 满宝最顺手 · 五宝殿堂",
      chip: "五宝及以上",
      allItems: m.smoothestNp5.map(u => toEffItem(u)),
      footText: `${scopeLabel}满五宝及以上最省圣晶石（不含校准扣除）。`,
      themeCls: "theme-np5",
      badgePrefix: "♛ ",
    }));

    // 右侧边栏上：雾蓝手札 · 擦肩而过（支持查看更多）
    const missedItems = m.missed.map(u => ({
      sid: u.svtId, region: m.region, title: u.name,
      sub: `${u.className} · ${u.pools.length} 个单 UP 池 · 未持有`,
      value: fmt(u.totalPulls), unit: "抽", copies: 0,
      details: u.pools.map(p => [`${p.name}（${tzDate(p.opened_at, m.region)}）`, `${fmt(p.pulls)} 抽`]),
    }));
    sideCol.append(makeBoard({
      title: "◇ 擦肩而过 · 还没接回迦",
      chip: "0 宝 · 按抽数排",
      allItems: missedItems,
      footText: "单 UP 圣晶石池投过石头但目前仍 0 宝。",
      themeCls: "theme-missed",
      emptyText: "你投过单 UP 圣晶石池的五星全接回迦啦！",
    }));

    // 右侧边栏下：零横向溢出精密工具卡 · 福袋／自选／歪出校准
    const totalDed = [...bagDeductions.values()].reduce((a, b) => a + b, 0);
    const bagCard = el("section", "draws-card theme-tool");
    const bagHead = el("div", "draws-card-head");
    bagHead.append(el("h4", "", "⚙ 宝具校准（福袋／自选／歪出）"), el("span", "", totalDed ? `已扣 ${totalDed} 宝` : "未扣除"));
    const bagInner = el("div", "draws-bag-inner");
    bagInner.append(el("p", "draws-rule-note", "扣除福袋、自选或歪出的宝具后，左侧全部四个榜单实时重算："));
    const bagTools = el("div", "draws-bag-tools"), bagListEl = el("div", "bag-side-list");
    const bagSearch = el("input"); bagSearch.type = "search"; bagSearch.placeholder = "搜索从者名称…"; bagSearch.value = bagQuery;
    const bagClear = el("button", "button light bag-reset-btn", "归零"); bagClear.type = "button";
    bagClear.addEventListener("click", () => { bagDeductions.clear(); renderDraws(); });
    bagTools.append(bagSearch, bagClear);
    const paintBag = () => {
      bagListEl.replaceChildren();
      const q = bagQuery.trim().toLowerCase();
      for (const u of m.bagList.filter(u => !q || u.name.toLowerCase().includes(q))) {
        const c = el("div", "draws-bag-card"), meta = el("div", "draws-bag-meta"), st = el("div", "draws-stepper");
        meta.append(el("b", "", u.name), el("small", "", `${u.rawCopies} 宝 · ${fmt(u.totalPulls)} 抽${u.poolTag ? ` · ${u.poolTag}` : ""}`));
        const cur = bagDeductions.get(u.svtId) || 0;
        const stepBtn = (txt, delta) => {
          const b = el("button", "", txt); b.type = "button";
          b.addEventListener("click", () => {
            const nxt = Math.max(0, Math.min(u.rawCopies, (bagDeductions.get(u.svtId) || 0) + delta));
            if (nxt) bagDeductions.set(u.svtId, nxt); else bagDeductions.delete(u.svtId);
            renderDraws();
          });
          return b;
        };
        st.append(stepBtn("−", -1), el("span", "", String(cur)), stepBtn("+", 1));
        c.append(thumbEl({sid: u.svtId, region: m.region, alt: u.name, cls: "ava-sm"}), meta, st);
        bagListEl.append(c);
      }
    };
    bagSearch.addEventListener("input", () => { bagQuery = bagSearch.value; paintBag(); });
    paintBag();
    bagInner.append(bagTools, bagListEl);
    bagCard.append(bagHead, bagInner);
    sideCol.append(bagCard);

    bench.append(mainCol, sideCol);
    wrap.append(bench);
  }

  function renderRecords(wrap, m) {
    const bar = el("div", "pool-filter-bar");
    const qInp = el("input"); qInp.type = "search"; qInp.placeholder = "搜索卡池名称、UP 从者或编号…"; qInp.value = filterQuery;
    const mkSel = (opts, val) => {
      const s = el("select");
      for (const [k, v] of opts) { const o = el("option", "", v); o.value = k; s.append(o); }
      s.value = val; return s;
    };
    const kSel = mkSel([["all", "全部类型"], ...Object.entries(KINDS)], filterKind);
    const ySel = mkSel([["all", "全部年份"], ...m.years.map(yr => [String(yr), `${yr} 年开池`])], filterYear);
    const sSel = mkSel([["default", "默认顺序"], ["pulls", "抽数从多到少"], ["recent", "开放时间从新到旧"]], filterSort);
    const sumEl = el("span", "pool-filter-summary");
    bar.append(qInp, kSel, ySel, sSel, sumEl);

    const listEl = el("div", "pool-list"), pagerEl = el("div", "pool-pagination");
    const paint = () => {
      listEl.replaceChildren(); pagerEl.replaceChildren();
      const q = filterQuery.trim().toLowerCase();
      let rows = m.allPools.filter(r =>
        (filterKind === "all" || r.kind === filterKind) &&
        (filterYear === "all" || String(r.year) === filterYear) &&
        (!q || r.name.toLowerCase().includes(q) || r.svtName.toLowerCase().includes(q) || String(r.id).includes(q))
      );
      if (filterSort === "pulls") rows = [...rows].sort((a, b) => b.pulls - a.pulls || a.id - b.id);
      else if (filterSort === "recent") rows = [...rows].sort((a, b) => (b.opened_at || 0) - (a.opened_at || 0) || b.id - a.id);

      const total = rows.length, pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      recordPage = Math.max(1, Math.min(pages, recordPage));
      sumEl.textContent = `共 ${fmt(total)} 个卡池 · 合计 ${fmt(rows.reduce((s, r) => s + r.pulls, 0))} 抽`;
      if (!total) { listEl.append(el("div", "draws-empty", "没有找到符合条件的卡池记录。")); pagerEl.hidden = true; return; }

      const start = (recordPage - 1) * PAGE_SIZE;
      rows.slice(start, start + PAGE_SIZE).forEach((r, idx) => {
        const det = el("details", "pool-row"), sum = el("summary"), info = el("div", "draws-info"), h5 = el("h5");
        h5.append(el("span", "pool-type-tag t-" + r.kind, KINDS[r.kind] || "其他"), document.createTextNode(r.name));
        info.append(h5, el("p", "", [r.className, r.svtName, `编号 #${r.id}`, tzDate(r.opened_at, m.region)].filter(Boolean).join(" · ")));
        const right = el("div", "draws-metric"), numEl = el("span", "draws-num", fmt(r.pulls));
        numEl.append(el("small", "", "抽")); right.append(numEl);
        sum.append(
          el("span", "pool-idx", String(start + idx + 1)),
          thumbEl({sid: r.headSvtId, imageId: r.image_id, gachaId: r.id, region: m.region, alt: r.svtName || r.name}),
          info, right, el("span", "draws-caret", "▾")
        );

        const exp = el("div", "pool-expand");
        exp.append(el("div", "", `开放期间：${tzDate(r.opened_at, m.region)} — ${tzDate(r.closed_at, m.region)}`
          + (r.upIds.length ? ` · 当期五星：${r.upIds.map(id => payload.servants?.[String(id)]?.name || `#${id}`).join(" / ")}` : "")));
        if (r.image_id) {
          const note = el("p", "pool-banner-note", "展开后自动加载高清卡池原图。");
          const btn = el("button", "button light", "加载卡池图片"); btn.type = "button";
          exp.append(note, btn);
          let loaded = false;
          const loadFull = () => {
            if (loaded) return; loaded = true; btn.disabled = true; note.textContent = "正在加载卡池图片…";
            loadPublicUrl(`b:${m.region}:${r.id}`, bannerUrl(m.region, r.id), true).then(u => {
              if (!exp.isConnected) return;
              if (!u) { loaded = false; note.textContent = "卡池原图暂不可用，不影响查看抽数。"; btn.textContent = "重试加载图片"; btn.disabled = false; return; }
              const img = el("img", "pool-banner-img"); img.alt = r.name; img.src = u;
              exp.prepend(img); note.textContent = "部分早期复刻卡池可能共用封面，请以名称、编号和抽数为准。"; btn.hidden = true;
            });
          };
          btn.addEventListener("click", () => { loaded = false; loadFull(); });
          det.addEventListener("toggle", () => { if (det.open) loadFull(); });
        }
        det.append(sum, exp);
        listEl.append(det);
      });

      pagerEl.hidden = pages <= 1;
      if (pages > 1) {
        const go = p => { recordPage = Math.max(1, Math.min(pages, p)); paint(); bar.scrollIntoView?.({behavior: "smooth", block: "nearest"}); };
        const mkB = (txt, p, dis) => { const b = el("button", "button light pool-page-btn", txt); b.type = "button"; b.disabled = dis; b.addEventListener("click", () => go(p)); return b; };
        pagerEl.append(
          mkB("首页", 1, recordPage <= 1), mkB("上一页", recordPage - 1, recordPage <= 1),
          el("span", "pool-page-info", `第 ${recordPage} / ${pages} 页（本页第 ${start + 1}–${Math.min(start + PAGE_SIZE, total)} 条，共 ${fmt(total)} 条）`),
          mkB("下一页", recordPage + 1, recordPage >= pages), mkB("末页", pages, recordPage >= pages)
        );
      }
    };
    qInp.addEventListener("input", () => { filterQuery = qInp.value; recordPage = 1; paint(); });
    kSel.addEventListener("change", () => { filterKind = kSel.value; recordPage = 1; paint(); });
    ySel.addEventListener("change", () => { filterYear = ySel.value; recordPage = 1; paint(); });
    sSel.addEventListener("change", () => { filterSort = sSel.value; recordPage = 1; paint(); });
    paint();
    wrap.append(bar, listEl, pagerEl);
  }

  function renderDraws() {
    const host = $("draws-browser");
    if (!host || !payload) return;
    if (!payload.available) { host.replaceChildren(el("div", "draws-empty", "这份数据里未包含卡池记录表（userGacha），其余统计不受影响。")); return; }
    const m = buildDigest();
    const wrap = el("div", "draws-wrap");

    const kpi = el("div", "draws-kpi-strip");
    const kpiItems = [
      ["圣晶石召唤总计", `${fmt(m.totalSummonPulls)} 抽`, "accent", m.luckyBags ? `含 ${fmt(m.luckyBags)} 次福袋（${fmt(m.luckyBagPulls)} 抽）` : ""],
      ["参与圣晶石池", `${fmt(m.totalSummonPools)} 个`, "", m.luckyBags ? `常规 ${fmt(m.stonePools.length)} + 福袋 ${fmt(m.luckyBags)}` : ""],
      ["福袋历程", `${fmt(m.luckyBags)} 个`, "gold", m.luckyBagPulls ? `合计 ${fmt(m.luckyBagPulls)} 抽` : ""],
      ["全部卡池记录", `${fmt(m.allPools.length)} 条`, "", "含友情点与全部历史池"],
    ];
    for (const [k, v, cls, sub] of kpiItems) {
      const box = el("div", "draws-kpi");
      box.append(el("span", "", k), el("strong", cls, v));
      if (sub) box.append(el("small", "", sub));
      kpi.append(box);
    }
    wrap.append(kpi);

    const subnav = el("div", "draws-subnav"), leftTools = el("div", "draws-subnav-left"), viewSeg = el("div", "draws-seg");
    for (const [id, label] of [["boards", "✦ 召唤高光与欧非榜"], ["records", `☰ 全部卡池记录（${fmt(m.allPools.length)}）`]]) {
      const b = el("button", "", label); b.type = "button"; b.setAttribute("aria-pressed", String(subView === id));
      b.addEventListener("click", () => { if (subView !== id) { subView = id; recordPage = 1; renderDraws(); } });
      viewSeg.append(b);
    }
    leftTools.append(viewSeg);
    if (subView === "boards") {
      const modeSeg = el("div", "draws-seg");
      for (const [label, grouped] of [["按单池看", false], ["按从者汇总", true]]) {
        const b = el("button", "", label); b.type = "button"; b.setAttribute("aria-pressed", String(groupByServant === grouped));
        b.addEventListener("click", () => { groupByServant = grouped; renderDraws(); });
        modeSeg.append(b);
      }
      leftTools.append(modeSeg);

      const scopeSeg = el("div", "draws-seg");
      const permHint = m.permanentCount ? ` (+${m.permanentCount})` : "";
      for (const [label, incPerm] of [["限定／剧情限定", false], [`含常驻五星${permHint}`, true]]) {
        const b = el("button", "", label); b.type = "button"; b.setAttribute("aria-pressed", String(includePermanent === incPerm));
        b.addEventListener("click", () => { if (includePermanent !== incPerm) { includePermanent = incPerm; renderDraws(); } });
        scopeSeg.append(b);
      }
      leftTools.append(scopeSeg);
    }
    subnav.append(leftTools);

    if (subView === "boards") {
      const topShare = el("div", "draws-top-share"), lb = el("label"), ck = el("input");
      ck.type = "checkbox"; ck.checked = showNameOnPoster;
      ck.addEventListener("change", () => { showNameOnPoster = ck.checked; });
      lb.append(ck, document.createTextNode("带昵称"));
      const genBtn = el("button", "button primary draws-top-gen-btn", "生成召唤手记排行图 ✦"); genBtn.type = "button";
      genBtn.addEventListener("click", () => openDrawsPoster(m));
      topShare.append(lb, genBtn);
      subnav.append(topShare);
    }
    wrap.append(subnav);

    if (subView === "boards") renderBoards(wrap, m);
    else renderRecords(wrap, m);
    host.replaceChildren(wrap);
  }

  async function openDrawsPoster(m) {
    let modal = $("draws-poster-modal");
    if (!modal) {
      modal = el("div", "draws-poster-modal"); modal.id = "draws-poster-modal";
      modal.innerHTML = `<div class="draws-poster-box"><div class="draws-poster-top"><h4>迦勒底召唤手记 · 抽卡排行图</h4><button type="button" class="inline-mini-btn" id="draws-poster-close">关闭</button></div><div class="draws-poster-scroll" id="draws-poster-scroll"></div><div class="draws-poster-foot"><button type="button" class="button primary" id="draws-poster-save">保存 PNG 原图 ↧</button></div></div>`;
      document.body.append(modal);
      $("draws-poster-close").addEventListener("click", () => { modal.hidden = true; });
      modal.addEventListener("click", e => { if (e.target === modal) modal.hidden = true; });
      $("draws-poster-save").addEventListener("click", async () => {
        if (!posterCanvas) return;
        const fname = `fgo-${m.region === "JP" ? "jp" : "cn"}-draws-ranking.png`;
        if (typeof window.fgoDesktopSavePoster === "function") {
          try {
            await window.fgoDesktopSavePoster(posterCanvas.toDataURL("image/png"), fname);
          } catch (_) {}
          return;
        }
        posterCanvas.toBlob(blob => {
          if (!blob) return;
          if (posterUrl) URL.revokeObjectURL(posterUrl);
          posterUrl = URL.createObjectURL(blob);
          const a = el("a"); a.href = posterUrl; a.download = `${m.region === "JP" ? "日服" : "国服"}-迦勒底召唤手记排行.png`;
          document.body.append(a); a.click(); a.remove();
        }, "image/png");
      });
    }
    modal.hidden = false;
    const scroll = $("draws-poster-scroll");
    scroll.scrollTop = 0;
    scroll.innerHTML = "<p>正在浏览器本地绘制高清排行图…</p>";

    const sections = [
      {title: groupByServant ? "生涯投入最多（按从者汇总）" : "生涯投入最多（按单池）", items: (groupByServant ? m.topUnitsAll : m.topPoolsAll).slice(0, 3).map(x => ({sid: groupByServant ? x.svtId : x.headSvtId, name: x.name, sub: groupByServant ? `${x.className} · ${x.pools.length} 池` : [x.className, x.svtName].filter(Boolean).join(" · "), val: fmt(groupByServant ? x.totalPulls : x.pulls) + " 抽", copies: groupByServant ? x.rawCopies : x.copies}))},
      {title: `${m.activeYear} 年最上头`, items: (groupByServant ? m.topUnitsYear : m.topPoolsYear).slice(0, 3).map(x => ({sid: groupByServant ? x.svtId : x.headSvtId, name: x.name, sub: groupByServant ? `${x.className} · ${x.yearPools.length} 池` : [x.className, x.svtName].filter(Boolean).join(" · "), val: fmt(groupByServant ? x.yearPulls : x.pulls) + " 抽", copies: groupByServant ? x.rawCopies : x.copies}))},
      {title: "一发入魂 · 低抽直出（1 宝 · 不含福袋）", items: m.snipe1.slice(0, 3).map(x => ({sid: x.svtId, name: x.name, sub: `${x.className} · ${x.pools.length} 池直出`, val: fmt(x.totalPulls) + " 抽", copies: 1}))},
      {title: "欧气高光（≥2 宝 · 均抽最低）", items: m.brightest.slice(0, 3).map(x => ({sid: x.svtId, name: x.name, sub: `${x.className} · 共 ${fmt(x.totalPulls)} 抽`, val: fmtAvg(x.avg) + " 抽/宝", copies: x.effCopies}))},
      {title: "苦战沉船录（≥1 宝 · 均抽最高）", items: m.toughest.slice(0, 3).map(x => ({sid: x.svtId, name: x.name, sub: `${x.className} · 共 ${fmt(x.totalPulls)} 抽`, val: fmtAvg(x.avg) + " 抽/宝", copies: x.effCopies}))},
      {title: "满宝最顺手 · 五宝殿堂（五宝及以上）", items: m.smoothestNp5.slice(0, 3).map(x => ({sid: x.svtId, name: x.name, sub: `${x.className} · 共 ${fmt(x.totalPulls)} 抽`, val: fmtAvg(x.avg) + " 抽/宝", copies: x.effCopies}))},
      {title: "擦肩而过 · 还没接回迦", items: m.missed.slice(0, 3).map(x => ({sid: x.svtId, name: x.name, sub: `${x.className} · 图鉴未持有`, val: fmt(x.totalPulls) + " 抽", copies: 0}))},
    ].filter(s => s.items.length);

    const imgs = new Map();
    let quartzImg = null;
    await Promise.all([
      ...([...new Set(sections.flatMap(s => s.items.map(i => i.sid)).filter(Boolean))].map(async sid => {
        try {
          const r = await fetch(faceUrl(sid), {credentials: "same-origin", cache: "force-cache"});
          if (r.ok) imgs.set(sid, await createImageBitmap(await r.blob()));
        } catch (_) {}
      })),
      (async () => {
        try {
          const r = await fetch(QUARTZ_URL, careerFetchOpts());
          if (r.ok) quartzImg = await createImageBitmap(await r.blob());
        } catch (_) {}
      })(),
    ]);

    const pal = {bg:"#e8f4f9",card:"#ffffff",border:"#c5dfec",ink:"#1f4a63",muted:"#628397",accent:"#2c77a0",gold:"#b57b16",headBg:"#25668c",numBg:"#e4f2f8"};
    const W = 900, H = sections.reduce((h, s) => h + 76 + s.items.length * 84, 254);
    const canvas = el("canvas"); canvas.width = W; canvas.height = H;
    const c = canvas.getContext("2d");
    c.fillStyle = pal.bg; c.fillRect(0, 0, W, H);
    c.fillStyle = pal.headBg; c.fillRect(0, 0, W, 168);
    c.fillStyle = pal.gold; c.fillRect(0, 164, W, 4);
    c.textBaseline = "middle";
    c.fillStyle = "#a8d6fa"; c.font = '700 16px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText("CHALDEA SUMMON JOURNAL  ·  LOCAL RENDER", 44, 42);
    c.fillStyle = "#ffffff"; c.font = '800 38px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText("迦勒底召唤手记", 44, 92);
    c.fillStyle = "#d9ecfc"; c.font = '600 18px "FgoGame","Microsoft YaHei",sans-serif';
    c.fillText([showNameOnPoster && payload.master_name, m.region === "JP" ? "日服" : "国服", `${fmt(m.totalSummonPools)} 个圣晶石池 · 合计 ${fmt(m.totalSummonPulls)} 抽${m.luckyBags ? `（含 ${fmt(m.luckyBags)} 福袋）` : ""}`].filter(Boolean).join("  ·  "), 44, 136);

    let y = 192;
    for (const sec of sections) {
      const cardH = 52 + sec.items.length * 84;
      c.fillStyle = pal.card; c.fillRect(40, y, W - 80, cardH);
      c.strokeStyle = pal.border; c.lineWidth = 1.5; c.strokeRect(40, y, W - 80, cardH);
      c.fillStyle = pal.accent; c.fillRect(40, y, 5, 50);
      c.fillStyle = pal.ink; c.font = '800 21px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText(sec.title, 60, y + 26);
      c.fillStyle = pal.border; c.fillRect(40, y + 50, W - 80, 1);
      sec.items.forEach((item, idx) => {
        const ry = y + 52 + idx * 84;
        if (idx > 0) { c.fillStyle = pal.border; c.fillRect(60, ry, W - 120, 1); }
        c.fillStyle = idx === 0 ? pal.gold : pal.numBg; c.fillRect(58, ry + 26, 32, 32);
        c.fillStyle = idx === 0 ? "#ffffff" : pal.accent; c.font = '800 15px "FgoGame","Microsoft YaHei",sans-serif'; c.textAlign = "center"; c.fillText(String(idx + 1).padStart(2, "0"), 74, ry + 43); c.textAlign = "left";
        const pic = item.sid ? imgs.get(item.sid) : null;
        if (pic) c.drawImage(pic, 106, ry + 13, 58, 58);
        else {
          c.fillStyle = pal.numBg; c.fillRect(106, ry + 13, 58, 58);
          if (quartzImg) c.drawImage(quartzImg, 113, ry + 20, 44, 44);
        }
        c.strokeStyle = pal.border; c.strokeRect(106, ry + 13, 58, 58);
        c.fillStyle = pal.ink; c.font = '700 20px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText(item.name, 180, ry + 30, 440);
        c.fillStyle = pal.muted; c.font = '500 15px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText(item.sub, 180, ry + 56, 440);
        c.textAlign = "right";
        c.fillStyle = pal.gold; c.font = '800 24px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText(item.val, W - 60, ry + 32);
        if (item.copies != null) { c.fillStyle = item.copies >= 5 ? pal.accent : item.copies >= 2 ? pal.gold : pal.muted; c.font = '700 15px "FgoGame","Microsoft YaHei",sans-serif'; c.fillText(item.copies === 0 ? "未持有" : item.copies + " 宝", W - 60, ry + 58); }
        c.textAlign = "left";
      });
      y += cardH + 20;
    }
    c.fillStyle = pal.muted; c.font = '500 14px "FgoGame","Microsoft YaHei",sans-serif'; c.textAlign = "center";
    c.fillText("由浏览器本地实时计算 · 非官方 FGO 抽卡统计工具", W / 2, H - 26);
    imgs.forEach(img => img?.close?.());
    quartzImg?.close?.();
    posterCanvas = canvas;
    scroll.replaceChildren(canvas);
    scroll.scrollTop = 0;
  }

  function resetAll() {
    serverActive = false; cachedGen = -1; payload = null; bagDeductions.clear();
    selectedBoardYear = null;
    filterKind = "all"; filterYear = "all"; filterSort = "default"; filterQuery = ""; bagQuery = ""; recordPage = 1;
    $("draws-browser")?.replaceChildren();
    ["draws-poster-modal", "draws-more-modal"].forEach(id => { const m = $(id); if (m) m.hidden = true; });
    if (posterUrl) { URL.revokeObjectURL(posterUrl); posterUrl = ""; }
    imgQueue.length = 0;
    imgCache.forEach(u => URL.revokeObjectURL(u)); imgCache.clear(); imgPending.clear();
  }

  async function hydrateDraws(gen) {
    if (loading || (payload && cachedGen === gen)) return;
    loading = true;
    const host = $("draws-browser");
    if (host && !payload) host.replaceChildren(el("div", "draws-empty", "正在读取抽卡统计与全时期卡池数据…"));
    try {
      const res = await fetch(`${BASE}/api/gachas/draws`, {credentials: "same-origin", cache: "no-store", headers: {"X-FGO-CSRF": csrf()}});
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "LOAD_FAILED");
      await loadPickups(data.region);
      payload = data; cachedGen = gen; renderDraws();
    } catch (_) {
      if (host && !payload) host.replaceChildren(el("div", "draws-empty", "抽卡统计读取失败，请确认数据未过期后重新导入。"));
    } finally { loading = false; }
  }

  window.addEventListener("fgo-state", ({detail: s}) => {
    if (!s?.ready) { serverActive = false; return; }
    serverActive = true; generation = s.generation;
    if (cachedGen !== s.generation) hydrateDraws(s.generation);
  });
  window.addEventListener("fgo-open-draws-tab", () => { if (payload) renderDraws(); else if (serverActive && generation >= 0) hydrateDraws(generation); });
  window.addEventListener("fgo-server-expired", () => { serverActive = false; });
  window.addEventListener("fgo-user-reset", resetAll);
  ["clear-session", "start-button"].forEach(id => $(id)?.addEventListener("click", resetAll, true));
})();
