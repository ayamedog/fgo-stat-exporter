"use strict";

// 只读取同源公开计数。同一出率档内没有顺序，也不能据此计算个人精确排名。
window.CareerPeers = function CareerPeers(data, region, summon, sid) {
  const empty = {as_of: null, band: null, overall: null, level120: null, np5: null};
  if (!Array.isArray(data?.rows) || !["CN", "JP"].includes(region)) return empty;
  const index = (n, length) => Number.isSafeInteger(n) && n >= 0 && n < length;
  const compare = summon?.complete === true &&
    index(summon.pull_band, 4) && index(summon.rate_band, 9);
  const servant = Number.isSafeInteger(sid) && sid > 0;
  const level = {n: 0, count: 0};
  const np = {n: 0, count: 0};
  const makeGroup = () => ({lower: 0, same: 0, higher: 0, reports: 0, draws: 0, stars: 0});
  const band = makeGroup();
  const overall = makeGroup();
  const seen = new Set();
  const rateGroups = new Set();
  for (const row of data.rows) {
    if (!Array.isArray(row) || row.length !== 6) return empty;
    const [server, year, metric, a, b, value] = row;
    if (server !== region || ![2, 3, 4, 5, 6, 8].includes(metric)) continue;
    if (![year, a, b, value].every(n => Number.isSafeInteger(n) && n >= 0)) return empty;
    const key = [year, metric, a, b].join("/");
    if (seen.has(key)) return empty;
    seen.add(key);
    if (metric <= 5) {
      // 2、3 是每份完整样本的达成人数分布，含人数为零的样本。4、5 按从者计数。
      if (!servant || b !== 0) continue;
      const group = metric === 2 || metric === 4 ? level : np;
      if (metric <= 3) group.n += value;
      else if (a === sid) group.count += value;
      continue;
    }
    if (!compare) continue;
    // 6 的 0..7 是历史旧档，不能按新边界解释。8 的抽数档直接从 0 起算。
    const pull = metric === 6 ? a - 8 : a;
    if (!index(pull, 4)) continue;
    let field;
    if (metric === 6) {
      if (!index(b, 9)) return empty;
      if (value) rateGroups.add(year + "/8/" + pull + "/");
      field = b < summon.rate_band ? "lower" : b === summon.rate_band ? "same" : "higher";
    } else {
      if (b > 2) continue;
      field = ["reports", "draws", "stars"][b];
    }
    overall[field] += value;
    if (pull === summon.pull_band) band[field] += value;
  }
  function rates({lower, same, higher, reports, draws, stars}, onlyBand) {
    const n = lower + same + higher;
    if (!Number.isSafeInteger(n) || !n || (reports && reports !== n)) return null;
    // 指标 8 明确保留零计数。缺任何一个年份的分子或分母时只能展示分布。
    const complete = [...rateGroups].every(key =>
      (onlyBand && !key.endsWith("/" + summon.pull_band + "/")) ||
      [0, 1, 2].every(field => seen.has(key + field))
    );
    // 有效抽数加权，不能平均各区间的百分比，也不能用整站报告数当分母。
    const mean = complete && n === reports && Number.isSafeInteger(draws) &&
      draws >= n && stars <= draws
      ? 100 * (stars / draws) : null;
    return {n, lower, same, higher, mean, small: n < 100};
  }
  function trained({n, count}) {
    if (!Number.isSafeInteger(n) || !n || count > n) return null;
    return {n, count, small: n < 100};
  }
  return {
    as_of: typeof data.as_of === "string" ? data.as_of : null,
    band: rates(band, true),
    overall: rates(overall, false),
    level120: trained(level),
    np5: trained(np),
  };
};

// 按真实分档边界锚定、在同档内部按拟合钟形分布做单调平滑估算（不改变 CareerPeers 原返回结构）。
window.CareerPeers.smoothBeatPct = function smoothBeatPct(data, region, summon) {
  if (!Array.isArray(data?.rows) || !["CN", "JP"].includes(region)) return null;
  const rate = summon?.rate_after;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) return null;
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const seen = new Set();
  for (const row of data.rows) {
    if (!Array.isArray(row) || row.length !== 6) return null;
    const [server, year, metric, a, b, value] = row;
    if (server !== region || metric !== 6) continue;
    if (![year, a, b, value].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
    const key = year + "/" + a + "/" + b;
    if (seen.has(key)) return null;
    seen.add(key);
    const pull = a - 8;
    if (!Number.isSafeInteger(pull) || pull < 0 || pull >= 4) continue;
    if (!Number.isSafeInteger(b) || b < 0 || b >= 9) return null;
    counts[b] += value;
  }
  const total = counts.reduce((acc, v) => acc + v, 0);
  if (!Number.isSafeInteger(total) || total < 100) return null;
  const edges = [0, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0, 5.0, 10.0];
  const cums = [0];
  for (let i = 0; i < 9; i++) cums.push(cums[i] + counts[i] / total);
  let idx = 8;
  for (let i = 0; i < 9; i++) {
    if (rate < edges[i + 1]) {
      idx = i;
      break;
    }
  }
  const lo = edges[idx], hi = edges[idx + 1];
  const loC = cums[idx], hiC = cums[idx + 1];
  if (idx === 8) {
    const tail = 1 - Math.exp(-(rate - lo));
    return Math.min(99.9, Math.max(0, (loC + (hiC - loC) * tail) * 100));
  }
  function erf(x) {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * ax);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-ax * ax);
    return sign * y;
  }
  function normInv(p) {
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const pLow = 0.02425, pHigh = 1 - pLow;
    if (p < pLow) {
      const q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p <= pHigh) {
      const q = p - 0.5, r = q * q;
      return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    }
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  let t = (rate - lo) / (hi - lo);
  const p1 = cums[3], p2 = cums[4];
  if (p1 > 0.005 && p1 < 0.995 && p2 > p1 + 0.01 && p2 < 0.995) {
    const z1 = normInv(p1), z2 = normInv(p2);
    const sigma = 0.25 / (z2 - z1);
    const mu = 1.0 - z1 * sigma;
    if (sigma > 0.01 && Number.isFinite(mu)) {
      const cdf = x => 0.5 * (1 + erf((x - mu) / (sigma * Math.SQRT2)));
      const fLo = cdf(lo), fHi = cdf(hi), fX = cdf(rate);
      if (fHi - fLo > 1e-6) t = (fX - fLo) / (fHi - fLo);
    }
  }
  t = Math.max(0, Math.min(1, t));
  return Math.min(99.9, Math.max(0, (loC + t * (hiC - loC)) * 100));
};
