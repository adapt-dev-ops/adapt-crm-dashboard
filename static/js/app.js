/* 상태 모델 + 탭 라우팅 + 렌더 오케스트레이션 + 상태 저장 */
window.CRM = window.CRM || {};

CRM.app = (function () {
  const LS_KEY = "crmDash.v1";
  const GRAN_IDS = [["year", "연"], ["month", "월"], ["week", "주"], ["day", "일"]];
  const TAB_TITLES = { routine: "루틴 캠페인", daily: "데일리 캠페인", spot: "스팟 캠페인", all: "전체 통합" };

  function defaultState() {
    return {
      tab: "routine",
      gran: { routine: "day", daily: "day", spot: "month", all: "day" },
      includeEmployee: false,
      range: { preset: "30d", from: null, to: null },
      filters: { brand: null, promo: null, send: null, cat1: null, seg2: null, theme: null },
      tsMetric: "sent",
      cardMetric: {},
      table: { sortKey: "date", sortDir: -1, page: 0, pageSize: 50, search: "" },
    };
  }
  CRM.state = defaultState();

  /* ---------- 상태 저장/복원 (필터는 라벨 기준 — 갱신 후에도 유효) ---------- */
  function filterLabels() {
    const out = {};
    Object.entries(CRM.state.filters).forEach(([k, set]) => {
      out[k] = set ? Array.from(set).map((code) => CRM.model.dims[k][code]) : null;
    });
    return out;
  }
  function applyFilterLabels(labelMap) {
    Object.keys(CRM.state.filters).forEach((k) => {
      const labels = labelMap && labelMap[k];
      if (!labels || !labels.length) { CRM.state.filters[k] = null; return; }
      const set = new Set();
      labels.forEach((l) => {
        const code = CRM.model.dims[k].indexOf(l);
        if (code >= 0) set.add(code);
      });
      CRM.state.filters[k] = set.size ? set : null;
    });
  }
  function persist() {
    try {
      const s = CRM.state;
      localStorage.setItem(LS_KEY, JSON.stringify({
        tab: s.tab, gran: s.gran, includeEmployee: s.includeEmployee,
        range: s.range, filters: filterLabels(), tsMetric: s.tsMetric,
        cardMetric: s.cardMetric,
        table: { sortKey: s.table.sortKey, sortDir: s.table.sortDir, pageSize: s.table.pageSize },
      }));
    } catch (e) { /* localStorage 불가 환경 무시 */ }
  }
  function restore() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || "null"); } catch (e) { /* ignore */ }
    const s = CRM.state;
    if (saved) {
      if (TAB_TITLES[saved.tab]) s.tab = saved.tab;
      if (saved.gran) Object.keys(s.gran).forEach((k) => { if (saved.gran[k]) s.gran[k] = saved.gran[k]; });
      s.includeEmployee = !!saved.includeEmployee;
      if (saved.range && saved.range.preset) s.range = saved.range;
      if (CRM.METRICS[saved.tsMetric]) s.tsMetric = saved.tsMetric;
      if (saved.cardMetric) s.cardMetric = saved.cardMetric;
      if (saved.table) Object.assign(s.table, saved.table);
      applyFilterLabels(saved.filters);
    }
    // URL 해시가 있으면 탭 우선
    const hashTab = location.hash.replace("#", "");
    if (TAB_TITLES[hashTab]) s.tab = hashTab;
  }

  /* ---------- 헤더/배너/푸터 ---------- */
  function syncHeader() {
    const meta = CRM.model.meta;
    const chip = document.getElementById("meta-chip");
    chip.hidden = false;
    chip.textContent = "데이터 기준 " + meta.fetchedAt + " · " + meta.rowCount.toLocaleString("ko-KR") + "행";
    chip.classList.toggle("stale", !!meta.stale);
    if (meta.stale) chip.textContent += " (이전 데이터)";
    document.getElementById("emp-toggle").checked = CRM.state.includeEmployee;

    const banner = document.getElementById("banner-root");
    banner.textContent = "";
    if (meta.stale) {
      const b = CRM.el("div", "banner warn");
      b.append(CRM.el("span", "", "⚠ 최신 데이터를 가져오지 못해 " + meta.fetchedAt + " 기준 데이터를 표시 중입니다." +
        (meta.error ? " (" + meta.error + ")" : "")));
      const retry = CRM.el("button", "btn", "다시 시도");
      retry.addEventListener("click", refresh);
      b.append(retry);
      banner.append(b);
    }
  }

  function syncFooter() {
    const meta = CRM.model.meta;
    const foot = document.getElementById("foot");
    foot.textContent = "";
    const parts = [
      "데이터: " + meta.dateMin + " ~ " + meta.dateMax,
      "전체 " + meta.rowCount.toLocaleString("ko-KR") + "행",
      CRM.state.includeEmployee ? "직원 발송 포함" : "직원 발송 제외 중",
    ];
    if (meta.dropped) parts.push("날짜 오류로 제외된 행 " + meta.dropped + "건");
    foot.append(CRM.el("div", "", parts.join(" · ")));
    (meta.warnings || []).forEach((w) => foot.append(CRM.el("div", "", "경고: " + w)));
  }

  /* ---------- KPI ---------- */
  function renderKpis(container, idx) {
    const acc = CRM.agg.totals(idx);
    const grid = CRM.el("div", "kpi-grid");
    CRM.KPI_METRICS.forEach((id) => {
      const v = CRM.agg.metricValue(acc, id);
      const tile = CRM.el("div", "kpi");
      tile.append(CRM.el("div", "k-label", CRM.METRICS[id].label));
      const val = CRM.el("div", "k-value", CRM.agg.formatMetric(id, v, true));
      tile.append(val);
      let sub = "";
      if (id === "sent") sub = idx.length.toLocaleString("ko-KR") + "회 발송";
      else if (id === "ctr") sub = "클릭 " + CRM.fmt.int(acc.clicks);
      else if (id === "revenue" || id === "cost") sub = CRM.fmt.krwFull(acc[id]);
      else if (id === "aov") sub = v != null ? CRM.fmt.krwFull(v) : "";
      if (sub) tile.append(CRM.el("div", "k-sub", sub));
      grid.append(tile);
    });
    container.append(grid);
  }

  /* ---------- 메인 렌더 ---------- */
  function renderView() {
    const state = CRM.state;
    const view = document.getElementById("view");
    CRM.charts.destroyAll();
    view.textContent = "";

    const [from, to] = CRM.filters.resolveRange(state.range);
    state.rangeFrom = from;
    state.rangeTo = to;
    const idx = CRM.agg.filteredIdx(state);
    CRM.lastIdx = idx;

    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.tab === state.tab));

    // ① 상세 표
    CRM.table.render(view, idx);

    if (!idx.length) {
      const empty = CRM.el("div", "card");
      empty.append(CRM.el("div", "empty-state", "선택한 조건에 맞는 데이터가 없습니다. 기간이나 필터를 조정해 보세요."));
      view.append(empty);
      syncFooter();
      return;
    }

    // ② KPI
    renderKpis(view, idx);

    // ③ 세분화 토글 + 차트
    const head = CRM.el("div", "section-head");
    head.append(CRM.el("h2", "", TAB_TITLES[state.tab] + " 대시보드"));
    const seg = CRM.el("div", "seg");
    GRAN_IDS.forEach(([id, label]) => {
      const b = CRM.el("button", state.gran[state.tab] === id ? "on" : "", label);
      b.addEventListener("click", () => {
        state.gran[state.tab] = id;
        persist();
        renderView();
      });
      seg.append(b);
    });
    head.append(seg);
    view.append(head);

    CRM.charts.renderTab(view, idx);
    syncFooter();
  }

  /* ---------- 상태 변경 진입점 (필터 UI에서 호출) ---------- */
  let debounceTimer = null;
  function onStateChange(opts) {
    persist();
    if (opts && opts.debounce) {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(renderView, 150);
    } else {
      renderView();
    }
  }

  /* ---------- 새로고침 ---------- */
  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    const btn = document.getElementById("refresh-btn");
    const view = document.getElementById("view");
    btn.disabled = true;
    btn.textContent = "갱신 중…";
    view.classList.add("dimmed");
    const savedFilters = filterLabels();
    try {
      await CRM.loadData(true);
      applyFilterLabels(savedFilters);
      CRM.filters.build();
      syncHeader();
      renderView();
    } catch (e) {
      const banner = document.getElementById("banner-root");
      banner.textContent = "";
      const b = CRM.el("div", "banner error");
      b.append(CRM.el("span", "", "데이터를 불러오지 못했습니다: " + e.message));
      const retry = CRM.el("button", "btn", "다시 시도");
      retry.addEventListener("click", refresh);
      b.append(retry);
      banner.append(b);
    } finally {
      refreshing = false;
      btn.disabled = false;
      btn.textContent = "새로고침";
      view.classList.remove("dimmed");
    }
  }

  /* ---------- 부트스트랩 ---------- */
  async function bootstrap() {
    CRM.charts.setupDefaults();

    document.getElementById("tabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab");
      if (!btn) return;
      CRM.state.tab = btn.dataset.tab;
      CRM.state.table.page = 0;
      location.hash = btn.dataset.tab;
      persist();
      renderView();
    });
    document.getElementById("emp-toggle").addEventListener("change", (e) => {
      CRM.state.includeEmployee = e.target.checked;
      persist();
      renderView();
      syncFooter();
    });
    document.getElementById("refresh-btn").addEventListener("click", refresh);

    const loading = document.getElementById("loading");
    try {
      await CRM.loadData(false);
    } catch (e) {
      const text = document.getElementById("loading-text");
      text.textContent = "데이터를 불러오지 못했습니다: " + e.message;
      const retry = CRM.el("button", "btn btn-primary", "다시 시도");
      retry.style.marginTop = "12px";
      retry.addEventListener("click", () => location.reload());
      text.after(retry);
      return;
    }
    restore();
    CRM.filters.build();
    syncHeader();
    loading.hidden = true;
    renderView();
  }

  document.addEventListener("DOMContentLoaded", bootstrap);

  return { onStateChange, renderView, persist, refresh };
})();
