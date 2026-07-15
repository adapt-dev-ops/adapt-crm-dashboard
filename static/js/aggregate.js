/* 필터 1패스 + 집계 엔진 + 지표 정의 */
window.CRM = window.CRM || {};

/* 지표 정의 — 비율은 항상 집계 레벨에서 계산 (행 단위 비율 합산 금지) */
CRM.METRICS = {
  sent:    { label: "발송건수", kind: "count" },
  clicks:  { label: "클릭수",   kind: "count" },
  ctr:     { label: "클릭률",   kind: "rate", num: "clicks", den: "sent" },
  conv:    { label: "전환수",   kind: "count" },
  cvr:     { label: "전환율",   kind: "rate", num: "conv", den: "clicks" },
  pr:      { label: "구매율",   kind: "rate", num: "conv", den: "sent" },
  revenue: { label: "매출",     kind: "krw" },
  cost:    { label: "비용",     kind: "krw" },
  roas:    { label: "ROAS",     kind: "ratio", num: "revenue", den: "cost" },
  aov:     { label: "객단가",   kind: "krwder", num: "revenue", den: "conv" },
  cac:     { label: "CAC",      kind: "krwder", num: "cost", den: "conv" },
};
/* KPI 카드 9종 (사용자 확정) */
CRM.KPI_METRICS = ["sent", "ctr", "conv", "cvr", "pr", "revenue", "cost", "roas", "aov"];
/* 시계열 지표 칩 */
CRM.TS_METRICS = ["sent", "clicks", "conv", "revenue", "cost", "ctr", "cvr", "pr", "roas"];

CRM.TAB_CODE = { routine: 0, daily: 1, spot: 2 };

CRM.agg = {
  emptyAcc() { return { sent: 0, clicks: 0, conv: 0, revenue: 0, cost: 0, rows: 0 }; },

  addTo(acc, m, i) {
    acc.sent += m.sent[i];
    acc.clicks += m.clicks[i];
    acc.conv += m.conv[i];
    acc.revenue += m.revenue[i];
    acc.cost += m.cost[i];
    acc.rows += 1;
  },

  /* 상태 → 매칭 행 인덱스 (탭 + 기간 + 직원 + 범주 필터) */
  filteredIdx(state) {
    const m = CRM.model;
    const tab = CRM.TAB_CODE[state.tab]; // undefined = 전체 통합
    const [lo, hi] = CRM.dateCodeBounds(state.rangeFrom, state.rangeTo);
    const f = state.filters;
    const out = [];
    for (let i = 0; i < m.n; i++) {
      if (tab !== undefined && m.tab[i] !== tab) continue;
      if (!state.includeEmployee && m.emp[i]) continue;
      const d = m.d[i];
      if (d < lo || d > hi) continue;
      if (f.brand && !f.brand.has(m.brand[i])) continue;
      if (f.promo && !f.promo.has(m.promo[i])) continue;
      if (f.send && !f.send.has(m.send[i])) continue;
      if (f.cat1 && !f.cat1.has(m.cat1[i])) continue;
      if (f.seg2 && !f.seg2.has(m.seg2[i])) continue;
      if (f.theme && !f.theme.has(m.theme[i])) continue;
      out.push(i);
    }
    return Uint32Array.from(out);
  },

  totals(idx) {
    const m = CRM.model;
    const acc = this.emptyAcc();
    for (let k = 0; k < idx.length; k++) this.addTo(acc, m, idx[k]);
    return acc;
  },

  /* keyOf(i) → 키별 누적 Map */
  rollup(idx, keyOf) {
    const m = CRM.model;
    const map = new Map();
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k];
      const key = keyOf(i);
      let acc = map.get(key);
      if (!acc) { acc = this.emptyAcc(); map.set(key, acc); }
      this.addTo(acc, m, i);
    }
    return map;
  },

  /* (버킷, 시리즈) 2단 rollup → Map<bucket, Map<series, acc>> */
  rollup2(idx, bucketOf, seriesOf) {
    const m = CRM.model;
    const map = new Map();
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k];
      const b = bucketOf(i);
      let inner = map.get(b);
      if (!inner) { inner = new Map(); map.set(b, inner); }
      const s = seriesOf(i);
      let acc = inner.get(s);
      if (!acc) { acc = this.emptyAcc(); inner.set(s, acc); }
      this.addTo(acc, m, i);
    }
    return map;
  },

  /* 세분화별 버킷 키 함수 */
  bucketFn(gran) {
    const m = CRM.model;
    if (gran === "year") return (i) => m.dateY[m.d[i]];
    if (gran === "month") return (i) => m.dateYM[m.d[i]];
    if (gran === "week") return (i) => m.dateYW[m.d[i]];
    return (i) => m.d[i]; // day
  },

  /* 누적치 → 지표값 (분모 0 → null) */
  metricValue(acc, id) {
    if (!acc) return null;
    const def = CRM.METRICS[id];
    if (def.kind === "count" || def.kind === "krw") return acc[id];
    const den = acc[def.den];
    if (!den) return null;
    return acc[def.num] / den;
  },

  formatMetric(id, v, compact) {
    if (v == null || !isFinite(v)) return "-";
    const def = CRM.METRICS[id];
    if (def.kind === "count") return CRM.fmt.int(v);
    if (def.kind === "krw") return compact ? CRM.fmt.krw(v) : CRM.fmt.krwFull(v);
    if (def.kind === "krwder") return compact ? CRM.fmt.krw(v) : CRM.fmt.krwFull(v);
    if (id === "roas") return CRM.fmt.pct(v, 0);
    return CRM.fmt.pct(v, 2);
  },
};
