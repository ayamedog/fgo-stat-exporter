/* 安卓消息桥 + 现代移动端 App 导航框架（固定顶栏 + 顶部三页签 + 抽屉式资源管理 + 顶部报错提示） */
(() => {
  "use strict";
  const $ = id => document.getElementById(id), pending = new Map();
  let sequence = 0, busy = false, currentTab = "acquire", lastToastSig = "", toastTimer = 0;
  window.fgoNativeGallery = true;

  document.body.classList.add("mobile-app");
  document.body.dataset.mobileTab = currentTab;

  // ---- 1. 顶部固定 App 导航栏 ----
  const appbar = document.createElement("header");
  appbar.className = "m-appbar";
  appbar.innerHTML =
    '<div class="m-brand">' +
      '<span class="m-brand-mark" aria-hidden="true">✦</span>' +
      '<div class="m-brand-text"><span class="m-brand-title">FGO 抓包统计</span><span class="m-brand-sub">安卓本机版 · 本地处理</span></div>' +
    '</div>' +
    '<div class="m-appbar-actions">' +
      '<button id="mobile-res-btn" class="m-pill-btn" type="button" aria-label="打开统计资源管理"><span id="mobile-res-dot" class="m-dot" data-state="busy"></span><span id="mobile-res-label">资源</span></button>' +
      '<button id="mobile-about-btn" class="m-pill-btn" type="button" aria-label="关于与免责声明">说明</button>' +
    '</div>';

  // ---- 2. 顶部三页签分屏切换栏 ----
  const tabbar = document.createElement("nav");
  tabbar.className = "m-tabbar";
  tabbar.setAttribute("role", "tablist");
  tabbar.setAttribute("aria-label", "页面导航");
  const tabButtons = {};
  for (const [key, label] of [["acquire", "获取数据"], ["result", "账号与出图"], ["gacha", "抽卡统计"]]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "m-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(key === currentTab));
    btn.dataset.tab = key;
    btn.innerHTML = `<span>${label}</span><i class="m-tab-badge" aria-hidden="true"></i>`;
    btn.addEventListener("click", () => switchTab(key));
    tabButtons[key] = btn;
    tabbar.append(btn);
  }

  // ---- 3. 后台资源更新时的顶部细条进度提示 ----
  const resStrip = document.createElement("div");
  resStrip.id = "mobile-res-strip";
  resStrip.className = "m-res-strip";
  resStrip.hidden = true;
  resStrip.innerHTML =
    '<span id="mobile-res-strip-text">正在更新统计资源…</span>' +
    '<span id="mobile-res-strip-pct">查看详情 ›</span>' +
    '<div id="mobile-res-strip-bar" class="m-res-strip-bar"></div>';
  resStrip.addEventListener("click", () => openSheet(resSheet));

  // ---- 4. 顶部浮动报错 / 提示 Toast ----
  const toastHost = document.createElement("div");
  toastHost.id = "mobile-toast-host";
  toastHost.className = "m-toast-host";
  toastHost.setAttribute("role", "alert");
  toastHost.setAttribute("aria-live", "assertive");

  document.body.prepend(toastHost);
  document.body.prepend(resStrip);
  document.body.prepend(tabbar);
  document.body.prepend(appbar);

  // ---- 5. 获取数据页顶部：紧凑实时状态栏 ----
  const livePill = document.createElement("div");
  livePill.id = "mobile-live-pill";
  livePill.className = "m-live-pill";
  livePill.hidden = true;
  livePill.innerHTML = '<span id="mobile-live-text"></span><button id="mobile-live-jump" type="button" hidden>查看结果</button>';
  const entryCard = document.querySelector(".entry-card");
  if (entryCard) entryCard.prepend(livePill);
  $("mobile-live-jump")?.addEventListener("click", () => switchTab("result"));

  // ---- 6. 卡池记录空态引导卡片 ----
  const emptyGacha = document.createElement("section");
  emptyGacha.className = "m-empty-gacha";
  emptyGacha.innerHTML =
    '<div class="m-empty-gacha-icon" aria-hidden="true">✦</div>' +
    '<h3>尚未读取账号数据</h3>' +
    '<p>请先通过扫码、密码登录或导入抓包文件获取统计数据，完成后即可在此查看各卡池抽卡记录。</p>' +
    '<button id="mobile-goto-acquire" class="button primary" type="button">前往获取数据</button>';
  const detailCard = $("account-detail-card");
  if (detailCard) detailCard.insertAdjacentElement("afterend", emptyGacha);
  $("mobile-goto-acquire")?.addEventListener("click", () => switchTab("acquire"));

  // ---- 7. 抽屉弹窗工具（资源管理抽屉 + 关于与免责声明抽屉） ----
  function makeSheet(id, title) {
    const backdrop = document.createElement("div");
    backdrop.id = id;
    backdrop.className = "m-sheet-backdrop";
    backdrop.hidden = true;
    const sheet = document.createElement("div");
    sheet.className = "m-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.innerHTML = `<div class="m-sheet-head"><h3>${title}</h3><button class="m-sheet-close" type="button">关闭</button></div><div class="m-sheet-body"></div>`;
    sheet.querySelector(".m-sheet-close").addEventListener("click", () => { backdrop.hidden = true; });
    backdrop.addEventListener("click", event => { if (event.target === backdrop) backdrop.hidden = true; });
    backdrop.append(sheet);
    document.body.append(backdrop);
    return backdrop;
  }
  function openSheet(backdrop) { backdrop.hidden = false; }

  const resSheet = makeSheet("mobile-res-sheet", "统计资源与缓存");
  const statusCard = document.querySelector(".desktop-status");
  if (statusCard) resSheet.querySelector(".m-sheet-body").append(statusCard);

  const aboutSheet = makeSheet("mobile-about-sheet", "关于与免责声明");
  const aboutBody = aboutSheet.querySelector(".m-sheet-body");
  aboutBody.innerHTML =
    '<div class="m-about-block">' +
      '<p><b>非官方个人工具声明</b>：本工具为非官方个人项目，与《Fate/Grand Order》、bilibili（哔哩哔哩）及相关游戏运营方无关联，不属于官方服务。</p>' +
      '<p><b>本机隐私处理</b>：登录与游戏请求直接由本机发往官方接口；原始 JSON 与统计结果仅在本机内存中临时保留（最多 10 分钟），不上传任何账号数据或操作记录。</p>' +
      '<button id="mobile-open-repo-btn" class="button outline m-about-repo" type="button">访问开源仓库（GitHub）↗</button>' +
    '</div>';

  $("mobile-res-btn")?.addEventListener("click", () => openSheet(resSheet));
  $("mobile-about-btn")?.addEventListener("click", () => openSheet(aboutSheet));

  function syncEmptyGacha() {
    const snap = $("snapshot");
    const hasData = Boolean(snap && !snap.hidden);
    emptyGacha.hidden = hasData;
    if (tabButtons.result) tabButtons.result.dataset.ready = String(hasData);
    if (tabButtons.gacha) tabButtons.gacha.dataset.ready = String(hasData);
  }

  function switchTab(tab) {
    currentTab = tab;
    document.body.dataset.mobileTab = tab;
    for (const [key, btn] of Object.entries(tabButtons)) {
      btn.setAttribute("aria-selected", String(key === tab));
    }
    syncEmptyGacha();
    if (tab === "gacha") {
      $("ws-tab-draws")?.click();
    } else if (tab === "result") {
      $("ws-tab-poster")?.click();
    }
    window.scrollTo({top: 0, behavior: "auto"});
  }

  function showToast(title, message, code = "", {info = false, jumpTab = ""} = {}) {
    if (!message && !title) return;
    const sig = `${title}|${message}|${code}|${info}`;
    if (sig === lastToastSig && toastHost.children.length) return;
    lastToastSig = sig;
    toastHost.replaceChildren();
    const card = document.createElement("div");
    card.className = "m-toast" + (info ? " is-info" : "");
    const body = document.createElement("div");
    body.className = "m-toast-body";
    if (title) { const b = document.createElement("b"); b.textContent = title; body.append(b); }
    if (message) { const p = document.createElement("p"); p.textContent = message; body.append(p); }
    if (code) { const c = document.createElement("code"); c.textContent = code; body.append(c); }
    const actions = document.createElement("div");
    actions.className = "m-toast-actions";
    if (jumpTab && jumpTab !== currentTab) {
      const jb = document.createElement("button");
      jb.type = "button"; jb.className = "m-toast-btn"; jb.textContent = "查看";
      jb.addEventListener("click", () => { switchTab(jumpTab); toastHost.replaceChildren(); lastToastSig = ""; });
      actions.append(jb);
    }
    const cls = document.createElement("button");
    cls.type = "button"; cls.className = "m-toast-close"; cls.setAttribute("aria-label", "关闭提示"); cls.textContent = "×";
    cls.addEventListener("click", () => { toastHost.replaceChildren(); lastToastSig = ""; });
    actions.append(cls);
    card.append(body, actions);
    toastHost.append(card);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toastHost.replaceChildren(); lastToastSig = ""; }, info ? 4500 : 9000);
  }

  // ---- 8. 监听 app.js DOM 状态：自动切页、同步获取页状态栏、即时弹错 ----
  let wasReady = false;
  function syncFromAppDom() {
    const snap = $("snapshot");
    const ready = Boolean(snap && !snap.hidden);
    const errBox = $("error-box");
    const hasErr = Boolean(errBox && !errBox.hidden);
    const statusText = $("status-message")?.textContent?.trim() || "";
    const tagText = $("live-tag")?.textContent?.trim() || "";

    syncEmptyGacha();

    if (ready && !wasReady) {
      wasReady = true;
      livePill.hidden = false;
      livePill.className = "m-live-pill is-done";
      $("mobile-live-text").textContent = "数据已读取完成，可查看账号与统计图。";
      $("mobile-live-jump").hidden = false;
      if (currentTab === "acquire") switchTab("result");
    } else if (!ready) {
      wasReady = false;
      if (hasErr) {
        livePill.hidden = false;
        livePill.className = "m-live-pill is-error";
        $("mobile-live-text").textContent = $("error-message")?.textContent?.trim() || "本次操作未完成";
        $("mobile-live-jump").hidden = false;
      } else if (tagText && tagText !== "等待数据") {
        livePill.hidden = false;
        livePill.className = "m-live-pill";
        $("mobile-live-text").textContent = statusText || tagText;
        $("mobile-live-jump").hidden = true;
      } else {
        livePill.hidden = true;
      }
    }

    if (hasErr) {
      const title = $("error-title")?.textContent?.trim() || "这次记录还未完成";
      const msg = $("error-message")?.textContent?.trim() || "";
      const code = $("error-code")?.textContent?.trim() || "";
      if (msg || code) showToast(title, msg, code, {jumpTab: "result"});
    }
    const repErr = $("report-error");
    if (repErr && !repErr.hidden && repErr.textContent.trim()) {
      showToast("生成统计图提示", repErr.textContent.trim(), "", {jumpTab: "result"});
    }
  }

  const domObserver = new MutationObserver(syncFromAppDom);
  for (const id of ["snapshot", "account-detail-card", "error-box", "error-title", "error-message", "error-code", "status-message", "live-tag", "report-error"]) {
    const node = $(id);
    if (node) domObserver.observe(node, {attributes: true, attributeFilter: ["hidden"], childList: true, characterData: true, subtree: true});
  }
  syncFromAppDom();

  // ---- 9. 安卓原生消息桥（完整保留原有协议与相册保存能力） ----
  if (window.FgoNative) {
    window.FgoNative.onmessage = event => {
      const value = JSON.parse(event.data), task = pending.get(value.id);
      if (!task) return;
      pending.delete(value.id);
      const messages = {
        PHOTO_PERMISSION_DENIED: "未获得保存相册所需的存储权限，请再次保存并授权。",
        PHOTO_SAVE_FAILED: "图片未能保存到相册，请检查可用空间和相册权限。",
        SAVE_EXPIRED: "本次图片已过期，请重新生成后保存。",
        BROWSER_UNAVAILABLE: "无法打开系统浏览器，请先安装或启用浏览器。"
      };
      value.ok ? task.resolve(value) : task.reject(new Error(messages[value.error] || value.message || `操作未完成（${value.error}）`));
    };
  }
  function command(method, args = []) {
    if (!window.FgoNative) return Promise.reject(new Error("非安卓原生环境"));
    return new Promise((resolve, reject) => {
      const id = String(++sequence);
      pending.set(id, {resolve, reject});
      window.FgoNative.postMessage(JSON.stringify({id, method, args}));
    });
  }
  function notice(text, {toast = false} = {}) {
    const el = $("desktop-notice");
    if (el) el.textContent = text;
    if (toast && text) showToast("提示", text, "", {info: true});
  }

  function syncResourceIndicator() {
    const badge = $("desktop-resource-state");
    const state = badge?.dataset?.state || "busy";
    const dot = $("mobile-res-dot");
    if (dot) dot.dataset.state = state;
    const progArea = $("desktop-progress-area");
    const prog = $("desktop-progress");
    const isUpdating = state === "busy" && progArea && !progArea.hidden;
    resStrip.hidden = !isUpdating;
    document.body.classList.toggle("has-res-strip", Boolean(isUpdating));
    if (isUpdating) {
      const lbl = $("desktop-progress-label")?.textContent?.trim() || "正在更新统计资源";
      const num = $("desktop-progress-number")?.textContent?.trim() || "";
      if (window.__fgoResourceSlowDefault) {
        $("mobile-res-strip-text").textContent = window.__fgoResourceSlowStripText || "当前线路较慢 · 点此一键切换线路 ›";
      } else {
        $("mobile-res-strip-text").textContent = num ? `${lbl} (${num})` : lbl;
      }
      const pct = prog && prog.max > 0 ? Math.min(100, Math.round((prog.value / prog.max) * 100)) : 0;
      $("mobile-res-strip-pct").textContent = pct > 0 ? `${pct}%` : "详情 ›";
      $("mobile-res-strip-bar").style.width = `${pct}%`;
    }
  }

  const openRepo = async event => {
    event?.preventDefault();
    try { await command("open_repository"); }
    catch (error) { notice(error.message, {toast: true}); }
  };
  $("source-repository")?.addEventListener("click", openRepo);
  $("mobile-open-repo-btn")?.addEventListener("click", openRepo);
  window.fgoNativeOpenDownload = async url => {
    try { await command("open_download_url", [url]); }
    catch (error) { notice(error.message, {toast: true}); }
  };

  async function refresh() {
    if (busy || !window.FgoNative) return;
    busy = true;
    try {
      const value = await command("status");
      window.renderResourceStatus(value.resources, value.dictionary_directory);
      syncResourceIndicator();
    } catch (error) { notice(error.message); }
    finally { busy = false; }
  }

  for (const id of ["desktop-existing", "desktop-open-dictionary", "desktop-open-folder"]) {
    const node = $(id);
    if (node) node.hidden = true;
  }
  $("desktop-prepare")?.addEventListener("click", async () => {
    notice("已开始查询上游资源版本，进度和结果会显示在下方。");
    try { await command("prepare_resources"); await refresh(); }
    catch (error) { notice(error.message, {toast: true}); }
  });
  $("download-json")?.addEventListener("click", async event => {
    event.preventDefault();
    try {
      const result = await command("save_json");
      notice(result.saved ? "原始 JSON 已保存到所选位置。" : "已取消保存。", {toast: true});
    } catch (error) { notice(error.message, {toast: true}); }
  });
  window.fgoDesktopSave = async (dataUrl, name, version) => {
    const result = await command("save_image", [dataUrl, name, version]);
    notice(result.saved ? "统计图片已保存到系统相册的“FGO抓包统计”中。" : "图片尚未保存，仍可在本页查看。", {toast: true});
  };
  window.fgoDesktopSavePoster = async (dataUrl, name) => {
    const result = await command("save_poster", [dataUrl, name]);
    notice(result.saved ? "统计长图已保存到系统相册的“FGO抓包统计”中。" : "图片尚未保存，仍可在本页查看。", {toast: true});
    return result;
  };
  if (window.FgoNative) {
    command("connect", [document.querySelector('meta[name="fgo-csrf"]').content])
      .then(() => { refresh(); window.setInterval(refresh, 1200); })
      .catch(error => notice(error.message, {toast: true}));
  }
})();
