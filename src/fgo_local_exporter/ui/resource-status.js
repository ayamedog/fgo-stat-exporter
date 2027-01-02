/* 桌面和安卓共用资源状态与版本更新提示；版本检查失败时明确保留旧版，绝不自动下载程序。 */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const busyPhases = new Set(["discovering", "checking", "downloading", "validating", "activating"]);
  const phases = {discovering:"查询最新版本", checking:"校验资源", downloading:"下载更新", validating:"核验完整版本", activating:"启用新资源"};
  const errors = {
    RESOURCE_DOWNLOAD_FAILED:"无法连接公开资源源站，请检查网络或切换线路后重试。",
    RESOURCE_VERSION_CHANGED:"源站在下载期间更新了数据，请重新检查。",
    RESOURCE_FORMAT_UNSUPPORTED:"新版数据格式暂不兼容，需更新应用后重试。",
    RESOURCE_CATALOG_INCOMPLETE:"源站资源清单尚不完整，请稍后重试。",
    RESOURCE_MANIFEST_INVALID:"资源清单未通过校验，请稍后重试。",
    RESOURCE_SIZE_LIMIT:"资源超出当前应用的读取限额。"
  };
  function megabytes(value) { return `${(Math.max(0, value || 0) / 1048576).toFixed(1)} MB`; }
  let switchingSource = false;
  let busySinceMs = 0;
  let pickupVersion = 0, twPickupVersion = 0;

  async function applySourceMode(mode, retry = false) {
    if (switchingSource) return;
    switchingSource = true;
    try {
      const csrf = document.querySelector('meta[name="fgo-csrf"]')?.content || "";
      const res = await fetch("/api/resource-source", {
        method: "POST",
        credentials: "same-origin",
        headers: {"Content-Type": "application/json", "X-FGO-CSRF": csrf},
        body: JSON.stringify({mode, retry}),
      });
      if (res.ok) {
        if (retry) busySinceMs = Date.now();
        const noticeEl = $("desktop-notice");
        if (noticeEl) {
          noticeEl.textContent = mode === "cdn"
            ? (retry ? "已切换为「本站加速 CDN」并重新检查资源更新。" : "已切换为「本站加速 CDN」，公开字典和图片优先走本站，失败后自动尝试上游。")
            : (retry ? "已切换为「原上游线路」并重新检查资源更新。" : "已切换为「原上游线路」。如遇加载偏慢可随时切回本站加速 CDN。");
        }
      }
    } catch (_) {}
    finally { switchingSource = false; }
  }

  function openQuarkDownload(url) {
    const target = (typeof url === "string" && url.startsWith("https://pan.quark.cn/s/"))
      ? url
      : "https://pan.quark.cn/s/e3713a5de104?pwd=PYGB";
    if (window.pywebview?.api?.open_download_url) {
      window.pywebview.api.open_download_url(target).catch(() => {});
      return;
    }
    if (typeof window.fgoNativeOpenDownload === "function") {
      window.fgoNativeOpenDownload(target);
      return;
    }
    if (window.FgoNative?.postMessage) {
      try {
        const numericId = String((Date.now() % 899999999) + 100000000);
        window.FgoNative.postMessage(JSON.stringify({id: numericId, method: "open_download_url", args: [target]}));
        return;
      } catch (_) {}
    }
    window.open(target, "_blank", "noopener,noreferrer");
  }

  async function copyPlainText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  // ---- 自动版本更新提示（仅提供夸克网盘下载与提取码复制，不放 GitHub，不自动下载安装包） ----
  let updateBannerRendered = false;
  function renderClientUpdateBanner(info) {
    if (!info || !info.has_update || !info.latest_version) return;
    const dismissKey = `fgo_dismiss_update_${info.latest_version}`;
    try { if (localStorage.getItem(dismissKey) === "1") return; } catch (_) {}
    if (updateBannerRendered || $("client-update-banner")) return;
    const host = document.querySelector("main.notebook") || document.body;
    if (!host) return;
    updateBannerRendered = true;

    const bar = document.createElement("aside");
    bar.id = "client-update-banner";
    bar.className = "client-update-banner";
    bar.setAttribute("role", "status");

    const textWrap = document.createElement("div");
    textWrap.className = "client-update-copy";
    const title = document.createElement("strong");
    title.textContent = `发现客户端新版本 v${info.latest_version}（当前 v${info.current_version}）`;
    textWrap.append(title);
    if (info.release_notes) {
      const note = document.createElement("p");
      note.textContent = info.release_notes;
      textWrap.append(note);
    }

    const actions = document.createElement("div");
    actions.className = "client-update-actions";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "button primary";
    dlBtn.textContent = `前往夸克网盘下载（提取码 ${info.quark_code || "PYGB"}） ↗`;
    dlBtn.addEventListener("click", () => openQuarkDownload(info.quark_url));

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "button outline";
    copyBtn.textContent = `复制提取码`;
    copyBtn.addEventListener("click", async () => {
      const code = info.quark_code || "PYGB";
      const copied = await copyPlainText(code);
      copyBtn.textContent = copied ? `已复制 ${code}` : `提取码：${code}`;
      window.setTimeout(() => { copyBtn.textContent = "复制提取码"; }, 2400);
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "client-update-close";
    closeBtn.setAttribute("aria-label", "暂不提示此版本");
    closeBtn.textContent = "暂不提示";
    closeBtn.addEventListener("click", () => {
      try { localStorage.setItem(dismissKey, "1"); } catch (_) {}
      bar.remove();
    });

    actions.append(dlBtn, copyBtn, closeBtn);
    bar.append(textWrap, actions);
    host.prepend(bar);
  }

  let updatePollCount = 0;
  async function checkClientUpdateOnce() {
    try {
      const res = await fetch("/api/client-update", {credentials: "same-origin", cache: "no-store"});
      if (!res.ok) return;
      const info = await res.json();
      if (info?.has_update) {
        renderClientUpdateBanner(info);
        return;
      }
      if (!info?.checked && updatePollCount < 2) {
        updatePollCount++;
        window.setTimeout(checkClientUpdateOnce, 3000);
      }
    } catch (_) {}
  }
  window.setTimeout(checkClientUpdateOnce, 1200);

  function ensureSourceControls() {
    if ($("resource-source-bar")) return;
    const target = $("desktop-resources");
    if (!target) return;
    const bar = document.createElement("div");
    bar.id = "resource-source-bar";
    bar.className = "resource-source-bar";
    bar.innerHTML =
      '<span class="resource-source-label">更新线路</span>' +
      '<div class="resource-source-pills" role="group" aria-label="资源更新与缺图下载线路">' +
        '<button id="src-mode-cdn" type="button" class="source-pill" data-mode="cdn" aria-pressed="true">本站加速 CDN（默认）</button>' +
        '<button id="src-mode-default" type="button" class="source-pill" data-mode="default" aria-pressed="false">原上游线路</button>' +
      '</div>';
    target.insertAdjacentElement("beforebegin", bar);
    bar.querySelector("#src-mode-cdn").addEventListener("click", () => applySourceMode("cdn", false));
    bar.querySelector("#src-mode-default").addEventListener("click", () => applySourceMode("default", false));

    const slowBanner = document.createElement("div");
    slowBanner.id = "resource-slow-banner";
    slowBanner.className = "resource-slow-banner";
    slowBanner.hidden = true;
    slowBanner.innerHTML =
      '<span id="resource-slow-text">当前线路响应较慢，建议切换备用线路重试。</span>' +
      '<button id="resource-switch-alt-btn" type="button" class="button primary">一键切换备用线路并重试</button>';
    const progArea = $("desktop-progress-area");
    if (progArea) progArea.insertAdjacentElement("afterend", slowBanner);
    slowBanner.querySelector("#resource-switch-alt-btn").addEventListener("click", () => {
      const targetMode = slowBanner.dataset.altMode === "cdn" ? "cdn" : "default";
      applySourceMode(targetMode, true);
    });
  }

  window.renderResourceStatus = (resource, directory) => {
    const hasMirror = resource.cdn_available === true;
    if (hasMirror) ensureSourceControls();
    const busy = busyPhases.has(resource.phase), failed = resource.phase === "error";
    const checked = resource.last_checked_at > 0;
    const mode = resource.source_mode === "default" ? "default" : "cdn";
    const altMode = mode === "cdn" ? "default" : "cdn";
    const altLabel = altMode === "cdn" ? "本站加速 CDN" : "原上游线路";
    const curLabel = mode === "cdn" ? "本站加速 CDN" : "原上游线路";

    if (busy) {
      if (!busySinceMs) busySinceMs = resource.started_at ? resource.started_at * 1000 : Date.now();
    } else {
      busySinceMs = 0;
    }
    const elapsedSec = busy && busySinceMs ? Math.max(0, (Date.now() - busySinceMs) / 1000) : 0;
    const isSlow = hasMirror && ((busy && elapsedSec >= 10) || failed);
    window.__fgoResourceSlowDefault = isSlow;
    window.__fgoResourceSlowStripText = isSlow ? `${curLabel}较慢 · 点此一键切${altLabel} ›` : "";

    const defBtn = $("src-mode-default"), cdnBtn = $("src-mode-cdn");
    if (defBtn && cdnBtn) {
      cdnBtn.setAttribute("aria-pressed", String(mode === "cdn"));
      defBtn.setAttribute("aria-pressed", String(mode === "default"));
      cdnBtn.classList.toggle("active", mode === "cdn");
      defBtn.classList.toggle("active", mode === "default");
      defBtn.disabled = cdnBtn.disabled = switchingSource;
    }
    const slowBanner = $("resource-slow-banner");
    if (slowBanner) {
      slowBanner.hidden = !isSlow;
      slowBanner.dataset.altMode = altMode;
      const st = $("resource-slow-text");
      if (st) {
        st.textContent = failed
          ? `${curLabel}连接失败，可一键切换为「${altLabel}」重试。`
          : `${curLabel}已等待 ${Math.floor(elapsedSec)} 秒仍较慢，建议一键切换为「${altLabel}」重试。`;
      }
      const swBtn = $("resource-switch-alt-btn");
      if (swBtn) {
        swBtn.disabled = switchingSource;
        swBtn.textContent = `一键切${altLabel}并重试`;
      }
    }
    $("desktop-resource-state").textContent = busy ? "更新检查中" : failed ? "检查未完成" : resource.ready ? "已就绪" : "缺少资源";
    $("desktop-resource-state").dataset.state = busy ? "busy" : failed || !resource.ready ? "error" : "ready";
    $("desktop-dictionary-directory").value = directory || "资源准备后显示保存位置";
    $("desktop-open-dictionary").disabled = !directory;
    const revision = Number(resource.pickup_version) || 0;
    const twRevision = Number(resource.tw_pickup_version) || 0;
    const counts = resource.pickup_counts;
    const pickupLabel = revision ? "v" + revision : "内置版";
    const coverage = counts?.CN && counts?.JP ? `（国服 ${counts.CN} 池，日服 ${counts.JP} 池）` : "";
    $("desktop-dictionary-meta").textContent = `当前字典：${resource.version} · 卡池 UP 索引 ${pickupLabel}${coverage}`;
    if (resource.tw_pickup_status) {
      $("desktop-dictionary-meta").textContent += " · 台服 " + (twRevision ? "v" + twRevision : "内置版");
    }
    if (resource.counter_status) {
      $("desktop-dictionary-meta").textContent += " · 保底分组 " + (resource.counter_version ? "v" + resource.counter_version : "内置版");
    }
    if (twPickupVersion !== twRevision) {
      twPickupVersion = twRevision;
      window.dispatchEvent(new CustomEvent("fgo-tw-pickups-changed", {detail: twRevision}));
    }
    if (pickupVersion !== revision) {
      pickupVersion = revision;
      window.dispatchEvent(new CustomEvent("fgo-pickups-changed", {detail: revision}));
    }
    $("desktop-images-meta").textContent = `已缓存图片 ${resource.public_images} 张 · 助战组件 ${resource.native_images} 张 · ${megabytes(resource.image_bytes)}`;
    let text;
    if (busy) text = resource.phase === "discovering" ? "正在检查从者、礼装、卡池、关卡及名称字典的最新版本…" : `${phases[resource.phase]}：${resource.current_file || "请稍候"}`;
    else if (failed && !hasMirror && resource.error === "RESOURCE_DOWNLOAD_FAILED") text =
      "无法连接公开资源源站，请检查网络后重试。" + (resource.ready ? "现有字典仍可使用。" : "");
    else if (failed) text = `${errors[resource.error] || "更新未完成，请重试。"}（${resource.error}）${resource.ready ? "现有字典仍可使用。" : ""}`;
    else if (checked) text = resource.result === "updated" ? `已启用新版本，本次下载 ${resource.repaired} 个字典文件。新版图片将在生成统计图时按需下载。` : `已检查最新字典，当前为最新版本；${resource.completed} 个文件通过校验，本次修复 ${resource.repaired} 个。`;
    else text = resource.ready ? "本机资源可用；检查更新后，新图片会在出图时按需下载并缓存。" : "正在准备统计资源…";
    if (!busy && resource.tw_pickup_status === "retained") text += " 台服卡池检查失败，沿用本地版本。";
    if (!busy && resource.tw_pickup_status === "updated") text += " 台服卡池和福袋名单已更新。";
    if (!busy && resource.pickup_status === "retained") text += " 卡池 UP 索引检查失败，沿用本地版本。";
    if (!busy && resource.pickup_status === "updated") text += " 卡池 UP 索引已单独更新。";
    if (!busy && resource.pickup_status === "current") text += " 卡池 UP 索引已是最新版本。";
    if (!busy && resource.counter_status === "retained") text += " 保底分组检查失败，沿用本地版本。";
    if (!busy && resource.counter_status === "updated") text += " 保底分组已更新，重新导入或取数后生效。";
    $("desktop-resources").textContent = text;
    $("desktop-progress-area").hidden = !(busy || checked || failed);
    $("desktop-progress-label").textContent = busy ? phases[resource.phase] : failed ? "检查未完成" : "检查完成";
    $("desktop-progress-number").textContent = resource.phase === "discovering" ? "连接源站…" : `${resource.completed} / ${resource.total}`;
    $("desktop-progress").max = Math.max(1, resource.total_bytes || resource.total);
    $("desktop-progress").value = Math.min(resource.total_bytes, resource.checked_bytes + resource.current_bytes);
    $("desktop-progress-detail").textContent = checked ? `已核验 ${megabytes(resource.checked_bytes)}；${new Date(resource.last_checked_at * 1000).toLocaleTimeString()} 完成。已有统计图可点击“重新生成统计图”使用新资源。` : resource.phase === "discovering" ? "每次检查都会实时校验最新字典索引，无需重新扫码。" : `${resource.current_file || "等待检查"} · ${megabytes(resource.checked_bytes + resource.current_bytes)} / ${megabytes(resource.total_bytes)}`;
    $("desktop-prepare").disabled = $("desktop-existing").disabled = busy;
    $("desktop-prepare").textContent = busy ? "正在检查资源更新…" : "检查资源更新";
    return busy;
  };
})();
