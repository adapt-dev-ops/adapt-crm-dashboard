/* 캠페인 상세 표: 정렬 / 검색 / 페이지네이션 / CSV / 문안 모달 */
window.CRM = window.CRM || {};

CRM.table = (function () {
  const PCT_COLS = { ctr: 1, cvr: 1, pr: 1, roas: 1 };

  function columns() {
    const m = CRM.model;
    const allTab = CRM.state.tab === "all";
    const rowRate = (i, num, den) => (m[den][i] ? m[num][i] / m[den][i] : null);
    return [
      { id: "date", label: "날짜", str: true, text: (i) => m.dates[m.d[i]], val: (i) => m.d[i] },
      { id: "brand", label: "브랜드", str: true, text: (i) => m.dims.brand[m.brand[i]] },
      { id: "promo", label: "프로모션", str: true, text: (i) => m.dims.promo[m.promo[i]] },
      { id: "send", label: "발송형태", str: true, text: (i) => m.dims.send[m.send[i]] },
      allTab
        ? { id: "group", label: "구분", str: true, text: (i) => m.dims.cat1[m.cat1[i]] }
        : { id: "group", label: "구분", str: true, text: (i) => m.dims.sub[m.sub[i]] },
      { id: "modet", label: "모수 상세", str: true, text: (i) => m.dims.modet[m.modet[i]] },
      { id: "sent", label: "발송건수", val: (i) => m.sent[i], fmt: CRM.fmt.int },
      { id: "clicks", label: "클릭수", val: (i) => m.clicks[i], fmt: CRM.fmt.int },
      { id: "ctr", label: "클릭률", val: (i) => rowRate(i, "clicks", "sent"), fmt: (v) => CRM.fmt.pct(v) },
      { id: "conv", label: "전환수", val: (i) => m.conv[i], fmt: CRM.fmt.int },
      { id: "cvr", label: "전환율", val: (i) => rowRate(i, "conv", "clicks"), fmt: (v) => CRM.fmt.pct(v) },
      { id: "pr", label: "구매율", val: (i) => rowRate(i, "conv", "sent"), fmt: (v) => CRM.fmt.pct(v) },
      { id: "revenue", label: "매출", val: (i) => m.revenue[i], fmt: CRM.fmt.int },
      { id: "cost", label: "비용", val: (i) => m.cost[i], fmt: CRM.fmt.int },
      { id: "roas", label: "ROAS", val: (i) => rowRate(i, "revenue", "cost"), fmt: (v) => CRM.fmt.pct(v, 0) },
      { id: "aov", label: "객단가", val: (i) => rowRate(i, "revenue", "conv"), fmt: CRM.fmt.int },
      { id: "cac", label: "CAC", val: (i) => rowRate(i, "cost", "conv"), fmt: CRM.fmt.int },
      { id: "copy", label: "문안", str: true, copy: true, text: (i) => m.dims.copyShort[m.copyId[i]] },
    ];
  }

  let refs = null; // 현재 렌더된 DOM 참조

  function applySearch(baseIdx, q) {
    if (!q) return Array.from(baseIdx);
    const m = CRM.model;
    const needle = q.toLowerCase();
    const dimHit = {};
    ["promo", "modet", "benefit", "theme", "brand", "copyShort"].forEach((d) => {
      dimHit[d] = m.dims[d].map((s) => s.toLowerCase().includes(needle));
    });
    const out = [];
    for (let k = 0; k < baseIdx.length; k++) {
      const i = baseIdx[k];
      if (dimHit.promo[m.promo[i]] || dimHit.modet[m.modet[i]] || dimHit.benefit[m.benefit[i]] ||
          dimHit.theme[m.theme[i]] || dimHit.brand[m.brand[i]] || dimHit.copyShort[m.copyId[i]]) {
        out.push(i);
      }
    }
    return out;
  }

  function sortRows(rows, cols) {
    const t = CRM.state.table;
    const col = cols.find((c) => c.id === t.sortKey) || cols[0];
    const dir = t.sortDir;
    if (col.str && !col.val) {
      rows.sort((a, b) => dir * col.text(a).localeCompare(col.text(b), "ko"));
    } else {
      const val = col.val;
      rows.sort((a, b) => {
        const va = val(a), vb = val(b);
        const na = va == null || !isFinite(va), nb = vb == null || !isFinite(vb);
        if (na && nb) return 0;
        if (na) return 1;
        if (nb) return -1;
        return dir * (va - vb);
      });
    }
    return rows;
  }

  function render(container, baseIdx) {
    const card = CRM.el("div", "card");
    const head = CRM.el("div", "card-head");
    head.append(CRM.el("h3", "", "캠페인 상세"));
    card.append(head);

    // 툴바
    const bar = CRM.el("div", "table-toolbar");
    const searchWrap = CRM.el("span", "search");
    const search = document.createElement("input");
    search.placeholder = "프로모션·모수·문안 검색…";
    search.value = CRM.state.table.search;
    searchWrap.append(search);
    const sizeSel = document.createElement("select");
    sizeSel.className = "mini-select";
    [25, 50, 100].forEach((n) => {
      const o = document.createElement("option");
      o.value = n; o.textContent = n + "행씩";
      if (CRM.state.table.pageSize === n) o.selected = true;
      sizeSel.append(o);
    });
    const csvBtn = CRM.el("button", "btn", "CSV 다운로드");
    const count = CRM.el("span", "row-count");
    bar.append(searchWrap, sizeSel, csvBtn, count);
    card.append(bar);

    const scroll = CRM.el("div", "table-scroll");
    const table = CRM.el("table", "dtable");
    scroll.append(table);
    card.append(scroll);

    const pager = CRM.el("div", "table-pager");
    card.append(pager);
    container.append(card);

    refs = { baseIdx, table, count, pager, search };

    let searchTimer = null;
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        CRM.state.table.search = search.value.trim();
        CRM.state.table.page = 0;
        update();
        CRM.app.persist();
      }, 200);
    });
    sizeSel.addEventListener("change", () => {
      CRM.state.table.pageSize = +sizeSel.value;
      CRM.state.table.page = 0;
      update();
      CRM.app.persist();
    });
    csvBtn.addEventListener("click", exportCsv);

    update();
  }

  function update() {
    if (!refs) return;
    const cols = columns();
    const t = CRM.state.table;
    const rows = sortRows(applySearch(refs.baseIdx, t.search), cols);
    const pageCount = Math.max(1, Math.ceil(rows.length / t.pageSize));
    if (t.page >= pageCount) t.page = pageCount - 1;
    const start = t.page * t.pageSize;
    const pageRows = rows.slice(start, start + t.pageSize);

    refs.count.textContent = rows.length.toLocaleString("ko-KR") + "행 중 " +
      (rows.length ? (start + 1).toLocaleString("ko-KR") + "–" + (start + pageRows.length).toLocaleString("ko-KR") : "0");

    // 헤더
    const table = refs.table;
    table.textContent = "";
    const thead = CRM.el("thead");
    const hr = CRM.el("tr");
    cols.forEach((c) => {
      const th = CRM.el("th", c.str ? "str" : "", c.label + " ");
      if (t.sortKey === c.id) th.append(CRM.el("span", "arrow", t.sortDir > 0 ? "▲" : "▼"));
      th.addEventListener("click", () => {
        if (t.sortKey === c.id) t.sortDir = -t.sortDir;
        else { t.sortKey = c.id; t.sortDir = c.str && !c.val ? 1 : -1; }
        t.page = 0;
        update();
        CRM.app.persist();
      });
      hr.append(th);
    });
    thead.append(hr);
    table.append(thead);

    // 본문
    const tbody = CRM.el("tbody");
    pageRows.forEach((i) => {
      const tr = CRM.el("tr");
      cols.forEach((c) => {
        let td;
        if (c.copy) {
          const text = c.text(i);
          td = CRM.el("td", "str copy-cell", text || "");
          if (text) {
            td.title = "클릭하면 전문을 볼 수 있습니다";
            const copyId = CRM.model.copyId[i];
            td.addEventListener("click", () => showCopyModal(copyId));
          }
        } else if (c.str) {
          td = CRM.el("td", "str", c.text(i));
        } else {
          td = CRM.el("td", "", c.fmt(c.val(i)));
        }
        tr.append(td);
      });
      tbody.append(tr);
    });
    table.append(tbody);

    if (!pageRows.length) {
      const tr = CRM.el("tr");
      const td = CRM.el("td", "str", "조건에 맞는 데이터가 없습니다");
      td.colSpan = cols.length;
      td.style.textAlign = "center";
      td.style.color = "var(--muted)";
      td.style.padding = "28px";
      tr.append(td);
      tbody.append(tr);
    }

    // 푸터 합계 (검색 반영된 전체 행 기준)
    const tfoot = CRM.el("tfoot");
    const fr = CRM.el("tr");
    const acc = CRM.agg.totals(rows);
    cols.forEach((c, ci) => {
      let text = "";
      if (ci === 0) text = "합계 (" + rows.length.toLocaleString("ko-KR") + "행)";
      else if (["sent", "clicks", "conv", "revenue", "cost"].includes(c.id)) text = CRM.fmt.int(acc[c.id]);
      else if (["ctr", "cvr", "pr", "roas", "aov", "cac"].includes(c.id)) {
        text = CRM.agg.formatMetric(c.id === "ctr" ? "ctr" : c.id, CRM.agg.metricValue(acc, c.id), false);
        if (c.id === "aov" || c.id === "cac") text = CRM.fmt.int(CRM.agg.metricValue(acc, c.id));
      }
      fr.append(CRM.el("td", c.str ? "str" : "", text));
    });
    tfoot.append(fr);
    table.append(tfoot);

    // 페이저
    const pager = refs.pager;
    pager.textContent = "";
    const prev = CRM.el("button", "btn", "‹ 이전");
    const next = CRM.el("button", "btn", "다음 ›");
    prev.disabled = t.page === 0;
    next.disabled = t.page >= pageCount - 1;
    prev.addEventListener("click", () => { t.page--; update(); });
    next.addEventListener("click", () => { t.page++; update(); });
    pager.append(prev, CRM.el("span", "pg-info", (t.page + 1) + " / " + pageCount + " 페이지"), next);
  }

  /* 문안 전문 모달 (/api/copy 지연 로딩) */
  const copyCache = new Map();
  async function showCopyModal(copyId) {
    let text = copyCache.get(copyId);
    if (text == null) {
      try {
        const res = await fetch("/api/copy?ids=" + copyId);
        const obj = await res.json();
        text = obj[String(copyId)] || "(문안을 불러오지 못했습니다)";
      } catch (e) {
        text = "(문안을 불러오지 못했습니다)";
      }
      copyCache.set(copyId, text);
    }
    const root = document.getElementById("modal-root");
    root.textContent = "";
    const back = CRM.el("div", "modal-backdrop");
    const modal = CRM.el("div", "modal");
    const head = CRM.el("div", "modal-head");
    head.append(CRM.el("h3", "", "발송 문안"));
    const close = CRM.el("button", "modal-close", "✕");
    head.append(close);
    const body = CRM.el("div", "modal-body", text);
    modal.append(head, body);
    back.append(modal);
    root.append(back);
    close.addEventListener("click", () => root.textContent = "");
    back.addEventListener("click", (e) => { if (e.target === back) root.textContent = ""; });
  }

  /* CSV 내보내기 — 현재 필터+검색+정렬 전체 행 */
  function exportCsv() {
    const cols = columns();
    const rows = sortRows(applySearch(refs.baseIdx, CRM.state.table.search), cols);
    const esc = (s) => {
      s = String(s == null ? "" : s);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const header = cols.map((c) => {
      if (PCT_COLS[c.id]) return c.label + "(%)";
      return c.label;
    });
    const lines = [header.map(esc).join(",")];
    const m = CRM.model;
    rows.forEach((i) => {
      const cells = cols.map((c) => {
        if (c.copy) return m.dims.copyShort[m.copyId[i]];
        if (c.str) return c.text(i);
        const v = c.val(i);
        if (v == null || !isFinite(v)) return "";
        if (PCT_COLS[c.id]) return (v * 100).toFixed(2);
        return Math.round(v);
      });
      lines.push(cells.map(esc).join(","));
    });
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    const tabName = { routine: "루틴", daily: "데일리", spot: "스팟", all: "전체" }[CRM.state.tab];
    a.download = "CRM_" + tabName + "_상세_" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return { render };
})();
