/* /api/data 응답 디코딩 → TypedArray 모델 */
window.CRM = window.CRM || {};

CRM.loadData = async function (force) {
  const res = await fetch("/api/data" + (force ? "?refresh=1" : ""));
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { msg = (await res.json()).error || msg; } catch (e) { /* ignore */ }
    throw new Error(msg);
  }
  const p = await res.json();
  const c = p.cols;
  const model = {
    meta: p.meta,
    dims: p.dims,
    n: p.meta.rowCount,
    // 행 컬럼
    d: Int32Array.from(c.d),
    brand: Int32Array.from(c.brand),
    theme: Int32Array.from(c.theme),
    promo: Int32Array.from(c.promo),
    benefit: Int32Array.from(c.benefit),
    modet: Int32Array.from(c.modet),
    send: Int32Array.from(c.send),
    cat1: Int32Array.from(c.cat1),
    seg2: Int32Array.from(c.seg2),
    tab: Uint8Array.from(c.tab),
    sub: Int32Array.from(c.sub),
    emp: Uint8Array.from(c.emp),
    copyId: Int32Array.from(c.copyId),
    sent: Float64Array.from(c.sent),
    clicks: Float64Array.from(c.clicks),
    conv: Float64Array.from(c.conv),
    revenue: Float64Array.from(c.revenue),
    cost: Float64Array.from(c.cost),
    // 날짜 사전 파생 키 (날짜 인덱스 → 키)
    dates: p.dims.dates,
    dateY: Int32Array.from(p.dims.dateMeta.y),
    dateYM: Int32Array.from(p.dims.dateMeta.ym),
    dateYW: Int32Array.from(p.dims.dateMeta.yw),
    weekStart: p.dims.weekStart,
  };
  CRM.model = model;
  return model;
};

/* ISO 날짜 문자열 → 날짜 사전 인덱스 경계 (이진 탐색) */
CRM.dateCodeBounds = function (fromIso, toIso) {
  const dates = CRM.model.dates;
  let lo = 0, hi = dates.length - 1;
  if (fromIso) {
    let a = 0, b = dates.length;
    while (a < b) { const mid = (a + b) >> 1; if (dates[mid] < fromIso) a = mid + 1; else b = mid; }
    lo = a;
  }
  if (toIso) {
    let a = 0, b = dates.length;
    while (a < b) { const mid = (a + b) >> 1; if (dates[mid] <= toIso) a = mid + 1; else b = mid; }
    hi = a - 1;
  }
  return [lo, hi];
};
