"use strict";
// 纯 Canvas 2D 1:1 复刻原版「经典统计图」(STYLE C · SCRAPBOOK / V3)
// - 彻底移除 html-to-image / 隐藏 iframe / PNG->Base64 往返转码，实现 30~80ms 秒切
// - 底部冠位助战与普通/活动助战直接贴入原版 FGOReportView.support() 原生游戏风 Canvas（像素级一致）
(() => {
  const DESIGN_W = 1200;
  const PAD_TOP = 38;
  const PAD_X = 26;
  const PAD_BOTTOM = 41;
  const SHEET_X = PAD_X;
  const SHEET_Y = PAD_TOP;
  const SHEET_W = DESIGN_W - PAD_X * 2; // 1148
  const SHEET_BORDER = 7;
  const SHEET_PAD_X = 39;
  const SHEET_PAD_TOP = 45;
  const SHEET_PAD_BOTTOM = 26;
  const CX = SHEET_X + SHEET_BORDER + SHEET_PAD_X; // 72
  const CW = SHEET_W - SHEET_BORDER * 2 - SHEET_PAD_X * 2; // 1056

  const FONT_SANS = '"FgoGame","Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif';
  const FONT_NUM = '"Liberation Sans","Arial","FgoGame",sans-serif';

  const INK = "#20465f";
  const MUTED = "#58758a";
  const BLUE = "#2e7fb4";
  const LINE = "#d2e8f2";

  const RING_COLORS = [
    "#378db8", "#4aa6c7", "#71c8cf", "#7bb3cf", "#4679a6",
    "#7e9dcc", "#b4a9d6", "#96c9c3", "#bedbae", "#bbc9d0",
  ];
  const RARITY_COLORS = ["#438fb6", "#60a6c5", "#79b7ce", "#99cadb", "#b7dce5", "#c8e7ed"];
  const CLASS_IDS = {
    saber: 1, archer: 2, lancer: 3, rider: 4, caster: 5,
    assassin: 6, berserker: 7, extra1: 1004, extra2: 1005, all: 1001, extra: 1002,
  };

  function metricVal(report, key) {
    const m = report && report[key];
    return m && (m.state === "ready" || m.state === "partial") ? m.value : null;
  }

  function fmtNum(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("en-US");
  }

  function fmtTs(ts, tz, mode) {
    if (!ts) return "未提供";
    try {
      const d = new Date(Number(ts) * 1000);
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: tz || "Asia/Shanghai",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hour12: false,
      }).formatToParts(d);
      const map = {};
      for (const p of parts) map[p.type] = p.value;
      const hh = map.hour === "24" ? "00" : map.hour;
      if (mode === "ymdh") return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}`;
      if (mode === "ymd") return `${map.year}.${map.month}.${map.day}`;
      return `${map.month}.${map.day}`;
    } catch (_) {
      return "未提供";
    }
  }

  function roundRectPath(c, x, y, w, h, r) {
    const rr = Array.isArray(r) ? r : [r, r, r, r];
    const [tl, tr, br, bl] = rr.map(v => Math.max(0, Math.min(v, w / 2, h / 2)));
    c.beginPath();
    c.moveTo(x + tl, y);
    c.lineTo(x + w - tr, y);
    c.quadraticCurveTo(x + w, y, x + w, y + tr);
    c.lineTo(x + w, y + h - br);
    c.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
    c.lineTo(x + bl, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - bl);
    c.lineTo(x, y + tl);
    c.quadraticCurveTo(x, y, x + tl, y);
    c.closePath();
  }

  function fillRoundRect(c, x, y, w, h, r, fill, stroke, lw = 1) {
    roundRectPath(c, x, y, w, h, r);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
  }

  function drawDiagStripes(c, x, y, w, h, color, step = 9, thick = 4, alpha = 1) {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.globalAlpha = alpha;
    c.strokeStyle = color;
    c.lineWidth = thick;
    for (let d = -h; d < w + h; d += step) {
      c.beginPath();
      c.moveTo(x + d, y);
      c.lineTo(x + d + h, y + h);
      c.stroke();
    }
    c.restore();
  }

  function drawTape(c, cx, cy, w, h, deg, fill, borderColor, borderW = 0) {
    c.save();
    c.translate(cx, cy);
    c.rotate(deg * Math.PI / 180);
    const hw = w / 2, hh = h / 2;
    const skew = w * 0.04;
    c.beginPath();
    c.moveTo(-hw + skew, -hh);
    c.lineTo(hw, -hh);
    c.lineTo(hw - skew, hh);
    c.lineTo(-hw, hh);
    c.closePath();
    if (borderW > 0 && borderColor) {
      c.lineJoin = "miter";
      c.strokeStyle = borderColor;
      c.lineWidth = borderW * 2;
      c.stroke();
    }
    c.fillStyle = fill;
    c.fill();
    c.restore();
  }

  function drawStarText(c, ch, x, y, size, color, deg = 0, strokeWhite = 0) {
    c.save();
    c.translate(x, y);
    if (deg) c.rotate(deg * Math.PI / 180);
    c.font = `700 ${size}px Arial,sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    if (strokeWhite > 0) {
      c.strokeStyle = "#ffffff";
      c.lineWidth = strokeWhite * 2;
      c.lineJoin = "round";
      c.strokeText(ch, 0, 0);
    }
    c.fillStyle = color;
    c.fillText(ch, 0, 0);
    c.restore();
  }

  function drawCover(c, img, x, y, w, h, focusY = 0.5) {
    if (!img || !img.width || !img.height) return;
    const ir = img.width / img.height;
    const br = w / h;
    let sx = 0, sy = 0, sw = img.width, sh = img.height;
    if (ir > br) {
      sw = img.height * br;
      sx = (img.width - sw) * 0.5;
    } else {
      sh = img.width / br;
      sy = (img.height - sh) * focusY;
    }
    c.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }

  function drawContain(c, img, x, y, w, h) {
    if (!img || !img.width || !img.height) return;
    const s = Math.min(w / img.width, h / img.height);
    const dw = img.width * s, dh = img.height * s;
    c.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  function wrapLines(c, text, maxW, maxLines = 3) {
    const raw = String(text ?? "").replace(/\r\n/g, "\n");
    const paras = raw.split("\n");
    const out = [];
    for (const para of paras) {
      if (!para) { out.push(""); continue; }
      let line = "";
      for (const ch of Array.from(para)) {
        const next = line + ch;
        if (line && c.measureText(next).width > maxW) {
          out.push(line);
          line = ch;
          if (out.length >= maxLines) break;
        } else {
          line = next;
        }
      }
      if (out.length < maxLines && line) out.push(line);
      if (out.length >= maxLines) break;
    }
    if (out.length > maxLines) out.length = maxLines;
    // If truncated on last line, add ellipsis only if clearly overflowing
    return out.length ? out : [""];
  }

  function truncateOneLine(c, text, maxW) {
    const str = String(text ?? "").replace(/\s+/g, " ").trim();
    if (c.measureText(str).width <= maxW) return str;
    const chars = Array.from(str);
    let out = "";
    for (const ch of chars) {
      if (c.measureText(out + ch + "…").width > maxW) break;
      out += ch;
    }
    return out + "…";
  }

  function drawMissingBox(c, x, y, w, h, msg = "未提供 · 等待对应数据") {
    fillRoundRect(c, x, y, w, h, 5, "#edf7fc");
    c.save();
    c.fillStyle = MUTED;
    c.font = `500 20px ${FONT_SANS}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(msg, x + w / 2, y + h / 2);
    c.restore();
    return y + h;
  }

  function drawImageMissing(c, x, y, w, h) {
    c.save();
    c.fillStyle = "#ecf6fa";
    c.fillRect(x, y, w, h);
    c.strokeStyle = "#c3dce7";
    c.lineWidth = 1;
    c.setLineDash([4, 3]);
    c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    c.setLineDash([]);
    c.fillStyle = "#7d9ead";
    c.font = `500 13px ${FONT_SANS}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("未提供", x + w / 2, y + h / 2 - 9);
    c.fillText("图片", x + w / 2, y + h / 2 + 9);
    c.restore();
  }

  function drawPartialBadge(c, x, y, text) {
    c.save();
    c.font = `500 13px ${FONT_SANS}`;
    const tw = c.measureText(text).width;
    const bw = tw + 20, bh = 26;
    c.fillStyle = "#fff5d4";
    c.fillRect(x, y, bw, bh);
    c.fillStyle = "#927540";
    c.textAlign = "left";
    c.textBaseline = "middle";
    c.fillText(text, x + 10, y + bh / 2);
    c.restore();
    return y + bh + 8;
  }

  function drawSectionHead(c, y, indexStr, title, en) {
    const h = 38;
    const cy = y + h / 2;
    // Rotated index box
    c.save();
    c.translate(CX + 16.5, cy);
    c.rotate(-6 * Math.PI / 180);
    c.fillStyle = "#b1e2e8";
    c.fillRect(-13.5, -12.5, 33, 31);
    fillRoundRect(c, -16.5, -15.5, 33, 31, 2, "#378bb5");
    c.fillStyle = "#ffffff";
    c.font = `700 14px ${FONT_NUM}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(indexStr, 0, 1);
    c.restore();

    // Title with pale yellow highlight stripe behind bottom
    c.save();
    c.font = `800 29px ${FONT_SANS}`;
    const tw = c.measureText(title).width;
    const tx = CX + 47;
    c.save();
    c.translate(tx + tw / 2, y + h - 8);
    c.rotate(-1 * Math.PI / 180);
    c.fillStyle = "#fff0bd";
    c.fillRect(-tw / 2 + 2, -5, tw + 2, 10);
    c.restore();
    c.fillStyle = INK;
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.fillText(title, tx, y + 31);

    // En label
    c.font = `700 12px ${FONT_NUM}`;
    c.fillStyle = "#86a5b9";
    const ex = tx + tw + 18;
    c.fillText(en, ex, y + 30);
    const ew = c.measureText(en).width;

    // Dashed horizontal rule to right edge
    const lx = ex + ew + 14;
    const rx = CX + CW;
    if (rx > lx + 12) {
      c.strokeStyle = "#b8deec";
      c.lineWidth = 2;
      c.setLineDash([6, 5]);
      c.beginPath();
      c.moveTo(lx, cy);
      c.lineTo(rx, cy);
      c.stroke();
      c.setLineDash([]);
    }
    c.restore();
    return y + h + 18;
  }

  function renderClassicLayout(c, report, opts, measureOnly) {
    const getImg = opts.getImage || (() => null);
    const supportState = opts.supportState || null; // { panels: [{title, canvas}], notes: [], loading: bool, progressText: string }
    const showSupport = Boolean(opts.showSupport && (report.supports !== null || report.grand_supports !== null));
    const isJP = report?.metadata?.region === "JP", isTW = report?.metadata?.region === "TW";
    const tz = report?.metadata?.timezone || (isTW ? "Asia/Taipei" : isJP ? "Asia/Tokyo" : "Asia/Shanghai");
    const year = report?.metadata?.selected_year || new Date().getFullYear();

    // Start Y inside sheet
    let y = SHEET_Y + SHEET_BORDER + SHEET_PAD_TOP;

    // ---- Top line ----
    if (!measureOnly) {
      c.save();
      c.font = `700 16px ${FONT_NUM}`;
      c.fillStyle = BLUE;
      c.textAlign = "left";
      c.textBaseline = "middle";
      c.fillText("FATE / GRAND ORDER · ACCOUNT REPORT", CX, y + 16);

      // Badge on right
      const badgeTxt = "ACCOUNT · 统计快照";
      c.font = `700 16px ${FONT_SANS}`;
      const bw = c.measureText(badgeTxt).width + 28;
      const bx = CX + CW - 43 - bw;
      c.save();
      c.translate(bx + bw / 2, y + 16);
      c.rotate(2 * Math.PI / 180);
      c.fillStyle = "#fff1b9";
      c.fillRect(-bw / 2, -15, bw, 30);
      c.fillStyle = "#77591e";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(badgeTxt, 0, 1);
      c.restore();
      c.restore();
    }
    y += 32 + 15;

    // ---- Masthead ----
    const mastH = 124;
    if (!measureOnly) {
      c.save();
      const title = "FGO 抓包统计";
      c.font = `800 61px ${FONT_SANS}`;
      const tw = c.measureText(title).width;
      // Cyan highlighter bar behind title bottom
      c.save();
      c.translate(CX + (tw - 8) / 2, y + 69);
      c.rotate(-1 * Math.PI / 180);
      c.fillStyle = "#9fe5e5";
      c.fillRect(-(tw - 8) / 2, -7.5, tw - 8, 15);
      c.restore();

      c.fillStyle = INK;
      c.textAlign = "left";
      c.textBaseline = "alphabetic";
      c.fillText(title, CX, y + 70);

      c.font = `500 18px ${FONT_SANS}`;
      c.fillStyle = MUTED;
      c.fillText("基于当前账号数据生成的统计快照。", CX, y + 106);

      // Archive stamp (right)
      const scx = CX + CW - 62;
      const scy = y + 62;
      c.save();
      c.translate(scx, scy);
      c.rotate(13 * Math.PI / 180);
      c.beginPath();
      c.arc(0, 0, 62, 0, Math.PI * 2);
      c.fillStyle = "#f5fcfd";
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = "#86c2d4";
      c.stroke();

      c.beginPath();
      c.arc(0, 0, 54, 0, Math.PI * 2);
      c.lineWidth = 2;
      c.strokeStyle = "#a1ccd9";
      c.setLineDash([4, 3]);
      c.stroke();
      c.setLineDash([]);

      c.fillStyle = "#629cb6";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `700 10px ${FONT_NUM}`;
      c.fillText(isTW ? "FGO TW STATS" : isJP ? "FGO JP STATS" : "FGO CN STATS", 0, -27);
      c.font = `800 38px ${FONT_NUM}`;
      c.fillText(String(year), 0, 2);
      c.font = `700 10px ${FONT_NUM}`;
      c.fillText("ACCOUNT DATA", 0, 29);
      c.restore();
      c.restore();
    }
    y += mastH + 28;

    // ---- Profile ----
    const acc = metricVal(report, "account");
    if (report.account?.state === "partial") {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
      else y += 34;
    }
    if (!acc) {
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120);
      else y += 120;
    } else {
      const mName = acc.master_name || "昵称未提供";
      const regName = isTW ? "台服" : isJP ? "日服" : "国服";
      const friend = acc.friend_code || "";
      c.save();
      c.font = `800 25px ${FONT_SANS}`;
      const nameLines = wrapLines(c, mName, 224, 3);
      c.restore();
      const idH = nameLines.length * 35 + (friend ? 54 : 30);
      const profH = Math.max(122, idH + 42);
      if (!measureOnly) {
        fillRoundRect(c, CX, y, CW, profH, 9, "#eaf6fc", "#c3e3ef", 2);
        // Right diagonal stripe strip
        c.save();
        roundRectPath(c, CX + 1, y + 1, CW - 2, profH - 2, 8);
        c.clip();
        drawDiagStripes(c, CX + CW - 11, y, 11, profH, "#8bd4dc", 9, 4, 1);
        c.restore();

        // Avatar circle
        const ax = CX + 22 + 39;
        const ay = y + profH / 2;
        c.save();
        c.beginPath();
        c.arc(ax, ay, 39, 0, Math.PI * 2);
        c.fillStyle = "#fffbee";
        c.fill();
        c.lineWidth = 4;
        c.strokeStyle = "#3f9fbb";
        c.stroke();
        c.beginPath();
        c.arc(ax, ay, 34, 0, Math.PI * 2);
        c.lineWidth = 1.5;
        c.strokeStyle = "#9ad0e0";
        c.stroke();
        c.fillStyle = BLUE;
        c.font = `700 39px ${FONT_NUM}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("M", ax, ay + 2);
        drawStarText(c, "✦", ax + 31, ay + 31, 24, "#eeb637", 0, 2);
        c.restore();

        // Identity column
        const ix = CX + 22 + 78 + 18;
        let iy = y + (profH - idH) / 2;
        c.save();
        c.font = `800 25px ${FONT_SANS}`;
        c.fillStyle = INK;
        c.textAlign = "left";
        c.textBaseline = "top";
        let lastW = 0;
        nameLines.forEach((ln, idx) => {
          c.fillText(ln, ix, iy + idx * 35);
          if (idx === nameLines.length - 1) lastW = c.measureText(ln).width;
        });
        // Region badge after last line
        const rbx = Math.min(ix + lastW + 9, ix + 240);
        const rby = iy + (nameLines.length - 1) * 35 + 6;
        fillRoundRect(c, rbx, rby, 42, 22, 3, "#ffffff", "#b5d8e7", 1);
        c.fillStyle = BLUE;
        c.font = `700 14px ${FONT_SANS}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(regName, rbx + 21, rby + 11);

        const subY = iy + nameLines.length * 35 + 4;
        c.textAlign = "left";
        c.textBaseline = "top";
        if (friend) {
          c.fillStyle = "#6d8fa3";
          c.font = `500 13px ${FONT_SANS}`;
          c.fillText("好友 ID", ix, subY + 2);
          const grouped = friend.replace(/(.{3})(?=.)/g, "$1,");
          c.fillStyle = "#337ba2";
          c.font = `800 ${friend.length > 12 ? 17 : 23}px ${FONT_NUM}`;
          c.fillText(grouped, ix, subY + 20);
        } else {
          c.fillStyle = MUTED;
          c.font = `500 18px ${FONT_SANS}`;
          c.fillText("账号已隐藏 · 个人统计快照", ix, subY + 2);
        }
        c.restore();

        // 4 stats columns on right
        const sx0 = ix + 280 + 18;
        const cols = [
          { w: 136, label: "启程之日", val: acc.created_day || "—", isDate: true },
          { w: 132, label: "成为御主", val: fmtNum(acc.tenure_days), unit: "天" },
          { w: 132, label: "累计登录", val: fmtNum(acc.total_login_days), unit: "天" },
          { w: 132, label: "连续登录", val: fmtNum(acc.consecutive_login_days), unit: "天" },
        ];
        let sx = sx0;
        const statTop = y + (profH - 68) / 2;
        c.save();
        cols.forEach((col, i) => {
          if (i > 0) {
            c.fillStyle = "#cee2ec";
            c.fillRect(sx, y + (profH - 52) / 2, 1, 52);
            sx += 13;
          }
          c.textAlign = "left";
          c.textBaseline = "top";
          c.fillStyle = MUTED;
          c.font = `500 15px ${FONT_SANS}`;
          c.fillText(col.label, sx, statTop);
          c.fillStyle = INK;
          if (col.isDate) {
            c.font = `800 21px ${FONT_NUM}`;
            c.fillText(col.val, sx, statTop + 32);
          } else {
            c.font = `800 31px ${FONT_NUM}`;
            c.fillText(col.val, sx, statTop + 26);
            const vw = c.measureText(col.val).width;
            c.font = `500 15px ${FONT_SANS}`;
            c.fillText(col.unit, sx + vw + 4, statTop + 40);
          }
          sx += col.w + 12;
        });
        c.restore();
      }
      y += profH;
    }
    y += 30;

    // ---- Hero ----
    const colVal = metricVal(report, "collection") || {};
    const bondVal = metricVal(report, "bond") || {};
    const favVal = metricVal(report, "favorites") || [];
    const heroPartial = ["collection", "bond", "favorites"].some(k => report[k]?.state === "partial");
    if (heroPartial) {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "顶部统计 · 部分数据，数量仅含可识别记录");
      else y += 34;
    }
    const heroH = 492;
    if (!measureOnly) {
      const hy = y + 9;
      const leftW = CW - 346 - 30; // 680
      // Tagline
      c.save();
      c.save();
      c.translate(CX + 62, hy + 21);
      c.rotate(-2 * Math.PI / 180);
      c.fillStyle = "#ffe694";
      c.fillRect(-62, -11, 124, 22);
      c.fillStyle = "#7e6229";
      c.font = `700 11px ${FONT_NUM}`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("ACCOUNT / 01", 0, 1);
      c.restore();
      c.fillStyle = "#6996b2";
      c.font = `700 11px ${FONT_NUM}`;
      c.textAlign = "left";
      c.textBaseline = "middle";
      c.fillText(isTW ? "FGO TW STATISTICS" : isJP ? "FGO JP STATISTICS" : "FGO CN STATISTICS", CX + 136, hy + 21);

      // Headline
      c.fillStyle = INK;
      c.font = `800 34px ${FONT_SANS}`;
      c.textBaseline = "top";
      c.fillText("账号数据概览", CX, hy + 46);

      // 3 highlight rows
      const hlItems = [
        [report.collection?.state === "partial" ? "已映射契约英灵" : "已契约英灵", fmtNum(colVal.owned_types), "位，汇聚于此"],
        [report.bond?.state === "partial" ? "已识别羁绊礼装" : "羁绊的见证", fmtNum(bondVal.currently_held_bond_ces), "张礼装，珍藏至今"],
        [report.bond?.state === "partial" ? "已识别羁绊 15" : "羁绊达到 15", fmtNum(bondVal.bond_15_servants), "位，无可替代"],
      ];
      let hly = hy + 114;
      for (const [lb, nv, sf] of hlItems) {
        fillRoundRect(c, CX, hly, leftW, 66, [0, 12, 12, 0], "#e9f4fb", "#d6ebf5", 1);
        c.fillStyle = "#6bcdd5";
        c.fillRect(CX, hly + 13, 5, 40);
        c.textBaseline = "middle";
        c.fillStyle = MUTED;
        c.font = `500 20px ${FONT_SANS}`;
        c.fillText(lb, CX + 19, hly + 34);
        c.fillStyle = "#df7673";
        c.font = `800 37px ${FONT_NUM}`;
        const nx = CX + 19 + 132;
        c.fillText(nv, nx, hly + 33);
        const nw = c.measureText(nv).width;
        c.fillStyle = "#4b6d83";
        c.font = `500 18px ${FONT_SANS}`;
        c.fillText(sf, nx + nw + 10, hly + 36);
        hly += 66 + 12;
      }

      // Favorite pills (2 columns)
      const fy = hly + 10;
      if (!favVal.length) {
        drawMissingBox(c, CX, fy, leftW, 126);
      } else {
        const fw = (leftW - 14) / 2;
        favVal.slice(0, 2).forEach((s, idx) => {
          const fx = CX + idx * (fw + 14);
          fillRoundRect(c, fx, fy, fw, 126, 6, "#f7fcfd", "#c9e4ec", 2);
          // Mini cyan tape top-right
          drawTape(c, fx + fw - 35, fy + 1, 51, 17, 7, "rgba(189,233,236,0.72)");
          const img = getImg(`status-${s.servant_id}.png`);
          if (img) drawContain(c, img, fx + 3, fy + 6, 94, 112);
          else drawImageMissing(c, fx + 8, fy + 10, 84, 104);

          const tx = fx + 100;
          const maxTw = fw - 110;
          const role = (s.roles || []).includes("push") ? "单推从者" : "中意从者";
          const sname = s.name || `从者 #${s.servant_id}`;
          c.textAlign = "left";
          c.textBaseline = "top";
          c.fillStyle = "#7893a5";
          c.font = `500 13px ${FONT_SANS}`;
          c.fillText(role, tx, fy + 15);
          c.fillStyle = INK;
          c.font = `800 14px ${FONT_SANS}`;
          c.fillText(truncateOneLine(c, sname, maxTw), tx, fy + 36);

          // Meta line 1: Lv. X · 宝具 Y
          c.font = `500 13px ${FONT_SANS}`;
          let mx = tx;
          const m1y = fy + 66;
          c.fillStyle = MUTED; c.fillText("Lv. ", mx, m1y); mx += c.measureText("Lv. ").width;
          c.fillStyle = BLUE; c.font = `800 13px ${FONT_NUM}`; c.fillText(fmtNum(s.level), mx, m1y); mx += c.measureText(fmtNum(s.level)).width;
          c.fillStyle = MUTED; c.font = `500 13px ${FONT_SANS}`; c.fillText(" · 宝具 ", mx, m1y); mx += c.measureText(" · 宝具 ").width;
          c.fillStyle = BLUE; c.font = `800 13px ${FONT_NUM}`; c.fillText(fmtNum(s.np_level), mx, m1y);

          // Meta line 2: 羁绊 X / Y
          mx = tx;
          const m2y = fy + 90;
          c.fillStyle = MUTED; c.font = `500 13px ${FONT_SANS}`; c.fillText("羁绊 ", mx, m2y); mx += c.measureText("羁绊 ").width;
          c.fillStyle = BLUE; c.font = `800 13px ${FONT_NUM}`; c.fillText(fmtNum(s.bond_level), mx, m2y); mx += c.measureText(fmtNum(s.bond_level)).width;
          c.fillStyle = MUTED; c.font = `500 13px ${FONT_SANS}`; c.fillText(` / ${fmtNum(s.bond_cap)}`, mx, m2y);
        });
      }

      // Polaroid card on right
      const px = CX + leftW + 30;
      const py = hy + 17;
      const pw = 337;
      const ph = 452;
      const selected = favVal.find(s => (s.roles || []).includes("push")) || favVal[0] || null;
      c.save();
      c.translate(px + pw / 2, py + ph / 2);
      // Cyan backing card rotated -3.6deg
      c.save();
      c.rotate(-3.6 * Math.PI / 180);
      c.fillStyle = "#c6edf1";
      c.strokeStyle = "#ffffff";
      c.lineWidth = 2;
      c.fillRect(-pw / 2 + 9, -ph / 2 + 8, pw + 4, ph + 1);
      c.strokeRect(-pw / 2 + 9, -ph / 2 + 8, pw + 4, ph + 1);
      c.restore();

      // Main polaroid rotated 2.4deg
      c.rotate(2.4 * Math.PI / 180);
      c.save();
      c.shadowColor = "rgba(49,91,121,0.14)";
      c.shadowBlur = 15;
      c.shadowOffsetY = 5;
      c.fillStyle = "#ffffff";
      c.fillRect(-pw / 2, -ph / 2, pw, ph);
      c.restore();
      c.strokeStyle = "#97c9de";
      c.lineWidth = 2;
      c.strokeRect(-pw / 2, -ph / 2, pw, ph);

      // Top yellow tape
      drawTape(c, -pw / 2 + 163, -ph / 2, 118, 31, -11, "rgba(255,221,101,0.86)");

      // Photo frame
      const fx0 = -pw / 2 + 11, fy0 = -ph / 2 + 11, fw0 = pw - 22, fh0 = 382;
      c.save();
      c.beginPath();
      c.rect(fx0, fy0, fw0, fh0);
      c.clip();
      if (selected) {
        const sid = selected.servant_id;
        const heroImg = getImg(`hero-${sid}.png`);
        const statusImg = getImg(`status-${sid}.png`);
        if (heroImg) {
          drawCover(c, heroImg, fx0, fy0, fw0, fh0, 0.26);
        } else if (statusImg) {
          const grad = c.createLinearGradient(fx0, fy0, fx0 + fw0, fy0 + fh0);
          grad.addColorStop(0, "#e1f5fa");
          grad.addColorStop(1, "#fff9df");
          c.fillStyle = grad;
          c.fillRect(fx0, fy0, fw0, fh0);
          drawContain(c, statusImg, fx0 + 6, fy0 + 6, fw0 - 12, fh0 - 12);
        } else {
          drawImageMissing(c, fx0, fy0, fw0, fh0);
        }
      } else {
        c.fillStyle = "#eef8fc";
        c.fillRect(fx0, fy0, fw0, fh0);
        c.fillStyle = "#8eafbc";
        c.font = `500 22px ${FONT_SANS}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("✦", 0, fy0 + fh0 / 2 - 18);
        c.fillText("未提供单推从者", 0, fy0 + fh0 / 2 + 16);
      }
      c.restore();
      c.strokeStyle = "#ffffff";
      c.lineWidth = 4;
      c.strokeRect(fx0 + 2, fy0 + 2, fw0 - 4, fh0 - 4);
      c.strokeStyle = "#bce0ed";
      c.lineWidth = 1;
      c.strokeRect(fx0, fy0, fw0, fh0);

      // Left-bottom blue tab "角色信息"
      c.save();
      c.translate(-pw / 2 + 18, ph / 2 - 73);
      c.rotate(-8 * Math.PI / 180);
      c.fillStyle = "#3a91b9";
      c.fillRect(-38, -12, 76, 24);
      c.fillStyle = "#ffffff";
      c.font = `700 12px ${FONT_SANS}`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("角色信息", 0, 1);
      c.restore();

      // Caption
      const capY = fy0 + fh0 + 28;
      const capName = selected ? (selected.name || `从者 #${selected.servant_id}`) : "单推从者未提供";
      c.fillStyle = INK;
      c.font = `800 15px ${FONT_SANS}`;
      c.textAlign = "left";
      c.textBaseline = "middle";
      c.fillText(truncateOneLine(c, capName, fw0 - 68), fx0, capY);
      c.fillStyle = "#83a7ba";
      c.font = `700 11px ${FONT_SANS}`;
      c.textAlign = "right";
      c.fillText("角色展示", fx0 + fw0, capY);

      // Saint quartz icon bottom-right (aligned to photo corner without overlapping caption)
      const sq = getImg("item-2.png");
      if (sq) {
        c.save();
        c.translate(pw / 2 + 2, ph / 2 - 74);
        c.rotate(16 * Math.PI / 180);
        drawContain(c, sq, -41.5, -41.5, 83, 83);
        c.restore();
      }
      drawStarText(c, "✦", pw / 2 - 22, ph / 2 + 6, 42, "#f8c747", 8, 3);
      c.restore();
      c.restore();
    }
    y += heroH + 24;

    // ---- Section 01: 英灵召唤 ----
    y += 34;
    if (!measureOnly) y = drawSectionHead(c, y, "01", "英灵召唤", "EVERY ENCOUNTER");
    else y += 56;
    if (report.summon_estimate?.state === "partial") {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
      else y += 34;
    }
    const sumM = report.summon_estimate || {};
    const sumV = metricVal(report, "summon_estimate");
    if (!sumV || sumV.rate_before_guarantee == null) {
      const issues = sumM.issues || [];
      const msg = issues.includes("NO_STONE_GACHA_PULLS")
        ? "未检测到圣晶石卡池抽卡记录"
        : sumM.state === "needs_master_data"
          ? "主数据暂未覆盖当前五星记录 · 等待资料更新"
          : "未提供 · 等待对应数据";
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120, msg);
      else y += 120;
    } else {
      const sh = 216;
      if (!measureOnly) {
        const grad = c.createLinearGradient(CX, y, CX + CW, y + sh);
        grad.addColorStop(0, "#eaf6fc");
        grad.addColorStop(1, "#f8fcfd");
        fillRoundRect(c, CX, y, CW, sh, 10, grad, "#c4e7f1", 2);

        // Left column
        const lx = CX + 33;
        c.save();
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillStyle = INK;
        c.font = `700 20px ${FONT_SANS}`;
        c.fillText("五星累计占比", lx, y + 27);
        const kw = c.measureText("五星累计占比").width;
        fillRoundRect(c, lx + kw + 10, y + 26, 46, 24, 4, null, "#a9cfdc", 1);
        c.fillStyle = "#638ca2";
        c.font = `500 14px ${FONT_SANS}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("估算", lx + kw + 33, y + 38);

        // Big rate line
        const beforeStr = Number(sumV.rate_before_guarantee).toFixed(2);
        const afterStr = sumV.rate_after_guarantee == null ? "—" : `${Number(sumV.rate_after_guarantee).toFixed(2)}%`;
        let rx = lx;
        const rBase = y + 114;
        c.textAlign = "left";
        c.textBaseline = "alphabetic";
        c.fillStyle = "#2e83b1";
        c.font = `800 64px ${FONT_NUM}`;
        c.fillText(beforeStr, rx, rBase);
        rx += c.measureText(beforeStr).width + 3;
        c.font = `800 31px ${FONT_NUM}`;
        c.fillText("%", rx, rBase);
        rx += c.measureText("%").width + 12;
        c.font = `800 38px ${FONT_NUM}`;
        c.fillText(`(${afterStr})`, rx, rBase);

        c.fillStyle = "#698498";
        c.font = `500 16px ${FONT_SANS}`;
        c.fillText("含福袋（不含福袋）", lx, y + 146);

        // Math line
        let mx = lx;
        const mBase = y + 184;
        const ssrTxt = fmtNum(sumV.ssr_acquisitions_before_guarantee);
        const pullsTxt = fmtNum(sumV.adjusted_pulls);
        c.fillStyle = "#3b637e"; c.font = `800 28px ${FONT_NUM}`; c.fillText(ssrTxt, mx, mBase); mx += c.measureText(ssrTxt).width + 7;
        c.fillStyle = "#6f8ba0"; c.font = `500 16px ${FONT_SANS}`; c.fillText("五星", mx, mBase); mx += c.measureText("五星").width + 10;
        c.fillStyle = "#93b1c1"; c.font = `500 23px ${FONT_NUM}`; c.fillText("/", mx, mBase); mx += c.measureText("/").width + 10;
        c.fillStyle = "#3b637e"; c.font = `800 28px ${FONT_NUM}`; c.fillText(pullsTxt, mx, mBase); mx += c.measureText(pullsTxt).width + 7;
        c.fillStyle = "#6f8ba0"; c.font = `500 16px ${FONT_SANS}`; c.fillText("抽", mx, mBase);

        // Divider + Right column
        const divX = CX + 498;
        c.fillStyle = "#d3e6ee";
        c.fillRect(divX, y + 25, 1, sh - 50);
        const rtx = divX + 29;
        // Lucky badge square
        c.save();
        c.translate(rtx + 29, y + 79);
        c.rotate(9 * Math.PI / 180);
        fillRoundRect(c, -29, -29, 58, 58, 12, "#ffdc6e", "#ffffff", 3);
        c.rotate(-9 * Math.PI / 180);
        c.fillStyle = "#a47b25";
        c.font = `700 34px Arial,sans-serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("✦", 0, 1);
        c.restore();

        const lStr = `+${fmtNum(sumV.lucky_bag_records)}`;
        c.fillStyle = INK;
        c.font = `800 37px ${FONT_NUM}`;
        c.textBaseline = "alphabetic";
        c.fillText(lStr, rtx + 76, y + 92);
        const lw = c.measureText(lStr).width;
        c.font = `500 19px ${FONT_SANS}`;
        c.fillText("福袋记录", rtx + 76 + lw + 8, y + 90);

        const issues = sumM.issues || [];
        const note = (issues.includes("MASTER_DATA_MISSING") || issues.includes("CAPTURE_FIELD_MISSING"))
          ? "部分记录未识别，比例可能不准确"
          : sumV.rate_after_guarantee == null
            ? "按累计记录估算；扣除福袋保底后的比例数据不足"
            : "按图鉴累计获得数与卡池累计抽数估算";
        c.fillStyle = "#698498";
        c.font = `500 16px ${FONT_SANS}`;
        c.fillText(note, rtx, y + 146);
        c.restore();
      }
      y += sh;
    }

    // ---- Section 02: 英灵图鉴 ----
    y += 34;
    if (!measureOnly) y = drawSectionHead(c, y, "02", "英灵图鉴", "OUR CHALDEA");
    else y += 56;
    if (report.collection?.state === "partial") {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
      else y += 34;
    }
    const cVal = metricVal(report, "collection");
    if (!cVal) {
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120);
      else y += 120;
    } else {
      const rarList = [...(cVal.by_rarity || [])].sort((a, b) => b.rarity - a.rarity);
      const colH = Math.max(384, 152 + rarList.length * 36 + 44);
      if (!measureOnly) {
        fillRoundRect(c, CX, y, CW, colH, 10, "#eff8fc", "#cfe7f1", 1);

        // Donut chart left (330x330 centered in left 353px)
        const dcx = CX + 27 + 176.5;
        const dcy = y + colH / 2;
        const R = 115;
        const entries = Object.entries(cVal.by_class || {}).filter(([, v]) => v > 0);
        const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
        let ang = -Math.PI / 2;
        const gapAng = 3 / R;
        c.save();
        entries.forEach(([k, v], i) => {
          const sweep = (v / total) * Math.PI * 2;
          const end = ang + Math.max(0.01, sweep - gapAng);
          c.beginPath();
          c.arc(dcx, dcy, R, ang, end);
          c.strokeStyle = RING_COLORS[i % RING_COLORS.length];
          c.lineWidth = 48;
          c.stroke();

          const mid = ang + sweep / 2;
          // Count text inside ring
          c.fillStyle = "#153f59";
          c.font = `700 16px ${FONT_NUM}`;
          c.textAlign = "center";
          c.textBaseline = "middle";
          c.fillText(String(v), dcx + Math.cos(mid) * 113, dcy + Math.sin(mid) * 113);

          // Class symbol on outer ring
          const cid = CLASS_IDS[k];
          if (cid != null) {
            const sym = getImg(`class-${cid}.png`);
            if (sym) {
              drawContain(c, sym, dcx + Math.cos(mid) * 145 - 17, dcy + Math.sin(mid) * 145 - 17, 34, 34);
            }
          }
          ang += sweep;
        });
        // Donut center text
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillStyle = MUTED;
        c.font = `500 17px ${FONT_SANS}`;
        c.fillText("契约从者", dcx, dcy - 36);
        c.fillStyle = INK;
        c.font = `800 44px ${FONT_NUM}`;
        c.fillText(fmtNum(cVal.owned_types), dcx, dcy + 4);
        c.fillStyle = "#87a3b4";
        c.font = `500 14px ${FONT_SANS}`;
        c.fillText(`/ ${fmtNum(cVal.released_types)} 位`, dcx, dcy + 38);

        // Right column stats
        const rx = CX + 27 + 353 + 27;
        const rw = CX + CW - 30 - rx;
        const ry0 = y + 29;
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillStyle = MUTED; c.font = `500 17px ${FONT_SANS}`;
        c.fillText("五星契约种类", rx, ry0);
        c.fillText("当前五星宝具总数", rx + 180, ry0);
        c.fillStyle = INK; c.font = `800 41px ${FONT_NUM}`;
        c.fillText(fmtNum(cVal.owned_ssr_types), rx, ry0 + 24);
        c.fillText(fmtNum(cVal.current_ssr_np_levels), rx + 180, ry0 + 24);

        const sepY = ry0 + 96;
        c.fillStyle = "#d8e9f0";
        c.fillRect(rx, sepY, rw, 1);

        let barY = sepY + 24;
        rarList.forEach((row, idx) => {
          const pct = row.released ? Math.min(1, row.owned / row.released) : 0;
          c.textAlign = "left";
          c.textBaseline = "middle";
          c.fillStyle = "#5c7f95";
          c.font = `700 17px ${FONT_SANS}`;
          c.fillText(`${row.rarity}★`, rx, barY + 10);

          const tx = rx + 45;
          const tw = rw - 45 - 94;
          fillRoundRect(c, tx, barY + 5, tw, 10, 5, "#dcebf3");
          if (pct > 0) {
            fillRoundRect(c, tx, barY + 5, Math.max(8, tw * pct), 10, 5, RARITY_COLORS[Math.min(idx, 5)]);
          }
          c.textAlign = "right";
          c.fillStyle = "#4c7188";
          c.font = `500 17px ${FONT_NUM}`;
          c.fillText(`${row.owned} / ${row.released}`, rx + rw, barY + 10);
          barY += 35;
        });

        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillStyle = "#7f99a9";
        c.font = `500 13px ${FONT_SANS}`;
        c.fillText("图鉴进度：已契约 / 区服已实装 · 宝具数按当前持有统计", rx, barY + 8);
        c.restore();
      }
      y += colH;
    }

    // ---- Section 03: 召唤记录 · TOP 3 ----
    y += 34;
    if (!measureOnly) y = drawSectionHead(c, y, "03", "召唤记录 · TOP 3", "SUMMONING ARCHIVE");
    else y += 56;
    if (report.gachas?.state === "partial") {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
      else y += 34;
    }
    const gVal = metricVal(report, "gachas");
    if (!gVal) {
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120);
      else y += 120;
    } else {
      const pGap = 24;
      const pW = (CW - pGap) / 2;
      const panelsData = [
        { key: "selected_pool_year", title: `${year} 年卡池`, list: (gVal.selected_pool_year || []).slice(0, 3), deg: -0.5 },
        { key: "all_time", title: "历年卡池", list: (gVal.all_time || []).slice(0, 3), deg: 0.5 },
      ];
      const maxRows = Math.max(1, ...panelsData.map(p => p.list.length));
      const panelH = 74 + Math.max(120, maxRows * 135) + 12;
      if (!measureOnly) {
        const prefix = isTW ? "tw-" : isJP ? "jp-" : "";
        panelsData.forEach((pd, pi) => {
          const px = CX + pi * (pW + pGap);
          c.save();
          c.translate(px + pW / 2, y + panelH / 2);
          c.rotate(pd.deg * Math.PI / 180);
          c.translate(-pW / 2, -panelH / 2);

          fillRoundRect(c, 0, 0, pW, panelH, 10, "#f0f8fc", "#cbe6ef", 2);
          // Top-right warm tape
          drawTape(c, pW - 58, 1, 70, 20, 7, "rgba(255,224,148,0.72)");

          // Header
          c.fillStyle = INK;
          c.font = `800 23px ${FONT_SANS}`;
          c.textAlign = "left";
          c.textBaseline = "middle";
          c.fillText(pd.title, 17, 36);
          c.fillStyle = "#84a1b4";
          c.font = `700 10px ${FONT_NUM}`;
          c.textAlign = "right";
          c.fillText("SUMMONING / TOP 3", pW - 17, 37);
          c.fillStyle = "#d5e7ef";
          c.fillRect(17, 58, pW - 34, 1);

          if (!pd.list.length) {
            drawMissingBox(c, 17, 70, pW - 34, 120, "无可显示记录");
          } else {
            pd.list.forEach((a, ri) => {
              const ry = 60 + ri * 135;
              if (ri > 0) {
                c.save();
                c.strokeStyle = "#c3dde9";
                c.lineWidth = 1;
                c.setLineDash([4, 4]);
                c.beginPath();
                c.moveTo(17, ry);
                c.lineTo(pW - 17, ry);
                c.stroke();
                c.restore();
              }
              // Banner frame
              const bfx = 17, bfy = ry + 18, bfw = 216, bfh = 101;
              c.save();
              c.translate(bfx + bfw / 2, bfy + bfh / 2);
              c.rotate((ri === 2 ? 1 : -1) * Math.PI / 180);
              c.fillStyle = "#ffffff";
              c.strokeStyle = "#d1e6ed";
              c.lineWidth = 2;
              c.fillRect(-bfw / 2, -bfh / 2, bfw, bfh);
              c.strokeRect(-bfw / 2, -bfh / 2, bfw, bfh);

              const ix0 = -bfw / 2 + 7, iy0 = -bfh / 2 + 7, iw0 = 202, ih0 = 87;
              const bgrad = c.createLinearGradient(ix0, iy0, ix0 + iw0, iy0 + ih0);
              bgrad.addColorStop(0, "#ebf9fb");
              bgrad.addColorStop(1, "#fff8e6");
              c.fillStyle = bgrad;
              c.fillRect(ix0, iy0, iw0, ih0);

              const cands = [
                a.banner_image_id ? `banner-${prefix}image-${a.banner_image_id}.png` : "",
                `banner-${a.gacha_id}.png`,
              ].filter(Boolean);
              let bImg = null;
              for (const fn of cands) { bImg = getImg(fn); if (bImg) break; }
              const coverKind = a.banner_kind || globalThis.FgoPublicImages?.banner?.(
                isTW ? "TW" : isJP ? "JP" : "CN", a.gacha_id, a.banner_image_id)?.kind;
              const label = coverKind === "event" ? "活动共用图" : coverKind === "story" ? "剧情示意图" : "";
              if (bImg) drawContain(c, bImg, ix0, iy0, iw0, ih0);
              else drawImageMissing(c, ix0, iy0, iw0, ih0);

              // Rank sticker
              c.save();
              c.translate(-bfw / 2 + 7, -bfh / 2 + 7);
              c.rotate(-6 * Math.PI / 180);
              c.fillStyle = "#f7d166";
              c.strokeStyle = "#ffffff";
              c.lineWidth = 3;
              c.fillRect(-15, -15, 30, 30);
              c.strokeRect(-15, -15, 30, 30);
              c.fillStyle = "#796121";
              c.font = `700 15px ${FONT_NUM}`;
              c.textAlign = "center";
              c.textBaseline = "middle";
              c.fillText(`0${ri + 1}`, 0, 1);
              c.restore();
              c.restore();

              // Right meta
              const mx = bfx + bfw + 14;
              const mw = pW - 17 - mx;
              const rawName = a.name || `未知卡池 #${a.gacha_id}`;
              const short = rawName
                .replaceAll("【每周替换】", "每周替换 · ")
                .replaceAll("（魔术师）", "")
                .replaceAll("「冠位戴冠战：Extra」", "冠位戴冠战 · Extra");
              c.textAlign = "left";
              c.textBaseline = "top";
              c.fillStyle = INK;
              c.font = `700 15px ${FONT_SANS}`;
              const lines = wrapLines(c, short, mw, 3);
              lines.forEach((ln, li) => c.fillText(ln, mx, ry + 18 + li * 21));
              let nextY = ry + 18 + lines.length * 21 + 3;
              if (label && bImg) {
                c.fillStyle = "#fff4d1";
                c.fillRect(mx, nextY, 84, 15);
                c.fillStyle = "#8c7a4d";
                c.font = `500 10px ${FONT_SANS}`;
                c.fillText(label, mx + 2, nextY + 2);
                nextY += 18;
              }
              const fmtMode = pd.key === "all_time" ? "ymd" : "md";
              const dates = `${fmtTs(a.opened_at, tz, fmtMode)} – ${fmtTs(a.closed_at, tz, fmtMode)}`;
              c.fillStyle = "#7e9bad";
              c.font = `500 12px ${FONT_NUM}`;
              c.fillText(dates, mx, nextY + 2);

              // Pulls count bottom-right
              const countStr = fmtNum(a.cumulative_pulls);
              c.textAlign = "right";
              c.textBaseline = "alphabetic";
              c.fillStyle = "#347fa6";
              c.font = `500 13px ${FONT_SANS}`;
              c.fillText("抽", pW - 17, ry + 120);
              const uw = c.measureText("抽").width + 4;
              c.font = `800 30px ${FONT_NUM}`;
              c.fillText(countStr, pW - 17 - uw, ry + 121);
            });
          }
          c.restore();
        });

        c.save();
        c.fillStyle = "#7893a5";
        c.font = `500 14px ${FONT_SANS}`;
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillText("“年度卡池”按开闭年份筛选，数值为池累计抽数。", CX, y + panelH + 12);
        c.restore();
      }
      y += panelH + 34;
    }

    // ---- Section 04: 成长资源 ----
    y += 34;
    if (!measureOnly) y = drawSectionHead(c, y, "04", "成长资源", "ALONG THE JOURNEY");
    else y += 56;
    const resNames = {
      lantern: ["迦勒底梦火", 1000],
      grail: ["圣杯", 7999],
      crystal: ["传承结晶", 6999],
      unregistered_spirit: ["无记名灵基", 17],
    };
    const resRows = [];
    let greatLantern = null;
    for (const m of (report.resources || [])) {
      const a = m && (m.state === "ready" || m.state === "partial") ? m.value : null;
      if (!a) continue;
      if (a.resource === "great_lantern") { greatLantern = a; continue; }
      if (resNames[a.resource]) resRows.push(a);
    }
    if (greatLantern) resRows.push(greatLantern);
    const resH = 6 + resRows.length * 86 + 58;
    if (!measureOnly) {
      fillRoundRect(c, CX, y, CW, resH, 10, "#f0f9fc", "#cfe7f1", 1);
      resRows.forEach((a, ri) => {
        const ry = y + 6 + ri * 86;
        if (ri > 0) {
          c.fillStyle = "#d8e9f1";
          c.fillRect(CX + 20, ry, CW - 45, 1);
        }
        const [rLabel, iid] = a.resource === "great_lantern" ? ["大梦火", 1001] : resNames[a.resource];
        const ic = getImg(`item-${iid}.png`);
        if (ic) drawContain(c, ic, CX + 20, ry + 9.5, 67, 67);
        c.save();
        c.fillStyle = INK;
        c.font = `700 22px ${FONT_SANS}`;
        c.textAlign = "left";
        c.textBaseline = "middle";
        c.fillText(rLabel, CX + 102, ry + 43);

        // Formula right-aligned
        let terms;
        if (a.resource === "crystal") {
          terms = [[a.active_skill_consumed, "主动"], [a.append_skill_consumed, "追加"], [a.current_inventory, "库存"]];
        } else if (a.resource === "unregistered_spirit") {
          terms = [[a.exchange_count, "次兑换 × 10"], [a.current_inventory, "库存"]];
        } else {
          terms = [[a.represented_consumed, "已用"], [a.current_inventory, "库存"]];
        }
        // Build parts right-to-left
        const parts = [];
        terms.forEach(([v, lb], ti) => {
          if (ti > 0) parts.push({ txt: "+", font: `500 21px ${FONT_SANS}`, color: "#9bb7c7", gap: 10 });
          parts.push({ txt: fmtNum(v), font: `700 26px ${FONT_NUM}`, color: INK, gap: 6 });
          parts.push({ txt: lb, font: `500 15px ${FONT_SANS}`, color: "#7a97a8", gap: 10 });
        });
        parts.push({ txt: "=", font: `500 21px ${FONT_SANS}`, color: "#9bb7c7", gap: 12 });
        parts.push({ txt: fmtNum(a.represented_total), font: `800 34px ${FONT_NUM}`, color: "#2f7fa7", gap: 0, minW: 61 });

        let totalW = 0;
        const widths = parts.map(p => {
          c.font = p.font;
          const w = Math.max(p.minW || 0, c.measureText(p.txt).width);
          totalW += w + p.gap;
          return w;
        });
        let fx = CX + CW - 25 - totalW;
        c.textBaseline = "alphabetic";
        parts.forEach((p, pi) => {
          c.font = p.font;
          c.fillStyle = p.color;
          c.textAlign = p.minW ? "right" : "left";
          c.fillText(p.txt, p.minW ? fx + widths[pi] : fx, ry + 53);
          fx += widths[pi] + p.gap;
        });
        c.restore();
      });

      // Bottom note & great_lantern pill
      const ny = y + 6 + resRows.length * 86 + 24;
      c.save();
      c.fillStyle = "#7893a5";
      c.font = `500 14px ${FONT_SANS}`;
      c.textAlign = "left";
      c.textBaseline = "middle";
      c.fillText("使用量依当前可追溯记录计算，非完整终身消耗账本。", CX + 20, ny);
      if (!greatLantern) {
        const pTxt = "大梦火：未提供";
        c.font = `500 13px ${FONT_SANS}`;
        const pw = c.measureText(pTxt).width + 58;
        const px = CX + CW - 25 - pw;
        c.fillStyle = "#ffffff";
        c.fillRect(px, ny - 17, pw, 34);
        c.strokeStyle = "#bad6e1";
        c.lineWidth = 1;
        c.setLineDash([4, 3]);
        c.strokeRect(px + 0.5, ny - 16.5, pw - 1, 33);
        c.setLineDash([]);
        const gic = getImg("item-1001.png");
        if (gic) drawContain(c, gic, px + 8, ny - 16.5, 33, 33);
        c.fillStyle = "#7a94a5";
        c.fillText(pTxt, px + 46, ny);
      }
      c.restore();
    }
    y += resH;

    // ---- Section 05: 助战编成（原生游戏风 Canvas 直贴，一像素不差） ----
    if (showSupport) {
      y += 34;
      if (!measureOnly) y = drawSectionHead(c, y, "05", "助战编成", "SUPPORT LINEUP");
      else y += 56;
      if (report.supports?.state === "partial") {
        if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
        else y += 34;
      }

      const notes = [];
      if (report.supports !== null && report.supports !== undefined) {
        if (report.supports.value === null) notes.push("普通／活动助战数据未提供或不完整");
        else if (!report.supports.value.length) notes.push("无普通／活动助战编组");
        else if (report.supports.state === "partial") notes.push("普通／活动助战信息不完整，以下仅展示已知数据");
      }
      for (const nt of notes) {
        if (!measureOnly) {
          c.save();
          c.fillStyle = "#7492a6";
          c.font = `500 14px ${FONT_SANS}`;
          c.textAlign = "left";
          c.textBaseline = "top";
          c.fillText(nt, CX, y + 4);
          c.restore();
        }
        y += 28;
      }

      const panels = supportState?.panels || [];
      if (panels.length) {
        for (const p of panels) {
          const title = p.title || "助战编成";
          const pw = p.canvas?.width || p.width || 1138;
          const ph = p.canvas?.height || p.height || 484;
          const drawH = Math.round(CW * ph / pw);
          y += 20;
          if (!measureOnly) {
            c.save();
            c.fillStyle = INK;
            c.font = `800 28px ${FONT_SANS}`;
            c.textAlign = "left";
            c.textBaseline = "top";
            c.fillText(title, CX, y);
            c.restore();
          }
          y += 38;
          if (!measureOnly) {
            if (p.canvas) {
              c.drawImage(p.canvas, CX, y, CW, drawH);
            } else {
              fillRoundRect(c, CX, y, CW, drawH, 8, "#edf7fc", "#cfe7f1", 1);
            }
          }
          y += drawH + 10;
        }
      } else if (supportState?.loading) {
        const lh = 96;
        if (!measureOnly) {
          fillRoundRect(c, CX, y + 6, CW, lh, 8, "#edf7fc", "#cfe7f1", 1);
          c.save();
          c.fillStyle = BLUE;
          c.font = `700 18px ${FONT_SANS}`;
          c.textAlign = "center";
          c.textBaseline = "middle";
          c.fillText(supportState.progressText || "正在绘制原生游戏风格助战面板…", CX + CW / 2, y + 6 + lh / 2);
          c.restore();
        }
        y += lh + 16;
      } else if (report.grand_supports !== null && report.grand_supports !== undefined) {
        if (!measureOnly) {
          c.save();
          c.fillStyle = "#7492a6";
          c.font = `500 14px ${FONT_SANS}`;
          c.textAlign = "left";
          c.textBaseline = "top";
          c.fillText("冠位助战数据未提供", CX, y + 4);
          c.restore();
        }
        y += 28;
      }
    }

    // ---- Section 06: 羁绊礼装 ----
    y += 34;
    const bondSectionTop = y;
    if (!measureOnly) y = drawSectionHead(c, y, "06", "羁绊礼装", "BONDS & MEMORIES");
    else y += 56;
    if (report.bond?.state === "partial") {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
      else y += 34;
    }
    const bVal = metricVal(report, "bond");
    if (!bVal) {
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120);
      else y += 120;
    } else if (!bVal.eligible_bond_ce_types) {
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120, "当前没有可计入的羁绊礼装种类");
      else y += 120;
    } else {
      const bondH = 344;
      if (!measureOnly) {
        fillRoundRect(c, CX, y, CW, bondH, 10, "#eff8fc", "#cfe7f1", 1);
        // Cyan tape top-left (matches .section:nth-of-type(6):before)
        drawTape(c, CX + 77, bondSectionTop + 61, 100, 22, -6, "rgba(182,230,232,0.7)");

        // Left column
        const lx = CX + 27;
        const lw = 310;
        c.save();
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillStyle = "#5b7a8f";
        c.font = `500 18px ${FONT_SANS}`;
        c.fillText("当前持有羁绊礼装", lx, y + 27);

        const heldStr = fmtNum(bVal.currently_held_bond_ces);
        c.fillStyle = INK;
        c.font = `800 54px ${FONT_NUM}`;
        c.textBaseline = "alphabetic";
        c.fillText(heldStr, lx, y + 106);
        const hw = c.measureText(heldStr).width;
        c.fillStyle = "#85a2b3";
        c.font = `800 25px ${FONT_NUM}`;
        c.fillText(` / ${fmtNum(bVal.eligible_bond_ce_types)}`, lx + hw, y + 104);

        const prog = bVal.currently_held_bond_ces / bVal.eligible_bond_ce_types * 100;
        c.textBaseline = "top";
        c.fillStyle = "#69879b";
        c.font = `500 16px ${FONT_SANS}`;
        c.fillText("收集进度", lx, y + 132);
        c.textAlign = "right";
        c.fillStyle = "#2c799d";
        c.font = `800 16px ${FONT_NUM}`;
        c.fillText(`${prog.toFixed(1)}%`, lx + lw, y + 132);

        fillRoundRect(c, lx, y + 160, lw, 8, 4, "#dcebf3");
        if (prog > 0) fillRoundRect(c, lx, y + 160, Math.max(6, lw * Math.min(1, prog / 100)), 8, 4, "#58a4c4");

        // Two mini stats
        c.textAlign = "left";
        c.fillStyle = INK; c.font = `800 33px ${FONT_NUM}`;
        c.fillText(fmtNum(bVal.current_year_held_bond_ces), lx, y + 193);
        c.fillText(fmtNum(bVal.bond_15_servants), lx + 132, y + 193);
        c.fillStyle = "#7a94a6"; c.font = `500 15px ${FONT_SANS}`;
        c.fillText(`${year} 年获得`, lx, y + 236);
        c.fillText("羁绊 15 从者", lx + 132, y + 236);

        // Right bar chart
        const rx = lx + lw + 27;
        const rw = CX + CW - 27 - rx;
        c.fillStyle = "#5d7f94"; c.font = `500 17px ${FONT_SANS}`;
        c.fillText("按获得年份分布", rx, y + 31);
        c.textAlign = "right";
        c.fillStyle = "#8aa1af"; c.font = `500 14px ${FONT_SANS}`;
        c.fillText("单位：张", rx + rw, y + 33);

        const years = (bVal.by_acquired_year && bVal.by_acquired_year.length)
          ? bVal.by_acquired_year
          : [{ year, count: 0 }];
        const maxC = Math.max(...years.map(s => s.count), 1);
        const chartTop = y + 62;
        const baseY = chartTop + 196;
        c.strokeStyle = "#c9e1ed";
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(rx, baseY);
        c.lineTo(rx + rw, baseY);
        c.stroke();

        const step = rw / years.length;
        const bw = Math.min(32, step * 0.48);
        years.forEach((s, i) => {
          const bx = rx + (i + 0.5) * step;
          const bh = (s.count / maxC) * 145;
          const col = s.year === year ? "#388bb4" : "#acd4e4";
          if (bh > 0) fillRoundRect(c, bx - bw / 2, baseY - bh, bw, bh, [5, 5, 0, 0], col);
          c.textAlign = "center";
          c.textBaseline = "alphabetic";
          c.fillStyle = "#54849e";
          c.font = `700 20px ${FONT_NUM}`;
          c.fillText(String(s.count), bx, baseY - bh - 10);
          c.fillStyle = "#7c98a9";
          c.font = `500 15px ${FONT_NUM}`;
          c.fillText(String(s.year).slice(-2), bx, baseY + 26);
        });

        // Bottom note
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillStyle = "#698498";
        c.font = `500 15px ${FONT_SANS}`;
        c.fillText(
          `统计当前持有及仓库中的礼装；出售或缺失实例不会计入。年份按${isTW ? "台服" : isJP ? "日服" : "国服"}时区划分。`,
          lx,
          y + 300
        );
        c.restore();
      }
      y += bondH;
    }

    // ---- Section 07: 关卡之最 ----
    y += 34;
    if (!measureOnly) y = drawSectionHead(c, y, "07", "关卡之最", "BATTLE FOOTPRINTS");
    else y += 56;
    if (report.quests?.state === "partial") {
      if (!measureOnly) y = drawPartialBadge(c, CX, y, "部分数据 · 按当前可追溯记录");
      else y += 34;
    }
    const qVal = metricVal(report, "quests");
    if (!qVal) {
      if (!measureOnly) y = drawMissingBox(c, CX, y, CW, 120);
      else y += 120;
    } else {
      const qCards = [
        ["permanent_free", "最多常驻 Free", "◇"],
        ["event_free", "最多活动 Free", "✧"],
        ["repeat_raid", "最多重复击退战", "⌁"],
        ["failed_attempts", "最多失败次数", "☆"],
      ];
      const qGap = 19;
      const qW = (CW - qGap) / 2;
      const qH = 140;
      if (!measureOnly) {
        qCards.forEach(([key, title, ic], idx) => {
          const col = idx % 2, row = Math.floor(idx / 2);
          const qx = CX + col * (qW + qGap);
          const qy = y + row * (qH + qGap);
          const item = (qVal[key] && qVal[key][0]) || null;
          fillRoundRect(c, qx, qy, qW, qH, 6, "#f0f8fc", "#cbe5ef", 1);

          // Rotated icon square
          c.save();
          c.translate(qx + 40, qy + 41);
          c.rotate(-5 * Math.PI / 180);
          fillRoundRect(c, -20, -20, 40, 40, 8, "#d8eff5", "#ffffff", 2);
          c.fillStyle = "#5c9dbb";
          c.font = `700 24px Arial,sans-serif`;
          c.textAlign = "center";
          c.textBaseline = "middle";
          c.fillText(ic, 0, 1);
          c.restore();

          c.save();
          c.textAlign = "left";
          c.textBaseline = "top";
          c.fillStyle = "#6f8fa4";
          c.font = `500 16px ${FONT_SANS}`;
          c.fillText(title, qx + 76, qy + 19);

          c.fillStyle = INK;
          c.font = `700 18px ${FONT_SANS}`;
          const lines = wrapLines(c, item ? item.name : "未提供", qW - 102, 2);
          lines.forEach((ln, li) => c.fillText(ln, qx + 76, qy + 45 + li * 25));

          // Count bottom-right
          const cntStr = item ? fmtNum(item.count) : "—";
          c.textAlign = "right";
          c.textBaseline = "alphabetic";
          c.fillStyle = "#2e779b";
          c.font = `400 14px ${FONT_SANS}`;
          c.fillText("次", qx + qW - 20, qy + qH - 18);
          const uw = c.measureText("次").width + 6;
          c.font = `800 31px ${FONT_NUM}`;
          c.fillText(cntStr, qx + qW - 20 - uw, qy + qH - 17);
          c.restore();
        });
        c.save();
        c.fillStyle = "#7b95a5";
        c.font = `500 15px ${FONT_SANS}`;
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillText("仅依据快照覆盖的关卡记录；高难历史例外与缺项需单独校验。", CX, y + qH * 2 + qGap + 12);
        c.restore();
      }
      y += qH * 2 + qGap + 34;
    }

    // ---- Section 08: 终章 · 支柱七树战 ----
    if (report.finale_raid) {
      const rVal = metricVal(report, "finale_raid");
      if (!rVal) {
        y += 18;
        if (!measureOnly) {
          c.save();
          c.fillStyle = "#658596";
          c.font = `500 16px ${FONT_SANS}`;
          c.textAlign = "left";
          c.textBaseline = "top";
          c.fillText("终章 · 支柱七树战　未提供关卡记录", CX, y);
          c.restore();
        }
        y += 28;
      } else {
        y += 34;
        if (!measureOnly) y = drawSectionHead(c, y, "08", "终章 · 支柱七树战", "RAID BATTLES");
        else y += 56;
        const rH = 192;
        if (!measureOnly) {
          fillRoundRect(c, CX, y, CW, rH, 7, "#f5fbfd", "#bcdfea", 1);
          c.save();
          const note = rVal.total !== null && rVal.total !== undefined
            ? "仅统计追忆战通关次数，不含决断战"
            : "部分关卡缺少通关次数，以 — 标记";
          c.fillStyle = "#55788d";
          c.font = `500 16px ${FONT_SANS}`;
          c.textAlign = "left";
          c.textBaseline = "middle";
          c.fillText(note, CX + 23, y + 32);

          // Right total
          const tStr = fmtNum(rVal.total);
          c.textAlign = "right";
          c.textBaseline = "alphabetic";
          c.fillStyle = "#55788d";
          c.font = `500 16px ${FONT_SANS}`;
          c.fillText(" 次", CX + CW - 23, y + 38);
          const u1 = c.measureText(" 次").width;
          c.fillStyle = "#236e99";
          c.font = `800 26px ${FONT_NUM}`;
          c.fillText(tStr, CX + CW - 23 - u1, y + 38);
          const u2 = c.measureText(tStr).width;
          c.fillStyle = "#55788d";
          c.font = `500 16px ${FONT_SANS}`;
          c.fillText("合计 ", CX + CW - 23 - u1 - u2, y + 38);

          c.fillStyle = "#d9eaf2";
          c.fillRect(CX + 11, y + 54, CW - 22, 1);

          const pillars = rVal.pillars || [];
          const colW = (CW - 22) / Math.max(1, pillars.length);
          pillars.forEach((p, idx) => {
            const px = CX + 11 + idx * colW;
            if (idx > 0) {
              c.fillStyle = "#d3e8f1";
              c.fillRect(px, y + 71, 1, 102);
            }
            const ic = getImg(`class-${p.class_id}.png`);
            if (ic) {
              drawContain(c, ic, px + (colW - 60) / 2, y + 71, 60, 60);
            } else {
              c.fillStyle = "#55788d";
              c.font = `500 15px ${FONT_SANS}`;
              c.textAlign = "center";
              c.textBaseline = "middle";
              c.fillText(p.name || "", px + colW / 2, y + 101);
            }
            const cnt = fmtNum(p.count);
            const zero = p.count === 0;
            c.font = `800 29px ${FONT_NUM}`;
            const nw = c.measureText(cnt).width;
            c.font = `500 16px ${FONT_SANS}`;
            const cw = c.measureText(" 次").width;
            const sx = px + (colW - nw - cw) / 2;
            c.textAlign = "left";
            c.textBaseline = "alphabetic";
            c.fillStyle = zero ? "#6c8999" : "#225d81";
            c.font = `800 29px ${FONT_NUM}`;
            c.fillText(cnt, sx, y + 168);
            c.fillStyle = "#55788d";
            c.font = `500 16px ${FONT_SANS}`;
            c.fillText(" 次", sx + nw, y + 166);
          });
          c.restore();
        }
        y += rH;
      }
    }

    // ---- Demo / notice ribbon ----
    y += 27;
    const ribH = 42;
    if (!measureOnly) {
      c.save();
      c.translate(CX + CW / 2, y + ribH / 2);
      c.rotate(-0.25 * Math.PI / 180);
      c.fillStyle = "#fff8df";
      c.fillRect(-CW / 2, -ribH / 2, CW, ribH);
      c.strokeStyle = "#ead394";
      c.lineWidth = 1;
      c.setLineDash([5, 4]);
      c.strokeRect(-CW / 2 + 0.5, -ribH / 2 + 0.5, CW - 1, ribH - 1);
      c.setLineDash([]);
      c.textBaseline = "middle";
      c.textAlign = "left";
      c.fillStyle = "#927323";
      c.font = `700 15px ${FONT_SANS}`;
      c.fillText("账号统计快照 · 口径与数据覆盖范围见各模块注释", -CW / 2 + 17, 1);
      c.textAlign = "right";
      c.fillStyle = "#ab9256";
      c.font = `700 12px ${FONT_NUM}`;
      c.fillText("STYLE C · SCRAPBOOK / V3", CW / 2 - 17, 1);
      c.restore();
    }
    y += ribH + 27;

    // ---- Footer ----
    const footH = 74;
    if (!measureOnly) {
      c.save();
      c.strokeStyle = "#bcd8e7";
      c.lineWidth = 1;
      c.setLineDash([5, 4]);
      c.beginPath();
      c.moveTo(CX, y);
      c.lineTo(CX + CW, y);
      c.stroke();
      c.setLineDash([]);

      c.textAlign = "left";
      c.textBaseline = "top";
      c.fillStyle = "#3c85aa";
      c.font = `800 29px ${FONT_NUM}`;
      c.fillText("FGO STATS", CX, y + 20);
      c.fillStyle = "#88a2b2";
      c.font = `400 13px ${FONT_SANS}`;
      c.fillText("非官方个人统计工具", CX, y + 54);

      const snap = fmtTs(report?.metadata?.captured_at, tz, "ymdh");
      const tzLabel = isTW ? "Asia/Taipei" : isJP ? "Asia/Tokyo" : "Asia/Shanghai";
      c.textAlign = "right";
      c.fillStyle = "#819bab";
      c.font = `500 12px ${FONT_SANS}`;
      c.fillText(`统计快照 ${snap} · ${tzLabel}`, CX + CW, y + 26);
      c.fillText("统计内容参考 Chaldea · 素材来源 Atlas Academy", CX + CW, y + 48);
      c.restore();
    }
    y += footH + 16;

    // ---- End note ----
    if (!measureOnly) {
      c.save();
      c.fillStyle = "#8ba5b4";
      c.font = `500 12px ${FONT_SANS}`;
      c.textAlign = "center";
      c.textBaseline = "top";
      c.fillText("非官方作品 · FGO 角色与游戏素材版权归原权利方所有 · 好友 ID 依用户选择显示", CX + CW / 2, y);
      c.restore();
    }
    y += 22 + SHEET_PAD_BOTTOM + SHEET_BORDER;
    return y + PAD_BOTTOM;
  }

  function collectRequiredAssetKeys(report) {
    const keys = new Set(["item-2.png", "item-1000.png", "item-7999.png", "item-6999.png", "item-17.png", "item-1001.png"]);
    const fav = metricVal(report, "favorites") || [];
    for (const s of fav.slice(0, 2)) {
      if (s && s.servant_id) keys.add(`status-${s.servant_id}.png`);
    }
    const sel = fav.find(s => (s.roles || []).includes("push")) || fav[0];
    if (sel && sel.servant_id) {
      keys.add(`hero-${sel.servant_id}.png`);
      keys.add(`status-${sel.servant_id}.png`);
    }
    const cVal = metricVal(report, "collection");
    if (cVal && cVal.by_class) {
      for (const [k, v] of Object.entries(cVal.by_class)) {
        if (v > 0 && CLASS_IDS[k] != null) keys.add(`class-${CLASS_IDS[k]}.png`);
      }
    }
    const gVal = metricVal(report, "gachas");
    if (gVal) {
      const isJP = report?.metadata?.region === "JP", isTW = report?.metadata?.region === "TW";
      const prefix = isTW ? "tw-" : isJP ? "jp-" : "";
      for (const key of ["selected_pool_year", "all_time"]) {
        for (const a of (gVal[key] || []).slice(0, 3)) {
          if (a.banner_image_id) keys.add(`banner-${prefix}image-${a.banner_image_id}.png`);
          if (a.gacha_id) keys.add(`banner-${a.gacha_id}.png`);
        }
      }
    }
    const rVal = metricVal(report, "finale_raid");
    if (rVal && Array.isArray(rVal.pillars)) {
      for (const p of rVal.pillars) {
        if (p && p.class_id != null) keys.add(`class-${p.class_id}.png`);
      }
    }
    return [...keys];
  }

  function draw(report, opts = {}) {
    // Pass 1: measure height
    const tmp = document.createElement("canvas");
    tmp.width = 1;
    tmp.height = 1;
    const mctx = tmp.getContext("2d");
    const totalH = Math.ceil(renderClassicLayout(mctx, report, opts, true));

    // Pixel budget cap matching original export safety limits
    const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches;
    const budget = coarse ? 14_000_000 : 48_000_000;
    const ratio = Math.max(
      0.75,
      Math.min(coarse ? 1.0 : 1.25, 24000 / Math.max(1200, totalH), Math.sqrt(budget / (DESIGN_W * totalH)))
    );

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(DESIGN_W * ratio);
    canvas.height = Math.round(totalH * ratio);
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);

    // Outer background
    c.fillStyle = "#e4f3f7";
    c.fillRect(0, 0, DESIGN_W, totalH);

    // Sheet box + hard shadow + double border
    const sheetH = totalH - PAD_TOP - PAD_BOTTOM;
    c.fillStyle = "#78d5dc";
    c.fillRect(SHEET_X + 9, SHEET_Y + 10, SHEET_W, sheetH);
    c.fillStyle = "#ffffff";
    c.fillRect(SHEET_X, SHEET_Y, SHEET_W, sheetH);
    c.strokeStyle = "#347fa8";
    c.lineWidth = SHEET_BORDER;
    c.strokeRect(SHEET_X + SHEET_BORDER / 2, SHEET_Y + SHEET_BORDER / 2, SHEET_W - SHEET_BORDER, sheetH - SHEET_BORDER);
    // Inner cyan border
    c.strokeStyle = "#94e7e7";
    c.lineWidth = 4;
    c.strokeRect(SHEET_X + 16, SHEET_Y + 16, SHEET_W - 32, sheetH - 32);

    // Corner diagonal stripe patch top-right inside sheet
    drawDiagStripes(c, SHEET_X + SHEET_W - 19 - 126, SHEET_Y + 20, 126, 45, "#b4e4ee", 11, 4, 0.65);

    // Render all 8 sections
    renderClassicLayout(c, report, opts, false);

    // Foreground sheet decorations (tapes, memory label, floating stars)
    // Top-left tape
    drawTape(c, SHEET_X + 50, SHEET_Y + 30, 150, 35, -27, "#ffd444", "#ffffff", 5);
    // Bottom-right tape
    drawTape(c, SHEET_X + SHEET_W - 49, SHEET_Y + sheetH - 32, 145, 35, -28, "#ffd444", "#ffffff", 5);
    // Memory label top-left
    c.save();
    c.translate(SHEET_X + 150, SHEET_Y + 13);
    c.rotate(-2 * Math.PI / 180);
    c.fillStyle = "#2c82ad";
    c.fillRect(-101, -13, 202, 26);
    c.fillStyle = "#ffffff";
    c.font = `700 13px ${FONT_NUM}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("FGO / " + (report?.metadata?.region || "CN") + " ACCOUNT STATS", 0, 1);
    c.restore();

    // Floating stars matching .star & .decor
    drawStarText(c, "✦", SHEET_X + SHEET_W - 58, SHEET_Y + 46, 59, "#ffd35a", 0, 3);
    drawStarText(c, "✦", SHEET_X + 6, SHEET_Y + 258, 85, "#f6cb3d", -8, 3);
    drawStarText(c, "✧", SHEET_X + SHEET_W - 186, SHEET_Y + 214, 45, "#ffd752", 18, 0);
    if (sheetH > 1050) drawStarText(c, "✦", SHEET_X + SHEET_W - 6, SHEET_Y + 985, 67, "#76d8da", 0, 3);
    if (sheetH > 1750) drawStarText(c, "✣", SHEET_X + 46, SHEET_Y + 1665, 46, "#71d8d8", -17, 0);
    drawStarText(c, "✦", SHEET_X + SHEET_W - 34, SHEET_Y + sheetH - 142, 40, "#ffd159", 12, 0);

    return canvas;
  }

  window.ClassicPoster = { draw, collectRequiredAssetKeys };
})();
