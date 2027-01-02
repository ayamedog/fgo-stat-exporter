"use strict";
// 统一统计长图工作台（6 套风格全部走同一套极速 Canvas 引擎 + 单一选项栏 + 完整素材/宝箱预载 + 3 分钟本地保活 + 双主题切换）
(() => {
  const $ = id => document.getElementById(id);
  const meta = name => document.querySelector('meta[name="fgo-' + name + '"]')?.content || "";
  const BASE = meta("base").replace(/\/+$/, "");
  const CAREER_CDN = meta("career-cdn").replace(/\/+$/, "") || (BASE + "/career");
  const fmt = n => n == null ? "—" : Number(n).toLocaleString("zh-CN");
  const STYLES = [
    {id:"newspaper", label:"人理特刊"},
    {id:"chaldea", label:"星海画卷"},
    {id:"dossier", label:"机密档案"},
    {id:"gallery", label:"魔导手卷"},
    {id:"finale", label:"星海剧场"},
    {id:"classic", label:"经典统计图"},
  ];

  // 按当前所选长图风格按需加载场景底图，避免首次进入一次性拉取全套 20 张底图
  const STYLE_SCENES = {
    chaldea: ["chaldea","sky","stars","summon","gate","atelier","vault","grove","map","arena","shore","gallery-a-olga","gallery-a-saber","gallery-a-ruler","gallery-a-berserker"],
    newspaper: ["chaldea","gate","summon","atelier","gallery-a-saber","gallery-a-ruler","gallery-a-berserker"],
    dossier: ["summon","gallery-a-saber","gallery-a-ruler","gallery-a-berserker"],
    gallery: ["chaldea","sky","summon","atelier","map","gallery-a-saber","gallery-a-ruler","gallery-a-berserker"],
    finale: ["sky","summon","vault","grove","arena","shore","gallery-a-saber","gallery-a-ruler","gallery-a-berserker"],
  };

  let active = null;            // 当前仍在线的服务端会话（3 分钟到期后置 null，但绝不清空本地已载数据！）
  let cachedGen = -1;
  let cachedData = null;        // 留在当前标签页内存中的完整统计 JSON
  let cachedClassic = null;     // 随 /api/career 一起下发的经典统计图本地契约（零二次请求）
  let cachedFriendCode = "";    // 仅当用户勾选「显示好友 ID」或初始化加载时留在本页内存，关页/清除即销毁
  let friendFetched = false;
  let cohort = null, cohortFetched = false;
  let selectedStyle = "newspaper";
  let classicTaskCtrl = null, classicWorker = null, classicRenderingKey = "", classicPrewarmTimer = 0;
  const classicCanvasCache = new Map();
  let classicSupportPanels = null, classicSupportLoading = false, classicSupportPromise = null;
  let honorList = [], honorIdx = 0, drawerOpen = false;
  let currentCanvas = null, saveUrl = "";
  let pending = null, pendingGen = -1, drawTimer = 0, fontsLoaded = false, treasureReady = false;
  let grandCanvas = null, grandPending = false;
  let assetTotal = 0, assetDone = 0;

  const decodedPics = new Map();
  const failedPics = new Set();
  const assetQueue = [];
  const assetQueued = new Set();
  let assetWorkers = 0;
  const scenePics = new Map();
  const scenePending = new Map();
  const sceneFailed = new Set();

  // ---- 双 Tab 工作区切换（统计长图 | 抽卡统计与卡池记录） ----
  function switchWorkspaceTab(tab) {
    const isPoster = tab !== "draws";
    $("ws-tab-poster")?.setAttribute("aria-selected", String(isPoster));
    $("ws-tab-draws")?.setAttribute("aria-selected", String(!isPoster));
    const p1 = $("ws-panel-poster");
    const p2 = $("ws-panel-draws");
    if (p1) p1.hidden = !isPoster;
    if (p2) p2.hidden = isPoster;
    if (!isPoster) window.dispatchEvent(new CustomEvent("fgo-open-draws-tab"));
  }
  function initTabs() {
    $("ws-tab-poster")?.addEventListener("click", () => switchWorkspaceTab("poster"));
    $("ws-tab-draws")?.addEventListener("click", () => switchWorkspaceTab("draws"));
  }

  // ---- 选项读取（全站唯一的一组勾选框！） ----
  const optName = () => Boolean($("show-name")?.checked ?? true);
  const optPulls = () => Boolean($("show-pulls")?.checked ?? true);
  const optSupport = () => Boolean($("show-support")?.checked ?? true);
  const optFriend = () => Boolean($("show-friend")?.checked ?? false);

  function setStatus(msg, loading) {
    const text = msg || "";
    const isLoading = typeof loading === "boolean"
      ? loading
      : /^(?:正在|首次|浏览器正在)/.test(text);
    const el = $("studio-status");
    const bar = $("studio-bottom-status");
    if (el) el.textContent = text;
    if (bar) {
      bar.hidden = !text;
      bar.classList.toggle("is-loading", Boolean(text && isLoading));
    }
    const wrap = $("poster-canvas-wrap");
    if (wrap && isLoading && !wrap.querySelector("canvas")) {
      let stage = wrap.querySelector(".studio-loading-stage");
      if (!stage) {
        stage = document.createElement("div");
        stage.className = "studio-loading-stage";
        stage.innerHTML = '<div class="studio-loading-ring" aria-hidden="true"></div><div class="studio-loading-text"></div><div class="studio-loading-track" aria-hidden="true"></div>';
        wrap.replaceChildren(stage);
      }
      const txtEl = stage.querySelector(".studio-loading-text");
      if (txtEl) txtEl.textContent = text;
    }
  }

  function revokePics() {
    for (const img of decodedPics.values()) {
      if (img?.src?.startsWith("blob:")) URL.revokeObjectURL(img.src);
    }
    decodedPics.clear();
    failedPics.clear();
    assetQueue.length = 0;
    assetQueued.clear();
    assetTotal = 0;
    assetDone = 0;
    grandCanvas = null;
    grandPending = false;
    if (saveUrl) { URL.revokeObjectURL(saveUrl); saveUrl = ""; }
  }

  function clearClassicCache() {
    window.clearTimeout(classicPrewarmTimer); classicPrewarmTimer = 0;
    classicTaskCtrl?.abort(); classicTaskCtrl = null; classicRenderingKey = "";
    try { classicWorker?.terminate(); } catch (_) {}
    classicWorker = null;
    for (const cv of classicCanvasCache.values()) {
      try { cv.width = cv.height = 1; } catch (_) {}
    }
    classicCanvasCache.clear();
    if (Array.isArray(classicSupportPanels)) {
      for (const p of classicSupportPanels) {
        if (p?.canvas?.src?.startsWith("blob:")) URL.revokeObjectURL(p.canvas.src);
      }
    }
    classicSupportPanels = null;
    classicSupportLoading = false;
    classicSupportPromise = null;
  }

  // 仅在用户主动清除或开始新取数时调用；3 分钟服务端到期绝不调用！
  function resetLocalData() {
    pending?.abort(); pending = null; pendingGen = -1;
    window.clearTimeout(drawTimer);
    active = null;
    cachedGen = -1;
    cachedData = null;
    cachedClassic = null;
    cachedFriendCode = "";
    friendFetched = false;
    clearClassicCache();
    honorList = [];
    honorIdx = 0;
    drawerOpen = false;
    currentCanvas = null;
    revokePics();
    const ws = $("main-workspace");
    if (ws) ws.hidden = true;
    const wrap = $("poster-canvas-wrap");
    if (wrap) wrap.innerHTML = '<div class="poster-empty-tip">导入数据或扫码完成后，将自动在此处生成高清统计长图。</div>';
    const dl = $("studio-download");
    if (dl) dl.disabled = true;
    renderGrandDuelSummary(null);
    setStatus("");
  }

  function renderGrandDuelSummary(gd) {
    const box = $("grand-duel-summary");
    if (!box) return;
    if (!gd || !Array.isArray(gd.classes) || !gd.classes.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const totalEl = $("grand-duel-total");
    if (totalEl) totalEl.textContent = fmt(gd.total);
    const grid = $("grand-duel-grid");
    if (grid) {
      grid.replaceChildren();
      for (const row of gd.classes) {
        const li = document.createElement("li");
        li.title = row.name;
        if (!row.clear) li.className = "raid-zero";
        const fallback = () => {
          const span = document.createElement("span");
          span.className = "raid-label";
          span.textContent = row.name;
          return span;
        };
        if (Number.isInteger(row.class_id) && row.class_id > 0) {
          const icon = document.createElement("img");
          icon.alt = row.name;
          icon.decoding = "async";
          icon.addEventListener("error", () => icon.replaceWith(fallback()), {once: true});
          icon.src = `/api/raid-icon/${row.class_id}.png`;
          li.append(icon);
        } else {
          li.append(fallback());
        }
        const val = document.createElement("b");
        val.textContent = fmt(row.clear);
        li.append(val);
        grid.append(li);
      }
    }
  }

  // 客户端离线公开聚合分档基线（国服 80,874 位御主 9 档公开计数快照，纯静态离线计算，绝不联网请求服务器）
  const OFFLINE_COHORT = {
    as_of: "2026-12-30",
    rows: [
      ["CN", 2026, 6, 8, 0, 107],
      ["CN", 2026, 6, 8, 1, 377],
      ["CN", 2026, 6, 8, 2, 16889],
      ["CN", 2026, 6, 8, 3, 54386],
      ["CN", 2026, 6, 8, 4, 8118],
      ["CN", 2026, 6, 8, 5, 869],
      ["CN", 2026, 6, 8, 6, 88],
      ["CN", 2026, 6, 8, 7, 19],
      ["CN", 2026, 6, 8, 8, 21],
    ],
  };

  function loadCohortOnce() {
    if (cohortFetched) return;
    cohortFetched = true;
    cohort = OFFLINE_COHORT;
  }

  async function ensureFontsAndChests() {
    const tasks = [];
    if (!fontsLoaded && typeof FontFace === "function" && document.fonts) {
      fontsLoaded = true;
      const loadFace = (family, file, fmtName) => {
        const ff = new FontFace(family, `url("${CAREER_CDN}/fonts/${file}") format("${fmtName}")`, {weight: "400", style: "normal", display: "swap"});
        document.fonts.add(ff);
        return ff.load().catch(() => {});
      };
      tasks.push(
        loadFace("FgoBrush", "MaShanZheng-Regular.woff2", "woff2"),
        loadFace("FgoGame", "FGO-Main-Font.otf", "opentype")
      );
    }
    if (!treasureReady && typeof window.CareerTreasure?.prepare === "function") {
      tasks.push(
        window.CareerTreasure.prepare().then(() => { treasureReady = true; }).catch(() => {})
      );
    }
    if (tasks.length) await Promise.allSettled(tasks);
  }

  function loadSceneImage(name) {
    if (!name || typeof Image !== "function") return Promise.resolve(null);
    const hit = scenePics.get(name);
    if (hit) return Promise.resolve(hit.complete && hit.naturalWidth > 0 ? hit : null);
    if (scenePending.has(name)) return scenePending.get(name);
    const p = new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        scenePics.set(name, img);
        scenePending.delete(name);
        resolve(img);
        if (cachedData) scheduleDraw(120);
      };
      img.onerror = () => {
        scenePending.delete(name);
        sceneFailed.add(name);
        resolve(null);
      };
      img.src = CAREER_CDN + "/" + name + ".webp";
    });
    scenePending.set(name, p);
    return p;
  }

  function preloadScenes(region, style = selectedStyle) {
    const baseList = STYLE_SCENES[style] || STYLE_SCENES.chaldea;
    const names = region === "TW" ? [...baseList] : [...baseList, region === "JP" ? "story-banner-jp" : "story-banner-cn"];
    return Promise.allSettled(names.map(loadSceneImage));
  }

  function getSceneImage(name) {
    const hit = scenePics.get(name);
    if (hit && hit.complete && hit.naturalWidth > 0) return hit;
    if (name && !scenePending.has(name) && !sceneFailed.has(name)) loadSceneImage(name);
    return null;
  }

  function getAssetImage(key, missing) {
    const hit = decodedPics.get(key);
    if (hit) return hit;
    if (!failedPics.has(key) && cachedData?.assets?.[key + ".png"]) missing?.add(key);
    return null;
  }

  // 本机客户端：6 路并发从本机回环 /api/career/asset/ 按需加载并缓存素材（零直连外部服务器）
  function pumpAssetQueue(gen) {
    while (assetWorkers < 6 && assetQueue.length) {
      const key = assetQueue.shift();
      if (decodedPics.has(key) || failedPics.has(key)) continue;
      const entry = cachedData?.assets?.[key + ".png"];
      if (!entry?.url) continue;
      assetWorkers++;
      fetch(entry.url, {credentials: "same-origin", cache: "force-cache"}).then(async res => {
        if (!res.ok) throw new Error("ASSET_HTTP_" + res.status);
        const blob = await res.blob();
        if (gen !== cachedGen || !blob || !blob.size) return;
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.decoding = "async";
        img.src = url;
        try { await img.decode(); } catch (_) { URL.revokeObjectURL(url); failedPics.add(key); return; }
        if (gen !== cachedGen) { URL.revokeObjectURL(url); return; }
        decodedPics.set(key, img);
      }).catch(() => {
        failedPics.add(key);
      }).finally(() => {
        assetDone++;
        assetWorkers--;
        if (gen === cachedGen && cachedData) {
          if (assetQueue.length === 0 && assetWorkers === 0) scheduleDraw(20, {allowClassic: true});
          else scheduleDraw(240, {allowClassic: true});
        }
        pumpAssetQueue(gen);
      });
    }
  }

  function enqueueMissingAssets(keys) {
    if (!keys.size || !cachedData) return;
    let added = 0;
    for (const key of keys) {
      if (decodedPics.has(key) || failedPics.has(key) || assetQueued.has(key)) continue;
      if (!cachedData.assets?.[key + ".png"]) continue;
      assetQueued.add(key);
      assetQueue.push(key);
      assetTotal++;
      added++;
    }
    if (added) pumpAssetQueue(cachedGen);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = () => { s.remove(); resolve(); };
      s.onerror = () => { s.remove(); reject(new Error("SCRIPT_FAILED")); };
      document.head.append(s);
    });
  }

  async function buildGrandPanel(gp) {
    if (typeof FGOReportView !== "object" || typeof FGOReportView.support !== "function") {
      await loadScript(BASE + "/static/report-generated.js");
    }
    if (typeof FGOReportView !== "object" || typeof FGOReportView.support !== "function") return null;
    if (typeof FontFace === "function" && document.fonts && gp.fonts) {
      const entries = Object.entries(gp.fonts).filter(([f]) => f !== "FgoNameCommon");
      const common = new Set(gp.common_glyphs || []);
      const text = (gp.panel?.formation_name || "") + "原效果原礼装效果初始NP50%";
      if (gp.fonts.FgoNameCommon && [...text].every(ch => common.has(ch.codePointAt(0)))) {
        const hit = entries.find(([f]) => f === "FgoName");
        if (hit) hit[1] = gp.fonts.FgoNameCommon;
      }
      await Promise.allSettled(entries.map(async ([family, url]) => {
        if (typeof url !== "string" || !/^(?:\/[a-z0-9_-]+)?\/public-assets\/[0-9a-f]{24}\.woff2$/.test(url)) return;
        for (let a = 0; a < 6; a++) {
          const r = await fetch(url, {credentials:"same-origin", cache:"force-cache"});
          if (r.status === 202) { await new Promise(w => setTimeout(w, 350)); continue; }
          if (!r.ok) return;
          const font = new FontFace(family, await r.arrayBuffer());
          await font.load();
          document.fonts.add(font);
          return;
        }
      }));
    }
    const metadata = gp.assets || {}, loaded = new Map(), required = new Set();
    const fakeReport = {supports:null, grand_supports:{state:"ready", value:[]}};
    FGOReportView.configureCanvas({preflight:true, assets:metadata, loaded, required, panels:[gp.panel], nameGlyphs:gp.formation_glyphs || []});
    await FGOReportView.support(fakeReport);
    const keys = [...required];
    let next = 0;
    await Promise.all(Array.from({length:Math.min(6, keys.length)}, async () => {
      while (next < keys.length) {
        const key = keys[next++], entry = metadata[key];
        if (!entry || loaded.has(key)) continue;
        try {
          const src = active ? entry : {url: entry.url};
          const res = await window.FgoPublicImages.load(src);
          loaded.set(key, res.image);
          entry.width = res.image.width ?? res.image.naturalWidth;
          entry.height = res.image.height ?? res.image.naturalHeight;
        } catch (_) {}
      }
    }));
    try {
      FGOReportView.configureCanvas({preflight:false, assets:metadata, loaded, panels:[gp.panel], nameGlyphs:gp.formation_glyphs || []});
      const [, native] = await FGOReportView.support(fakeReport);
      return Object.values(native || {})[0]?.canvas || null;
    } finally {
      for (const img of loaded.values()) if (typeof img.close === "function") img.close();
      loaded.clear();
    }
  }

  function ensureGrandPanel() {
    if (!optSupport() || !cachedData?.grand_panel_url) return null;
    if (grandCanvas && (grandCanvas.naturalWidth > 0 || grandCanvas.width > 0)) return grandCanvas;
    if (grandPending) return null;
    grandPending = true;
    const gen = cachedGen;
    fetch(cachedData.grand_panel_url + "?g=" + gen, {credentials: "same-origin", cache: "no-store"}).then(async res => {
      if (!res.ok) return null;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    }).then(img => {
      grandPending = false;
      if (gen === cachedGen && img && img.naturalWidth > 0) {
        grandCanvas = img;
        if (cachedData) scheduleDraw(20);
      }
    }).catch(() => { grandPending = false; });
    return null;
  }

  function computePeer(data) {
    if (!cohort || typeof window.CareerPeers !== "function") return null;
    const s = data.summon || {};
    let res = window.CareerPeers(cohort, data.region, s);
    if (!res.overall && typeof s.effective_pulls === "number" && s.effective_pulls >= 1000 && typeof s.rate_after === "number") {
      const pullBounds = [1, 5000, 10000, 30000], rateBounds = [0, 50, 75, 100, 125, 150, 200, 300, 500];
      const scaled = Math.floor(s.rate_after * 100);
      let pb = 0; for (const b of pullBounds) if (s.effective_pulls >= b) pb++; pb = Math.max(0, Math.min(3, pb - 1));
      let rb = 0; for (const b of rateBounds) if (scaled >= b) rb++; rb = Math.max(0, Math.min(8, rb - 1));
      res = window.CareerPeers(cohort, data.region, {...s, complete:true, pull_band:pb, rate_band:rb});
    }
    if (res && typeof window.CareerPeers.smoothBeatPct === "function" && typeof s.effective_pulls === "number" && s.effective_pulls >= 1000) {
      const smooth = window.CareerPeers.smoothBeatPct(cohort, data.region, s);
      if (typeof smooth === "number" && Number.isFinite(smooth)) res = {...res, smooth_pct: smooth};
    }
    return res;
  }

  function favoritePortraitKey(data) {
    const fav = data.favorites?.find(f => f.roles?.includes("favorite"));
    if (!fav) return null;
    const st = "status-" + fav.servant_id + (fav.ascension ? "-" + fav.ascension : "");
    if (data.assets?.[st + ".png"]) return st;
    if (fav.ascension && data.assets?.["card-" + fav.servant_id + "-" + fav.ascension + ".png"]) {
      return "card-" + fav.servant_id + "-" + fav.ascension;
    }
    return "status-" + fav.servant_id;
  }

  function refreshHonors() {
    if (!cachedData || typeof window.CareerPoster?.allHonors !== "function") {
      honorList = [{name:"迦勒底的御主", why:"故事从你来到这里的那一天开始。"}];
      honorIdx = 0;
      return;
    }
    const peer = computePeer(cachedData);
    const list = window.CareerPoster.allHonors(cachedData, {pulls:optPulls(), peer});
    honorList = list?.length ? list : [{name:"迦勒底的御主", why:"故事从你来到这里的那一天开始。"}];
    if (honorIdx >= honorList.length) honorIdx = 0;
  }

  function scheduleDraw(delay = 40, {allowClassic = false} = {}) {
    if (!cachedData) return;
    if (selectedStyle === "classic" && !allowClassic) return;
    window.clearTimeout(drawTimer);
    drawTimer = window.setTimeout(() => {
      if (!cachedData) return;
      if (selectedStyle === "classic" && !allowClassic) return;
      drawPosterNow();
    }, delay);
  }

  function renderHonorUI() {
    refreshHonors();
    const activeHonor = honorList[honorIdx] || honorList[0];
    const badge = $("studio-honor-name");
    if (badge) badge.textContent = "核心称号：" + activeHonor.name;
    const toggle = $("studio-honor-drawer-btn");
    if (toggle) toggle.textContent = drawerOpen ? "收起称号库" : `称号库（${honorList.length}）`;
    const drawer = $("studio-honor-drawer");
    if (!drawer) return;
    drawer.hidden = !drawerOpen;
    if (!drawerOpen) { drawer.replaceChildren(); return; }
    drawer.replaceChildren();
    honorList.forEach((item, idx) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "inline-honor-item";
      b.setAttribute("aria-pressed", String(idx === honorIdx));
      const t = document.createElement("b"); t.textContent = item.name;
      const d = document.createElement("small"); d.textContent = item.why;
      b.append(t, d);
      b.addEventListener("click", () => {
        honorIdx = idx; drawerOpen = false;
        renderHonorUI(); drawPosterNow();
      });
      drawer.append(b);
    });
  }

  function syncStyleButtons() {
    const sel = $("report-style");
    if (sel) sel.value = selectedStyle;
    document.querySelectorAll(".inline-style-btn[data-style]").forEach(btn => {
      btn.setAttribute("aria-pressed", String(btn.dataset.style === selectedStyle));
    });
  }

  function buildLocalClassicPayload() {
    if (!cachedClassic?.report) return null;
    const baseReport = cachedClassic.report;
    const nextReport = { ...baseReport };
    if (baseReport.account?.value) {
      nextReport.account = {
        ...baseReport.account,
        value: {
          ...baseReport.account.value,
          friend_code: optFriend() && cachedFriendCode ? cachedFriendCode : null,
          master_name: optName() ? baseReport.account.value.master_name : "已隐藏",
        },
      };
    }
    const useSupport = optSupport();
    if (!useSupport) {
      nextReport.supports = null;
      nextReport.grand_supports = null;
    }
    const assets = Object.fromEntries(
      Object.entries(cachedClassic.assets || {}).map(([k, v]) => [k, { ...v }])
    );
    return {
      ...cachedClassic,
      report: nextReport,
      native_panels: useSupport ? (cachedClassic.native_panels || []) : [],
      assets,
    };
  }

  async function buildClassicHtmlLocal(classicPayload, signal) {
    const messages = {
      assets: "正在加载经典统计图素材…",
      fonts: "正在加载助战字体…",
      support: "正在绘制助战编成…",
      layout: "正在排版经典统计图…",
    };
    const onProgress = value => {
      if (signal.aborted || selectedStyle !== "classic") return;
      const txt = value?.stage === "support"
        ? `正在绘制助战 ${value.completed}/${value.total}…`
        : (messages[value?.stage] || "正在生成经典统计图…");
      setStatus(txt, true);
    };
    const runMain = () => window.FGOReportClientCore.build(classicPayload, { progress: onProgress, signal });
    if (
      typeof Worker === "function" &&
      typeof OffscreenCanvas === "function" &&
      typeof FontFace === "function" &&
      typeof createImageBitmap === "function"
    ) {
      try {
        return await new Promise((resolve, reject) => {
          const w = new Worker(`${BASE}/static/report-canvas-worker.js?v=20261230-cdn2`);
          classicWorker = w;
          const ver = "local-" + Date.now();
          const cleanup = () => {
            signal.removeEventListener("abort", onAbort);
            try { w.terminate(); } catch (_) {}
            if (classicWorker === w) classicWorker = null;
          };
          const onAbort = () => {
            cleanup();
            reject(Object.assign(new Error("ABORTED"), { name: "AbortError" }));
          };
          signal.addEventListener("abort", onAbort, { once: true });
          w.onmessage = ev => {
            const v = ev.data;
            if (!v || v.version !== ver) return;
            if (v.type === "progress") onProgress(v.value);
            else if (v.type === "ready") { cleanup(); resolve(v.result); }
            else if (v.type === "failed") {
              cleanup();
              if (["REPORT_BROWSER_UNSUPPORTED", "REPORT_BROWSER_FONT_FAILED", "REPORT_BROWSER_FAILED"].includes(v.code)) {
                runMain().then(resolve, reject);
              } else {
                reject(new Error(v.code || "REPORT_BROWSER_FAILED"));
              }
            }
          };
          w.onerror = () => { cleanup(); runMain().then(resolve, reject); };
          w.postMessage({ payload: classicPayload, version: ver });
        });
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        return runMain();
      }
    }
    return runMain();
  }

  async function rasterizeClassicToCanvas(result, signal) {
    const imageUrls = new Map();
    for (const [key, blob] of Object.entries(result.images || {})) {
      if (signal.aborted) throw Object.assign(new Error("ABORTED"), { name: "AbortError" });
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
        reader.readAsDataURL(blob);
      });
      imageUrls.set(key, url);
    }
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText = "position:fixed;left:-20000px;top:0;width:1200px;height:1200px;border:0;opacity:0;pointer-events:none;";
    document.body.append(iframe);
    try {
      const doc = iframe.contentDocument;
      if (!doc) throw new Error("IFRAME_UNAVAILABLE");
      const parsed = new DOMParser().parseFromString(result.html, "text/html");
      for (const node of parsed.querySelectorAll("script,iframe,object,embed")) node.remove();
      for (const img of parsed.images) {
        const u = imageUrls.get(img.getAttribute("src"));
        if (u) img.setAttribute("src", u);
      }
      doc.head.replaceChildren(...[...parsed.head.children].map(n => doc.importNode(n, true)));
      doc.body.replaceChildren(...[...parsed.body.childNodes].map(n => doc.importNode(n, true)));
      doc.documentElement.style.overflow = "hidden";
      await doc.fonts.ready;
      await Promise.all([...doc.images].map(img => img.decode().catch(() => new Promise(res => {
        if (img.complete) return res();
        img.onload = img.onerror = () => res();
      }))));
      if (signal.aborted) throw Object.assign(new Error("ABORTED"), { name: "AbortError" });
      const height = Math.ceil(Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight));
      iframe.style.height = height + "px";
      const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
      const budget = coarse ? 14_000_000 : 48_000_000;
      const ratio = Math.max(0.75, Math.min(coarse ? 1.0 : 1.25, 24000 / Math.max(1200, height), Math.sqrt(budget / (1200 * height))));
      if (selectedStyle === "classic") setStatus("正在合成经典统计图…", true);
      const fontEmbedCSS = await window.htmlToImage.getFontEmbedCSS(doc.body);
      const canvas = await window.htmlToImage.toCanvas(doc.body, {
        width: 1200,
        height,
        pixelRatio: ratio,
        backgroundColor: "#e4f3f7",
        fontEmbedCSS,
        style: { height: `${height}px`, margin: "0" },
      });
      if (signal.aborted) {
        canvas.width = canvas.height = 1;
        throw Object.assign(new Error("ABORTED"), { name: "AbortError" });
      }
      return canvas;
    } finally {
      iframe.remove();
    }
  }

  let classicScriptsPromise = null;
  function ensureClassicScripts() {
    if (typeof window.FGOReportClientCore?.build === "function" && typeof window.htmlToImage?.toCanvas === "function" && typeof window.FGOReportView?.support === "function") {
      return Promise.resolve();
    }
    if (classicScriptsPromise) return classicScriptsPromise;
    const loads = [];
    if (typeof window.htmlToImage?.toCanvas !== "function") loads.push(loadScript(BASE + "/static/html-to-image.js"));
    if (typeof window.FGOReportView?.support !== "function") loads.push(loadScript(BASE + "/static/report-generated.js?v=20261228-ssr"));
    if (typeof window.FGOReportClientCore?.build !== "function") loads.push(loadScript(BASE + "/static/report-client-core.js?v=0.3.2"));
    classicScriptsPromise = Promise.all(loads).catch(err => { classicScriptsPromise = null; throw err; });
    return classicScriptsPromise;
  }

  async function renderClassicLocal(silent = false) {
    if (!cachedClassic) {
      if (!silent) {
        if (active) hydrateCareer(active);
        else setStatus("请先导入文件或扫码获取数据。", false);
      }
      return;
    }
    if (typeof window.FGOReportClientCore?.build !== "function" || typeof window.htmlToImage?.toCanvas !== "function") {
      if (!silent && selectedStyle === "classic") setStatus("正在加载经典统计图组件…", true);
      try {
        await ensureClassicScripts();
      } catch (_) {
        if (!silent) setStatus("统计图组件加载失败，请刷新页面后重试。", false);
        return;
      }
      if (typeof window.FGOReportClientCore?.build !== "function" || typeof window.htmlToImage?.toCanvas !== "function") {
        if (!silent) setStatus("统计图组件尚未加载完成，请刷新页面后重试。", false);
        return;
      }
    }
    const optsKey = `${optSupport() ? 1 : 0}:${optFriend() ? 1 : 0}:${optName() ? 1 : 0}:${optFriend() ? cachedFriendCode : ""}`;
    const wrap = $("poster-canvas-wrap");
    const dl = $("studio-download");
    const hit = classicCanvasCache.get(optsKey);
    if (hit) {
      if (!silent && selectedStyle === "classic") {
        currentCanvas = hit;
        if (wrap) wrap.replaceChildren(hit);
        if (dl) dl.disabled = false;
        setStatus("", false);
      }
      return;
    }
    // 同一配置正在绘制中（含后台预热）：不中止重画，直接等待完成！
    if (classicTaskCtrl && classicRenderingKey === optsKey) {
      if (!silent && selectedStyle === "classic") {
        if (dl) dl.disabled = true;
        if (wrap) wrap.replaceChildren();
        setStatus("正在生成经典统计图…", true);
      }
      return;
    }
    classicTaskCtrl?.abort();
    const ctrl = new AbortController();
    classicTaskCtrl = ctrl;
    classicRenderingKey = optsKey;
    const gen = cachedGen;
    if (!silent && selectedStyle === "classic") {
      if (dl) dl.disabled = true;
      if (wrap) wrap.replaceChildren();
      setStatus("正在生成经典统计图…", true);
    }
    try {
      const classicPayload = buildLocalClassicPayload();
      const built = await buildClassicHtmlLocal(classicPayload, ctrl.signal);
      if (ctrl.signal.aborted || gen !== cachedGen) return;
      const canvas = await rasterizeClassicToCanvas(built, ctrl.signal);
      if (ctrl.signal.aborted || gen !== cachedGen) {
        canvas.width = canvas.height = 1;
        return;
      }
      if (classicCanvasCache.size >= 4) {
        const oldestKey = classicCanvasCache.keys().next().value;
        const oldest = classicCanvasCache.get(oldestKey);
        if (oldest) oldest.width = oldest.height = 1;
        classicCanvasCache.delete(oldestKey);
      }
      classicCanvasCache.set(optsKey, canvas);
      if (selectedStyle === "classic") {
        currentCanvas = canvas;
        if (wrap) wrap.replaceChildren(canvas);
        if (dl) dl.disabled = false;
        setStatus("", false);
      }
    } catch (err) {
      if (err?.name !== "AbortError" && !silent && selectedStyle === "classic") {
        setStatus("经典统计图生成失败，可关闭「显示助战编成」重试或切换其他风格。", false);
      }
    } finally {
      if (classicTaskCtrl === ctrl) { classicTaskCtrl = null; classicRenderingKey = ""; }
    }
  }

  async function ensureClassicSupportPanels() {
    if (!cachedData?.classic_report) return null;
    if (Array.isArray(classicSupportPanels)) return classicSupportPanels;
    if (classicSupportPromise) return classicSupportPromise;
    const gen = cachedGen;
    classicSupportLoading = true;
    classicSupportPromise = (async () => {
      try {
        const res = await fetch(BASE + "/api/career/classic-supports", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!res.ok) return null;
        const val = await res.json();
        const list = Array.isArray(val?.panels) ? val.panels : [];
        const loaded = [];
        for (const item of list) {
          if (gen !== cachedGen) return null;
          if (!item?.url) continue;
          try {
            const ir = await fetch(BASE + item.url, {credentials: "same-origin", cache: "no-store"});
            if (!ir.ok) continue;
            const blob = await ir.blob();
            if (gen !== cachedGen || !blob.size) continue;
            const objUrl = URL.createObjectURL(blob);
            const img = new Image();
            img.decoding = "async";
            img.src = objUrl;
            try { await img.decode(); } catch (_) { URL.revokeObjectURL(objUrl); continue; }
            if (gen !== cachedGen) { URL.revokeObjectURL(objUrl); return null; }
            loaded.push({
              title: item.title || "助战编成",
              canvas: img,
              width: img.naturalWidth || 1138,
              height: img.naturalHeight || 484,
            });
          } catch (_) {}
        }
        if (gen !== cachedGen) {
          for (const p of loaded) {
            if (p.canvas?.src?.startsWith("blob:")) URL.revokeObjectURL(p.canvas.src);
          }
          return null;
        }
        classicSupportPanels = loaded;
        return loaded;
      } catch (_) {
        return null;
      } finally {
        classicSupportLoading = false;
        classicSupportPromise = null;
        if (gen === cachedGen && selectedStyle === "classic") {
          scheduleDraw(20, {allowClassic: true});
        }
      }
    })();
    return classicSupportPromise;
  }

  function scheduleClassicPrewarm() {
    window.clearTimeout(classicPrewarmTimer);
    if (!cachedData?.classic_report) return;
    if (typeof window.ClassicPoster?.collectRequiredAssetKeys === "function") {
      const keys = new Set(
        window.ClassicPoster.collectRequiredAssetKeys(cachedData.classic_report).map(k =>
          k.endsWith(".png") ? k.slice(0, -4) : k
        )
      );
      enqueueMissingAssets(keys);
    }
    classicPrewarmTimer = window.setTimeout(() => {
      if (cachedData?.classic_report && optSupport() && !Array.isArray(classicSupportPanels)) {
        ensureClassicSupportPanels();
      }
    }, 900);
  }

  function applyStyleModeUI() {
    const isClassic = selectedStyle === "classic";
    const useFastClassic = Boolean(cachedData?.classic_report && typeof window.ClassicPoster?.draw === "function");
    const wrap = $("poster-canvas-wrap");
    const rv = $("report-viewer");
    const honorBar = $("studio-honor-bar");
    const honorDrawer = $("studio-honor-drawer");
    const dlBtn = $("studio-download");
    const titleEl = $("studio-active-title");
    if (wrap) wrap.hidden = isClassic && !useFastClassic;
    if (rv && (!isClassic || useFastClassic)) rv.hidden = true;
    if (honorBar) honorBar.hidden = isClassic;
    if (honorDrawer && isClassic) honorDrawer.hidden = true;
    if (dlBtn) dlBtn.hidden = isClassic && !useFastClassic;
    if (isClassic && titleEl) titleEl.textContent = "FGO 抓包统计图（经典原版）";
  }

  let classicBuiltKey = "";
  function currentClassicOptKey() {
    return `${optFriend() ? 1 : 0}|${optSupport() ? 1 : 0}`;
  }

  function drawPosterNow() {
    syncStyleButtons();
    applyStyleModeUI();
    if (selectedStyle === "classic") {
      if (cachedData?.classic_report && typeof window.ClassicPoster?.draw === "function") {
        const baseReport = cachedData.classic_report;
        const useSupport = optSupport();
        const nextReport = { ...baseReport };
        if (baseReport.account?.value) {
          nextReport.account = {
            ...baseReport.account,
            value: {
              ...baseReport.account.value,
              friend_code: optFriend() && cachedFriendCode ? cachedFriendCode : null,
              master_name: optName() ? baseReport.account.value.master_name : "已隐藏",
            },
          };
        }
        if (!useSupport) {
          nextReport.supports = null;
          nextReport.grand_supports = null;
        } else if (!Array.isArray(classicSupportPanels)) {
          ensureClassicSupportPanels();
        }
        const missing = new Set();
        const canvas = window.ClassicPoster.draw(nextReport, {
          showSupport: useSupport,
          getImage: fn => {
            const bare = fn && fn.endsWith(".png") ? fn.slice(0, -4) : fn;
            return getAssetImage(bare, missing);
          },
          supportState: {
            panels: Array.isArray(classicSupportPanels) ? classicSupportPanels : [],
            loading: Boolean(useSupport && classicSupportLoading),
            progressText: "正在本机绘制原生助战面板…",
          },
        });
        currentCanvas = canvas;
        if (missing.size) enqueueMissingAssets(missing);
        const wrap = $("poster-canvas-wrap");
        if (wrap) wrap.replaceChildren(canvas);
        const dl = $("studio-download");
        if (dl) dl.disabled = false;
        if (useSupport && classicSupportLoading) {
          setStatus("正在本机绘制原生助战面板…", true);
        } else if (assetQueue.length > 0 || assetWorkers > 0) {
          setStatus("正在补齐经典图素材…", true);
        } else {
          setStatus("", false);
        }
        return;
      }
      const rv = $("report-viewer");
      const frame = $("report-frame");
      const optKey = currentClassicOptKey();
      if (rv && frame?.getAttribute("src") && classicBuiltKey === optKey) {
        rv.hidden = false;
        setStatus("", false);
      } else {
        const btn = $("build-report");
        if (btn && !btn.disabled) {
          classicBuiltKey = optKey;
          if (rv) rv.hidden = true;
          setStatus("正在生成经典统计图…", true);
          btn.click();
        } else if (rv && frame?.getAttribute("src")) {
          rv.hidden = false;
          setStatus("", false);
        } else {
          setStatus("正在生成经典统计图…", true);
        }
      }
      return;
    }
    if (!cachedData || typeof window.CareerPoster?.draw !== "function") return;
    loadCohortOnce();
    renderHonorUI();
    const activeHonor = honorList[honorIdx] || honorList[0];
    const missing = new Set();
    const peer = computePeer(cachedData);
    const gpCanvas = ensureGrandPanel();
    const canvas = window.CareerPoster.draw(cachedData, {
      style: selectedStyle,
      name: optName(),
      pulls: optPulls(),
      supports: optSupport(),
      friend: optFriend(),
      friendCode: cachedFriendCode,
      grandPanelImage: gpCanvas,
      portraitKey: favoritePortraitKey(cachedData),
      badge: activeHonor.name,
      peer,
      showSeals: true,
      sceneImage: getSceneImage,
      image: key => getAssetImage(key, missing),
      facts: honorList.slice(0, 3).map(o => o.why),
      answer: "下一次，也一起出发吧。",
    });
    currentCanvas = canvas;
    if (missing.size) enqueueMissingAssets(missing);

    const wrap = $("poster-canvas-wrap");
    if (wrap) wrap.replaceChildren(canvas);
    const dl = $("studio-download");
    if (dl) dl.disabled = false;
    const stObj = (window.CareerPoster.STYLES || []).find(s => s.id === selectedStyle);
    const titleEl = $("studio-active-title");
    if (titleEl) titleEl.textContent = stObj ? stObj.name : "御主统计长图";

    const pendingAssets = assetQueue.length + assetWorkers;
    if (pendingAssets > 0 || grandPending || scenePending.size > 0) {
      const progress = assetTotal ? `（${Math.min(assetDone, assetTotal)} / ${assetTotal}）` : "";
      setStatus(`正在加载素材${progress}…`, true);
    } else {
      setStatus("", false);
    }
  }

  async function fetchFriendCode(job) {
    if (friendFetched || !job) return;
    friendFetched = true;
    try {
      const res = await fetch(BASE + "/api/account/friend-code", {
        credentials:"same-origin", cache:"no-store",
        headers:{"X-FGO-CSRF":job.csrf, "X-FGO-Page":job.page},
      });
      if (!res.ok) return;
      const val = await res.json();
      if (val && typeof val.friend_code === "string") {
        cachedFriendCode = val.friend_code;
        if (optFriend() && cachedData) scheduleDraw(20, {allowClassic: true});
      }
    } catch (_) {}
  }

  async function hydrateCareer(job) {
    if (cachedData && cachedGen === job.generation) {
      await ensureFontsAndChests();
      drawPosterNow();
      return;
    }
    if (pending && pendingGen === job.generation) return;
    pending?.abort();
    const ctrl = new AbortController();
    pending = ctrl;
    pendingGen = job.generation;
    setStatus("正在加载统计数据与素材…", true);
    const fontChestTask = ensureFontsAndChests();
    fetchFriendCode(job);
    try {
      let path = BASE + "/api/career";
      while (!ctrl.signal.aborted) {
        const res = await fetch(path, {
          method:"POST", cache:"no-store", credentials:"same-origin", redirect:"error",
          headers:{"Content-Type":"application/json", "X-FGO-Page":job.page, "X-FGO-CSRF":job.csrf},
          signal:ctrl.signal, body:JSON.stringify({generation:job.generation}),
        });
        if (res.status === 202) {
          path = BASE + "/api/career/status";
          await new Promise(w => setTimeout(w, 500));
          continue;
        }
        const val = await res.json();
        if (!res.ok || !val?.career) throw new Error(val?.error || "CAREER_UNAVAILABLE");
        cachedGen = job.generation;
        cachedData = val.career;
        cachedClassic = val.classic || null;
        clearClassicCache();
        await Promise.allSettled([fontChestTask, preloadScenes(cachedData.region, selectedStyle)]);
        if (!ctrl.signal.aborted) {
          drawPosterNow();
          scheduleClassicPrewarm();
        }
        return;
      }
    } catch (err) {
      if (err?.name !== "AbortError") setStatus("统计数据加载失败，请点击「生成统计图」重试。", false);
    } finally {
      if (pending === ctrl) { pending = null; pendingGen = -1; }
    }
  }

  async function savePng() {
    if (!currentCanvas) return;
    const regionTag = cachedData?.region === "TW" ? "tw" : cachedData?.region === "JP" ? "jp" : "cn";
    const safeStyle = (selectedStyle || "newspaper").replace(/[^a-z0-9-]/gi, "").toLowerCase();
    const fname = `fgo-${regionTag}-poster-${safeStyle}.png`;
    if (typeof window.fgoDesktopSavePoster === "function") {
      setStatus("正在保存统计长图…", true);
      try {
        await window.fgoDesktopSavePoster(currentCanvas.toDataURL("image/png"), fname);
        setStatus("", false);
      } catch (err) {
        setStatus(err?.message || "保存失败，请重试。", false);
      }
      return;
    }
    currentCanvas.toBlob(blob => {
      if (!blob) return;
      if (saveUrl) URL.revokeObjectURL(saveUrl);
      saveUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = saveUrl;
      const label = STYLES.find(s => s.id === selectedStyle)?.label || selectedStyle;
      a.download = (cachedData?.region === "TW" ? "台服" : cachedData?.region === "JP" ? "日服" : "国服") + "-FGO统计长图-" + label + ".png";
      document.body.append(a); a.click(); a.remove();
    }, "image/png");
  }

  function bindControls() {
    initTabs();

    // 6 套风格胶囊按钮（全部统一走浏览器本地极速 Canvas 合成，零二次请求）
    document.querySelectorAll(".inline-style-btn[data-style]").forEach(btn => {
      btn.addEventListener("click", () => {
        selectedStyle = btn.dataset.style || "newspaper";
        syncStyleButtons();
        applyStyleModeUI();
        if (cachedData) drawPosterNow();
        else if (active) hydrateCareer(active);
      });
    });

    // 下拉选择器同步
    $("report-style")?.addEventListener("change", e => {
      selectedStyle = e.target.value || "newspaper";
      syncStyleButtons();
      applyStyleModeUI();
      if (cachedData) drawPosterNow();
      else if (active) hydrateCareer(active);
    });

    // 统一选项栏（显示昵称 / 显示抽数 / 显示助战编成 / 显示好友 ID）
    for (const id of ["show-name", "show-pulls", "show-support", "show-friend"]) {
      $(id)?.addEventListener("change", () => {
        if (id === "show-friend" && optFriend() && !cachedFriendCode && active) fetchFriendCode(active);
        if (selectedStyle === "classic") {
          if (id === "show-support" || id === "show-friend" || id === "show-name") drawPosterNow();
        } else if (cachedData) {
          drawPosterNow();
        }
      });
    }

    $("studio-honor-next")?.addEventListener("click", () => {
      honorIdx = (honorIdx + 1) % Math.max(1, honorList.length);
      renderHonorUI();
      if (cachedData) drawPosterNow();
    });
    $("studio-honor-drawer-btn")?.addEventListener("click", () => {
      drawerOpen = !drawerOpen;
      renderHonorUI();
    });
    $("studio-download")?.addEventListener("click", savePng);
    // 统一“生成统计图”按钮：非经典风格直接在下方刷新画布，经典风格放行给 app.js 生成并在同框显示
    $("build-report")?.addEventListener("click", event => {
      const useFastClassic = Boolean(cachedData?.classic_report && typeof window.ClassicPoster?.draw === "function");
      if (selectedStyle !== "classic" || useFastClassic) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (cachedData) drawPosterNow();
        else if (active) hydrateCareer(active);
      } else {
        classicBuiltKey = currentClassicOptKey();
        setStatus("正在生成经典统计图…", true);
      }
    }, true);
    $("report-frame")?.addEventListener("load", () => {
      if (selectedStyle === "classic" && $("report-frame")?.getAttribute("src")) {
        const rv = $("report-viewer");
        if (rv) rv.hidden = false;
        setStatus("", false);
      }
    });
    window.addEventListener("fgo-classic-state", ({detail}) => {
      if (!detail || selectedStyle !== "classic") return;
      const rv = $("report-viewer");
      if (detail.phase === "ready" && detail.version) {
        if (rv) rv.hidden = false;
        setStatus("", false);
      } else if (detail.phase === "error") {
        if (rv) rv.hidden = true;
        setStatus("", false);
      } else if (detail.phase === "building" || detail.phase === "queued") {
        setStatus(detail.progressText || "正在生成经典统计图…", true);
      }
    });
  }

  function keepLocalControlsAlive() {
    if (!cachedData) return;
    const btn = $("build-report");
    if (btn) { btn.disabled = false; btn.textContent = "刷新统计图 ↗"; }
    const sel = $("report-style");
    if (sel) sel.disabled = false;
    const note = $("report-note");
    if (note) note.textContent = "已切换为本地浏览模式，可继续切换 6 套风格与保存 PNG。";
  }

  window.addEventListener("fgo-state", ({detail: value}) => {
    if (!value) return;
    if (value.grand_duel) renderGrandDuelSummary(value.grand_duel);
    if (!value.ready || !value.available || !Number.isSafeInteger(value.generation)) {
      // 关键：服务端 3 分钟到期时绝不清空本地已载数据，只标记 active=null 并保持本地控件可用！
      active = null;
      if (cachedData) window.setTimeout(keepLocalControlsAlive, 0);
      return;
    }
    const nextActive = {generation:value.generation, engine:value.engine, csrf:meta("csrf"), page:meta("page")};
    const inFlightSame = Boolean(pending && pendingGen === value.generation);
    const changed = (!cachedData && !inFlightSame) || (cachedData && value.generation !== cachedGen) || (pending && pendingGen !== value.generation);
    active = nextActive;
    const ws = $("main-workspace");
    if (ws) ws.hidden = false;
    const sel = $("report-style");
    if (sel) sel.disabled = false;
    if (changed) {
      revokePics();
      cachedData = null;
      cachedClassic = null;
      classicBuiltKey = "";
      cachedFriendCode = "";
      friendFetched = false;
      clearClassicCache();
      hydrateCareer(nextActive);
    }
  });

  // 仅当用户主动点击「清除本次数据」或「开始新扫码/导入」时清空本地视图！
  window.addEventListener("fgo-server-expired", () => {
    active = null;
    if (cachedData) window.setTimeout(keepLocalControlsAlive, 0);
  });
  window.addEventListener("fgo-user-reset", resetLocalData);
  for (const id of ["clear-session", "start-button"]) {
    $(id)?.addEventListener("click", resetLocalData, true);
  }

  // ---- 全局顶部错误浮动 Toast（解决手机端抓包/繁忙/解析报错在屏幕下方看不见的问题） ----
  let toastTimer = 0, lastToastSig = "";
  function ensureToastHost() {
    let host = $("fgo-toast-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "fgo-toast-host";
      host.className = "fgo-toast-host";
      host.setAttribute("role", "alert");
      host.setAttribute("aria-live", "assertive");
      document.body.append(host);
    }
    return host;
  }
  function showAlertToast(title, message, code, targetId) {
    const sig = `${title}|${message}|${code}`;
    if (!message && !title) return;
    if (sig === lastToastSig && $("fgo-toast-host")?.children.length) return;
    lastToastSig = sig;
    const host = ensureToastHost();
    host.replaceChildren();
    const card = document.createElement("div");
    card.className = "fgo-toast-card";
    const body = document.createElement("div");
    body.className = "fgo-toast-body";
    const h = document.createElement("b");
    h.textContent = title || "操作提示";
    const p = document.createElement("p");
    p.textContent = message || "";
    body.append(h, p);
    if (code) {
      const c = document.createElement("code");
      c.textContent = code;
      body.append(c);
    }
    const acts = document.createElement("div");
    acts.className = "fgo-toast-actions";
    if (targetId) {
      const loc = document.createElement("button");
      loc.type = "button";
      loc.className = "fgo-toast-btn";
      loc.textContent = "定位";
      loc.addEventListener("click", () => {
        $(targetId)?.scrollIntoView?.({behavior: "smooth", block: "center"});
        host.replaceChildren();
      });
      acts.append(loc);
    }
    const cls = document.createElement("button");
    cls.type = "button";
    cls.className = "fgo-toast-close";
    cls.setAttribute("aria-label", "关闭提示");
    cls.textContent = "×";
    cls.addEventListener("click", () => { host.replaceChildren(); lastToastSig = ""; });
    acts.append(cls);
    card.append(body, acts);
    host.append(card);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { host.replaceChildren(); lastToastSig = ""; }, 9000);
  }
  function initErrorToastObserver() {
    const checkBox = () => {
      const box = $("error-box");
      if (box && !box.hidden) {
        const title = $("error-title")?.textContent?.trim() || "这次记录还未完成";
        const msg = $("error-message")?.textContent?.trim() || "";
        const code = $("error-code")?.textContent?.trim() || "";
        if (msg || code) showAlertToast(title, msg, code, "error-box");
      }
      for (const id of ["report-error", "career-note"]) {
        const node = $(id);
        const txt = node && !node.hidden ? node.textContent.trim() : "";
        if (txt) showAlertToast("提示", txt, "", id);
      }
    };
    const obs = new MutationObserver(checkBox);
    for (const id of ["error-box", "error-title", "error-message", "error-code", "report-error", "career-note"]) {
      const node = $(id);
      if (node) obs.observe(node, {attributes: true, attributeFilter: ["hidden"], childList: true, characterData: true, subtree: true});
    }
    for (const id of ["clear-session", "start-button"]) {
      $(id)?.addEventListener("click", () => { $("fgo-toast-host")?.replaceChildren(); lastToastSig = ""; }, true);
    }
  }

  const boot = () => {
    bindControls();
    if (!document.body.classList.contains("mobile-app")) initErrorToastObserver();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
