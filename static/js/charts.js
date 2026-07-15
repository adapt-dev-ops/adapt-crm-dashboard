/* Chart.js 팩토리 + 탭별 차트 구성 (dataviz 레퍼런스 팔레트) */
window.CRM = window.CRM || {};

CRM.charts = (function () {
  const COLOR = {
    surface: "#fcfcfb",
    grid: "#e1e0d9",
    baseline: "#c3c2b7",
    muted: "#898781",
    ink: "#0b0b0b",
    gray: "#898781",
    slots: ["#2a78d6", "#1baf7a", "#eda100", "#008300", "#4a3aa7", "#e34948", "#e87ba4", "#eb6834"],
  };
  /* 캠페인 카테고리 고정 색 (전 탭 공통 — 필터로 바뀌지 않음) */
  const CAT_COLOR = { 0: "#2a78d6", 1: "#1baf7a", 2: "#eda100" };
  const CAT_LABEL = { 0: "루틴", 1: "데일리", 2: "스팟" };
  /* 그룹(sub) 고정 색 — dims.sub 라벨 기준 */
  const SUB_COLOR = {
    "루틴": "#2a78d6", "미도달": "#898781",
    "장바구니": "#2a78d6", "방문이탈": "#1baf7a", "주문서이탈": "#eda100", "첫구매": "#008300",
    "재구매": "#4a3aa7", "관심상품미구매": "#e34948",
    "외부몰": "#2a78d6", "기타": "#898781",
  };

  let instances = [];
  function destroyAll() {
    instances.forEach((c) => c.destroy());
    instances = [];
  }
  function make(canvas, cfg) {
    const ch = new Chart(canvas, cfg);
    instances.push(ch);
    return ch;
  }

  function setupDefaults() {
    const d = Chart.defaults;
    d.font.family = 'system-ui, -apple-system, "Segoe UI", "Malgun Gothic", sans-serif';
    d.font.size = 11.5;
    d.color = COLOR.muted;
    d.animation = false;
    d.responsive = true;
    d.maintainAspectRatio = false;
    d.plugins.legend.position = "bottom";
    d.plugins.legend.labels.boxWidth = 10;
    d.plugins.legend.labels.boxHeight = 10;
    d.plugins.legend.labels.padding = 12;
    d.plugins.tooltip.padding = 10;
    d.plugins.tooltip.cornerRadius = 8;
    d.plugins.tooltip.titleFont = { weight: "600" };
  }

  /* ---------- 포맷 헬퍼 ---------- */
  function metricAxisFmt(metricId) {
    const kind = CRM.METRICS[metricId].kind;
    if (kind === "rate") return (v) => (v * 100).toFixed(v < 0.01 ? 2 : 1) + "%";
    if (kind === "ratio") return (v) => (v * 100).toFixed(0) + "%";
    return (v) => CRM.fmt.axis(v);
  }
  function metricTipFmt(metricId) {
    return (v) => CRM.agg.formatMetric(metricId, v, true);
  }

  /* ---------- 카드 골격 ---------- */
  function card(grid, opts) {
    const c = CRM.el("div", "card" + (opts.span2 ? " span2" : ""));
    const head = CRM.el("div", "card-head");
    head.append(CRM.el("h3", "", opts.title));
    const tools = CRM.el("div", "card-tools");
    head.append(tools);
    c.append(head);
    grid.append(c);
    return { root: c, tools };
  }
  function canvasIn(cardRoot, cls) {
    const wrap = CRM.el("div", "chart-wrap" + (cls ? " " + cls : ""));
    const cv = document.createElement("canvas");
    wrap.append(cv);
    cardRoot.append(wrap);
    return cv;
  }
  function noteIn(cardRoot, text) {
    cardRoot.append(CRM.el("div", "card-note", text));
  }
  function metricSelect(tools, current, onChange, ids) {
    const sel = document.createElement("select");
    sel.className = "mini-select";
    (ids || Object.keys(CRM.METRICS)).forEach((id) => {
      const o = document.createElement("option");
      o.value = id;
      o.textContent = CRM.METRICS[id].label;
      if (id === current) o.selected = true;
      sel.append(o);
    });
    sel.addEventListener("change", () => onChange(sel.value));
    tools.append(sel);
    return sel;
  }

  /* ---------- ① 시계열 추이 (지표 칩 + 시리즈 분해) ---------- */
  function timeSeriesCard(grid, idx, seriesOf, seriesMeta) {
    const state = CRM.state;
    const { root, tools } = card(grid, { title: "시계열 추이", span2: true });
    // 지표 칩
    const chips = CRM.el("div", "chips");
    CRM.TS_METRICS.forEach((id) => {
      const b = CRM.el("button", "chip" + (state.tsMetric === id ? " on" : ""), CRM.METRICS[id].label);
      b.addEventListener("click", () => {
        state.tsMetric = id;
        CRM.app.persist();
        CRM.app.renderView();
      });
      chips.append(b);
    });
    tools.append(chips);

    const metric = state.tsMetric;
    const def = CRM.METRICS[metric];
    const gran = state.gran[state.tab];
    const bucketOf = CRM.agg.bucketFn(gran);
    const cv = canvasIn(root, "tall");

    const additive = def.kind === "count" || def.kind === "krw";
    let cfg;
    if (additive) {
      const map = CRM.agg.rollup2(idx, bucketOf, seriesOf);
      const buckets = Array.from(map.keys()).sort((a, b) => a - b);
      const labels = buckets.map((k) => CRM.fmt.bucketLabel(gran, k));
      // 등장하는 시리즈만
      const present = new Set();
      map.forEach((inner) => inner.forEach((_, s) => present.add(s)));
      const sKeys = seriesMeta.order.filter((s) => present.has(s));
      const manyBars = buckets.length > 60;
      const datasets = sKeys.map((s, si) => ({
        label: seriesMeta.label(s),
        data: buckets.map((b) => {
          const acc = map.get(b).get(s);
          return acc ? acc[metric] : 0;
        }),
        backgroundColor: seriesMeta.color(s),
        borderColor: COLOR.surface,
        borderWidth: manyBars || sKeys.length === 1 ? 0 : 2,
        borderRadius: si === sKeys.length - 1 ? 3 : 0,
        borderSkipped: "start",
        maxBarThickness: 24,
        stack: "s",
      }));
      cfg = {
        type: "bar",
        data: { labels, datasets },
        options: {
          plugins: {
            legend: { display: datasets.length >= 2 },
            tooltip: {
              mode: "index",
              intersect: false,
              callbacks: {
                label: (ctx) => " " + ctx.dataset.label + ": " + metricTipFmt(metric)(ctx.parsed.y),
                footer: (items) => {
                  if (items.length < 2) return "";
                  const total = items.reduce((s, it) => s + it.parsed.y, 0);
                  return "합계: " + metricTipFmt(metric)(total);
                },
              },
            },
          },
          scales: {
            x: { stacked: true, grid: { display: false }, border: { color: COLOR.baseline }, ticks: { maxRotation: 0, autoSkip: true } },
            y: { stacked: true, grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: metricAxisFmt(metric) } },
          },
        },
      };
    } else {
      // 비율 지표 → 단일 라인 (집계 레벨 계산)
      const map = CRM.agg.rollup(idx, bucketOf);
      const buckets = Array.from(map.keys()).sort((a, b) => a - b);
      const labels = buckets.map((k) => CRM.fmt.bucketLabel(gran, k));
      const data = buckets.map((b) => CRM.agg.metricValue(map.get(b), metric));
      cfg = {
        type: "line",
        data: {
          labels,
          datasets: [{
            label: def.label,
            data,
            borderColor: COLOR.slots[0],
            backgroundColor: "rgba(42,120,214,0.08)",
            fill: true,
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            pointHitRadius: 16,
            tension: 0.25,
            spanGaps: true,
          }],
        },
        options: {
          plugins: {
            legend: { display: false },
            tooltip: {
              mode: "index", intersect: false,
              callbacks: { label: (ctx) => " " + def.label + ": " + metricTipFmt(metric)(ctx.parsed.y) },
            },
          },
          scales: {
            x: { grid: { display: false }, border: { color: COLOR.baseline }, ticks: { maxRotation: 0, autoSkip: true } },
            y: { grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: metricAxisFmt(metric) } },
          },
        },
      };
    }
    make(cv, cfg);
  }

  /* ---------- 가로 막대: 차원별 성과 (지표 선택) ---------- */
  function dimBarCard(grid, idx, opts) {
    const state = CRM.state;
    const key = opts.cardKey;
    if (!state.cardMetric[key]) state.cardMetric[key] = opts.defaultMetric || "revenue";
    const metric = state.cardMetric[key];
    const { root, tools } = card(grid, { title: opts.title });
    metricSelect(tools, metric, (v) => {
      state.cardMetric[key] = v;
      CRM.app.persist();
      CRM.app.renderView();
    });
    const m = CRM.model;
    const dimLabels = m.dims[opts.dim];
    const col = m[opts.dim];
    const map = CRM.agg.rollup(idx, (i) => col[i]);
    let rows = Array.from(map.entries())
      .map(([code, acc]) => ({ label: dimLabels[code], acc, v: CRM.agg.metricValue(acc, metric) }))
      .filter((r) => r.v != null);
    if (opts.excludeUnknown) rows = rows.filter((r) => r.label !== "(미지정)");
    rows.sort((a, b) => b.v - a.v);
    if (opts.topN) rows = rows.slice(0, opts.topN);

    if (!rows.length) {
      root.append(CRM.el("div", "empty-state",
        opts.excludeUnknown ? "표시할 데이터가 없습니다 (해당 기간 행이 모두 미지정)" : "표시할 데이터가 없습니다"));
      return;
    }
    const cv = canvasIn(root);
    make(cv, {
      type: "bar",
      data: {
        labels: rows.map((r) => r.label.length > 16 ? r.label.slice(0, 16) + "…" : r.label),
        datasets: [{
          data: rows.map((r) => r.v),
          backgroundColor: COLOR.slots[0],
          borderRadius: 4,
          borderSkipped: "start",
          maxBarThickness: 20,
        }],
      },
      options: {
        indexAxis: "y",
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => rows[items[0].dataIndex].label,
              label: (ctx) => {
                const r = rows[ctx.dataIndex];
                const lines = [" " + CRM.METRICS[metric].label + ": " + metricTipFmt(metric)(r.v)];
                return lines;
              },
              footer: (items) => {
                const r = rows[items[0].dataIndex];
                return ["발송 " + CRM.fmt.int(r.acc.sent) + " · 매출 " + CRM.fmt.krw(r.acc.revenue) +
                        " · ROAS " + CRM.agg.formatMetric("roas", CRM.agg.metricValue(r.acc, "roas"), true)];
              },
            },
          },
        },
        scales: {
          x: { grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: metricAxisFmt(metric) } },
          y: { grid: { display: false }, border: { color: COLOR.baseline } },
        },
      },
    });
    if (opts.note) noteIn(root, opts.note);
  }

  /* ---------- 미도달률 추이 (루틴) ---------- */
  function unreachedRateCard(grid, idx) {
    const state = CRM.state;
    const m = CRM.model;
    const subUnreached = m.dims.sub.indexOf("미도달");
    const gran = state.gran[state.tab];
    const bucketOf = CRM.agg.bucketFn(gran);
    const { root } = card(grid, { title: "미도달률 추이" });

    const totalMap = CRM.agg.rollup(idx, bucketOf);
    const unrMap = new Map();
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k];
      if (m.sub[i] !== subUnreached) continue;
      const b = bucketOf(i);
      unrMap.set(b, (unrMap.get(b) || 0) + m.sent[i]);
    }
    const buckets = Array.from(totalMap.keys()).sort((a, b) => a - b);
    const data = buckets.map((b) => {
      const tot = totalMap.get(b).sent;
      return tot ? (unrMap.get(b) || 0) / tot : null;
    });
    if (!unrMap.size) {
      root.append(CRM.el("div", "empty-state", "해당 기간에 미도달 발송이 없습니다"));
      return;
    }
    // 기간 전체 미도달률
    const acc = CRM.agg.totals(idx);
    let unrTotal = 0;
    for (let k = 0; k < idx.length; k++) if (m.sub[idx[k]] === subUnreached) unrTotal += m.sent[idx[k]];
    const overall = acc.sent ? unrTotal / acc.sent : null;

    const cv = canvasIn(root);
    make(cv, {
      type: "line",
      data: {
        labels: buckets.map((k) => CRM.fmt.bucketLabel(gran, k)),
        datasets: [{
          data,
          borderColor: COLOR.gray,
          backgroundColor: "rgba(137,135,129,0.10)",
          fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHitRadius: 16,
          tension: 0.25, spanGaps: true,
        }],
      },
      options: {
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: "index", intersect: false,
            callbacks: { label: (ctx) => " 미도달률: " + CRM.fmt.pct(ctx.parsed.y) },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { color: COLOR.baseline }, ticks: { maxRotation: 0, autoSkip: true } },
          y: { min: 0, suggestedMax: 0.05, grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: (v) => (v * 100).toFixed(1) + "%" } },
        },
      },
    });
    noteIn(root, "기간 전체 미도달률: " + CRM.fmt.pct(overall) + " (미도달 발송 ÷ 전체 발송)");
  }

  /* ---------- 스몰 멀티플: 그룹별 비율 지표 비교 ---------- */
  function rateMultiplesCard(grid, idx, opts) {
    const { root } = card(grid, { title: opts.title, span2: !!opts.span2 });
    const map = CRM.agg.rollup(idx, opts.keyOf);
    const rows = opts.rows.filter((r) => map.has(r.key));
    if (!rows.length) {
      root.append(CRM.el("div", "empty-state", "표시할 데이터가 없습니다"));
      return;
    }
    const wrap = CRM.el("div", "multi-wrap");
    root.append(wrap);
    ["ctr", "cvr", "roas"].forEach((metric) => {
      const mini = CRM.el("div", "mini");
      mini.append(CRM.el("h4", "", CRM.METRICS[metric].label));
      const cwrap = CRM.el("div", "mini-canvas");
      const cv = document.createElement("canvas");
      cwrap.append(cv);
      mini.append(cwrap);
      wrap.append(mini);
      const vals = rows.map((r) => CRM.agg.metricValue(map.get(r.key), metric));
      make(cv, {
        type: "bar",
        data: {
          labels: rows.map((r) => r.label),
          datasets: [{
            data: vals,
            backgroundColor: rows.map((r) => r.color),
            borderRadius: 4, borderSkipped: "start", maxBarThickness: 18,
          }],
        },
        options: {
          indexAxis: "y",
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (ctx) => " " + CRM.agg.formatMetric(metric, ctx.parsed.x, true) } },
          },
          scales: {
            x: { grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: metricAxisFmt(metric) } },
            y: { grid: { display: false }, border: { color: COLOR.baseline } },
          },
        },
      });
    });
    if (opts.note) noteIn(root, opts.note);
  }

  /* ---------- 요약 미니표 (행 = 엔티티, 열 = KPI 9종) ---------- */
  function summaryTableCard(grid, idx, opts) {
    const { root } = card(grid, { title: opts.title, span2: !!opts.span2 });
    const wrap = CRM.el("div", "summary-table-wrap");
    const table = CRM.el("table", "summary-table");
    const thead = CRM.el("thead");
    const hr = CRM.el("tr");
    hr.append(CRM.el("th", "", opts.entityLabel));
    CRM.KPI_METRICS.forEach((id) => hr.append(CRM.el("th", "", CRM.METRICS[id].label)));
    thead.append(hr);
    table.append(thead);

    const map = CRM.agg.rollup(idx, opts.keyOf);
    const tbody = CRM.el("tbody");
    const totalAcc = CRM.agg.emptyAcc();
    opts.rows.forEach((r) => {
      const acc = map.get(r.key);
      if (!acc) return;
      ["sent", "clicks", "conv", "revenue", "cost", "rows"].forEach((k) => (totalAcc[k] += acc[k]));
      const tr = CRM.el("tr");
      const td0 = CRM.el("td");
      const sw = CRM.el("span", "swatch");
      sw.style.background = r.color;
      td0.append(sw, document.createTextNode(r.label));
      tr.append(td0);
      CRM.KPI_METRICS.forEach((id) => tr.append(CRM.el("td", "", CRM.agg.formatMetric(id, CRM.agg.metricValue(acc, id), true))));
      tbody.append(tr);
    });
    if (opts.totalRow) {
      const tr = CRM.el("tr", "total-row");
      tr.append(CRM.el("td", "", "합계"));
      CRM.KPI_METRICS.forEach((id) => tr.append(CRM.el("td", "", CRM.agg.formatMetric(id, CRM.agg.metricValue(totalAcc, id), true))));
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    root.append(wrap);
  }

  /* ---------- 발송형태 구성 (100% 스택 단일 가로 막대) ---------- */
  function sendMixCard(grid, idx) {
    const m = CRM.model;
    const { root } = card(grid, { title: "발송형태 구성 (발송건수 기준)" });
    const map = CRM.agg.rollup(idx, (i) => m.send[i]);
    let rows = Array.from(map.entries())
      .map(([code, acc]) => ({ label: m.dims.send[code], sent: acc.sent }))
      .sort((a, b) => b.sent - a.sent);
    const total = rows.reduce((s, r) => s + r.sent, 0) || 1;
    if (rows.length > 5) {
      const rest = rows.slice(4).reduce((s, r) => s + r.sent, 0);
      rows = rows.slice(0, 4);
      rows.push({ label: "기타", sent: rest });
    }
    const cv = canvasIn(root, "short");
    make(cv, {
      type: "bar",
      data: {
        labels: [""],
        datasets: rows.map((r, i) => ({
          label: r.label,
          data: [(r.sent / total) * 100],
          backgroundColor: r.label === "기타" ? COLOR.gray : COLOR.slots[i],
          borderColor: COLOR.surface,
          borderWidth: 2,
          maxBarThickness: 26,
        })),
      },
      options: {
        indexAxis: "y",
        plugins: {
          legend: { display: true },
          tooltip: {
            callbacks: {
              label: (ctx) => " " + ctx.dataset.label + ": " + ctx.parsed.x.toFixed(1) + "% (" +
                CRM.fmt.int(rows[ctx.datasetIndex].sent) + "건)",
            },
          },
        },
        scales: {
          x: { stacked: true, min: 0, max: 100, grid: { display: false }, border: { display: false }, ticks: { callback: (v) => v + "%" } },
          y: { stacked: true, grid: { display: false }, border: { display: false } },
        },
      },
    });
  }

  /* ---------- 매출 vs 비용 (전체 통합, 동일 원화 축) ---------- */
  function revCostCard(grid, idx) {
    const state = CRM.state;
    const gran = state.gran[state.tab];
    const bucketOf = CRM.agg.bucketFn(gran);
    const { root } = card(grid, { title: "매출 vs 비용" });
    const map = CRM.agg.rollup(idx, bucketOf);
    const buckets = Array.from(map.keys()).sort((a, b) => a - b);
    const cv = canvasIn(root);
    make(cv, {
      type: "bar",
      data: {
        labels: buckets.map((k) => CRM.fmt.bucketLabel(gran, k)),
        datasets: [
          { label: "매출", data: buckets.map((b) => map.get(b).revenue), backgroundColor: COLOR.slots[0], borderRadius: 3, borderSkipped: "start", maxBarThickness: 16 },
          { label: "비용", data: buckets.map((b) => map.get(b).cost), backgroundColor: COLOR.slots[4], borderRadius: 3, borderSkipped: "start", maxBarThickness: 16 },
        ],
      },
      options: {
        plugins: {
          legend: { display: true },
          tooltip: {
            mode: "index", intersect: false,
            callbacks: {
              label: (ctx) => " " + ctx.dataset.label + ": " + CRM.fmt.krw(ctx.parsed.y),
              footer: (items) => {
                const acc = map.get(buckets[items[0].dataIndex]);
                return "ROAS: " + CRM.agg.formatMetric("roas", CRM.agg.metricValue(acc, "roas"), true);
              },
            },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { color: COLOR.baseline }, ticks: { maxRotation: 0, autoSkip: true } },
          y: { grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: (v) => CRM.fmt.axis(v) } },
        },
      },
    });
  }

  /* ---------- 브랜드 × 카테고리 스택 가로 막대 (전체 통합) ---------- */
  function brandByCatCard(grid, idx) {
    const m = CRM.model;
    const state = CRM.state;
    if (!state.cardMetric.brandCat) state.cardMetric.brandCat = "revenue";
    const metric = state.cardMetric.brandCat;
    const { root, tools } = card(grid, { title: "브랜드 × 캠페인" });
    metricSelect(tools, metric, (v) => {
      state.cardMetric.brandCat = v;
      CRM.app.persist();
      CRM.app.renderView();
    }, ["sent", "clicks", "conv", "revenue", "cost"]);

    const map = CRM.agg.rollup2(idx, (i) => m.brand[i], (i) => m.tab[i]);
    let brands = Array.from(map.keys()).map((code) => {
      let total = 0;
      map.get(code).forEach((acc) => (total += acc[metric]));
      return { code, total };
    }).sort((a, b) => b.total - a.total).slice(0, 8);

    const cv = canvasIn(root);
    make(cv, {
      type: "bar",
      data: {
        labels: brands.map((b) => m.dims.brand[b.code]),
        datasets: [0, 1, 2].map((tab) => ({
          label: CAT_LABEL[tab],
          data: brands.map((b) => {
            const acc = map.get(b.code).get(tab);
            return acc ? acc[metric] : 0;
          }),
          backgroundColor: CAT_COLOR[tab],
          borderColor: COLOR.surface,
          borderWidth: 2,
          maxBarThickness: 20,
        })),
      },
      options: {
        indexAxis: "y",
        plugins: {
          legend: { display: true },
          tooltip: {
            mode: "index", intersect: false,
            callbacks: { label: (ctx) => " " + ctx.dataset.label + ": " + metricTipFmt(metric)(ctx.parsed.x) },
          },
        },
        scales: {
          x: { stacked: true, grid: { color: COLOR.grid }, border: { display: false }, ticks: { callback: metricAxisFmt(metric) } },
          y: { stacked: true, grid: { display: false }, border: { color: COLOR.baseline } },
        },
      },
    });
  }

  /* ---------- 탭별 대시보드 구성 ---------- */
  function subRows(labels) {
    const m = CRM.model;
    return labels.map((label) => ({
      key: m.dims.sub.indexOf(label),
      label,
      color: SUB_COLOR[label] || COLOR.gray,
    })).filter((r) => r.key >= 0);
  }

  function renderTab(container, idx) {
    const m = CRM.model;
    const state = CRM.state;
    const grid = CRM.el("div", "chart-grid");
    container.append(grid);
    const subOf = (i) => m.sub[i];
    const seriesSub = (labels) => ({
      order: labels.map((l) => m.dims.sub.indexOf(l)).filter((c) => c >= 0),
      label: (s) => m.dims.sub[s],
      color: (s) => SUB_COLOR[m.dims.sub[s]] || COLOR.gray,
    });

    if (state.tab === "routine") {
      timeSeriesCard(grid, idx, subOf, seriesSub(["루틴", "미도달"]));
      unreachedRateCard(grid, idx);
      dimBarCard(grid, idx, { cardKey: "rBrand", title: "브랜드별 성과", dim: "brand" });
      const segRows = Array.from(CRM.agg.rollup(idx, (i) => m.seg2[i]).entries())
        .map(([code, acc]) => ({ key: code, label: m.dims.seg2[code], color: COLOR.slots[0], sent: acc.sent }))
        .filter((r) => r.label !== "(미지정)")
        .sort((a, b) => b.sent - a.sent).slice(0, 8)
        .map((r) => ({ ...r, label: r.label.length > 12 ? r.label.slice(0, 12) + "…" : r.label }));
      rateMultiplesCard(grid, idx, {
        title: "2차 세그먼트별 효율 (상위 8)", span2: true,
        keyOf: (i) => m.seg2[i], rows: segRows, note: "2차 미지정 행 제외",
      });
      dimBarCard(grid, idx, { cardKey: "rPromo", title: "TOP 10 프로모션", dim: "promo", topN: 10, excludeUnknown: true, note: "프로모션 미지정 행 제외" });
      sendMixCard(grid, idx);
    } else if (state.tab === "daily") {
      const GROUPS = ["장바구니", "방문이탈", "주문서이탈", "첫구매", "재구매", "관심상품미구매", "기타"];
      timeSeriesCard(grid, idx, subOf, seriesSub(GROUPS));
      summaryTableCard(grid, idx, {
        title: "그룹별 성과 요약", span2: true, entityLabel: "그룹",
        keyOf: subOf, rows: subRows(GROUPS), totalRow: true,
      });
      rateMultiplesCard(grid, idx, {
        title: "그룹별 효율 비교", span2: true,
        keyOf: subOf, rows: subRows(GROUPS),
      });
      dimBarCard(grid, idx, { cardKey: "dBrand", title: "브랜드별 성과", dim: "brand" });
      dimBarCard(grid, idx, { cardKey: "dPromo", title: "TOP 10 프로모션", dim: "promo", topN: 10, excludeUnknown: true, note: "프로모션 미지정 행 제외" });
      sendMixCard(grid, idx);
    } else if (state.tab === "spot") {
      const GROUPS = ["외부몰", "기타"];
      timeSeriesCard(grid, idx, subOf, seriesSub(GROUPS));
      summaryTableCard(grid, idx, {
        title: "외부몰 vs 기타 성과 요약", span2: true, entityLabel: "구분",
        keyOf: subOf, rows: subRows(GROUPS), totalRow: true,
      });
      dimBarCard(grid, idx, { cardKey: "sPromo", title: "TOP 10 프로모션", dim: "promo", topN: 10, excludeUnknown: true, note: "프로모션 미지정 행 제외" });
      dimBarCard(grid, idx, { cardKey: "sBrand", title: "브랜드별 성과", dim: "brand" });
      dimBarCard(grid, idx, { cardKey: "sBenefit", title: "혜택별 성과", dim: "benefit", topN: 10, excludeUnknown: true, note: "혜택 미지정 행 제외" });
      sendMixCard(grid, idx);
    } else {
      // 전체 통합: 캠페인 3종 비교
      const tabOf = (i) => m.tab[i];
      const catRows = [0, 1, 2].map((t) => ({ key: t, label: CAT_LABEL[t], color: CAT_COLOR[t] }));
      timeSeriesCard(grid, idx, tabOf, {
        order: [0, 1, 2],
        label: (s) => CAT_LABEL[s],
        color: (s) => CAT_COLOR[s],
      });
      summaryTableCard(grid, idx, {
        title: "캠페인별 성과 요약", span2: true, entityLabel: "캠페인",
        keyOf: tabOf, rows: catRows, totalRow: true,
      });
      rateMultiplesCard(grid, idx, {
        title: "캠페인별 효율 비교", span2: true,
        keyOf: tabOf, rows: catRows,
      });
      brandByCatCard(grid, idx);
      revCostCard(grid, idx);
      sendMixCard(grid, idx);
    }
  }

  return { setupDefaults, destroyAll, renderTab };
})();
