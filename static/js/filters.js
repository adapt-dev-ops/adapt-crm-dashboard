/* 필터바: 기간 프리셋 + 검색형 멀티셀렉트 + 초기화 */
window.CRM = window.CRM || {};

/* 공용 DOM 헬퍼 — 텍스트는 항상 textContent로 (시트 유래 문자열은 신뢰하지 않음) */
CRM.el = function (tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

CRM.filters = (function () {
  const PRESETS = [
    { id: "today", label: "오늘" },
    { id: "7d", label: "최근 7일" },
    { id: "30d", label: "최근 30일" },
    { id: "90d", label: "최근 90일" },
    { id: "thisMonth", label: "이번 달" },
    { id: "lastMonth", label: "지난달" },
    { id: "thisYear", label: "올해" },
    { id: "all", label: "전체 기간" },
  ];

  const DIMS = [
    { key: "brand", label: "브랜드", searchable: false },
    { key: "promo", label: "프로모션", searchable: true },
    { key: "send", label: "발송형태", searchable: false },
    { key: "cat1", label: "1차", searchable: false },
    { key: "seg2", label: "2차", searchable: true },
    { key: "theme", label: "페이지테마", searchable: false },
  ];

  function isoAddDays(iso, delta) {
    const d = new Date(iso + "T00:00:00");
    d.setDate(d.getDate() + delta);
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  /* preset → [fromIso, toIso] (데이터 최신일 기준 앵커) */
  function resolveRange(range) {
    const meta = CRM.model.meta;
    const max = meta.dateMax, min = meta.dateMin;
    switch (range.preset) {
      case "today": return [max, max];
      case "7d": return [isoAddDays(max, -6), max];
      case "30d": return [isoAddDays(max, -29), max];
      case "90d": return [isoAddDays(max, -89), max];
      case "thisMonth": return [max.slice(0, 8) + "01", max];
      case "lastMonth": {
        const y = +max.slice(0, 4), m = +max.slice(5, 7);
        const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
        const first = py + "-" + String(pm).padStart(2, "0") + "-01";
        return [first, isoAddDays(max.slice(0, 8) + "01", -1)];
      }
      case "thisYear": return [max.slice(0, 4) + "-01-01", max];
      case "custom": return [range.from || min, range.to || max];
      default: return [min, max]; // all
    }
  }

  function rangeButtonLabel(range) {
    if (range.preset === "custom") {
      const [f, t] = resolveRange(range);
      return f.slice(2) + " ~ " + t.slice(2);
    }
    const p = PRESETS.find((p) => p.id === range.preset);
    return "기간: " + (p ? p.label : "전체 기간");
  }

  function closeAll() {
    document.querySelectorAll(".popover").forEach((p) => p.remove());
  }

  /* ---------------- 기간 칩 ---------------- */
  function buildDateChip(bar) {
    const state = CRM.state;
    const chip = CRM.el("div", "fchip active");
    const btn = CRM.el("button");
    btn.append(CRM.el("span", "", rangeButtonLabel(state.range)), CRM.el("span", "caret", "▾"));
    chip.append(btn);

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const existing = chip.querySelector(".popover");
      closeAll();
      if (existing) return;
      const pop = CRM.el("div", "popover");
      PRESETS.forEach((p) => {
        const row = CRM.el("button", "preset-row");
        row.append(CRM.el("span", "check", state.range.preset === p.id ? "✓" : ""));
        row.append(CRM.el("span", "", p.label));
        row.addEventListener("click", () => {
          state.range = { preset: p.id, from: null, to: null };
          closeAll();
          CRM.app.onStateChange();
        });
        pop.append(row);
      });
      // 직접 설정
      const foot = CRM.el("div", "pop-foot");
      const inputs = CRM.el("div", "range-inputs");
      const from = document.createElement("input");
      from.type = "date"; from.min = CRM.model.meta.dateMin; from.max = CRM.model.meta.dateMax;
      const to = document.createElement("input");
      to.type = "date"; to.min = CRM.model.meta.dateMin; to.max = CRM.model.meta.dateMax;
      const [curF, curT] = resolveRange(state.range);
      from.value = curF; to.value = curT;
      inputs.append(from, CRM.el("span", "", "~"), to);
      const apply = CRM.el("button", "btn apply", "적용");
      apply.addEventListener("click", () => {
        if (from.value && to.value && from.value > to.value) { const t = from.value; from.value = to.value; to.value = t; }
        state.range = { preset: "custom", from: from.value || null, to: to.value || null };
        closeAll();
        CRM.app.onStateChange();
      });
      foot.append(inputs, apply);
      pop.append(foot);
      pop.addEventListener("click", (e) => e.stopPropagation());
      chip.append(pop);
    });
    bar.append(chip);
  }

  /* ---------------- 멀티셀렉트 칩 ---------------- */
  function buildDimChip(bar, dim) {
    const state = CRM.state;
    const labels = CRM.model.dims[dim.key];
    const chip = CRM.el("div", "fchip");
    const btn = CRM.el("button");
    chip.append(btn);

    function syncBtn() {
      const sel = state.filters[dim.key];
      btn.textContent = "";
      const active = sel && sel.size > 0;
      chip.classList.toggle("active", !!active);
      btn.append(CRM.el("span", "", dim.label));
      if (active) btn.append(CRM.el("span", "count", "(" + sel.size + ")"));
      btn.append(CRM.el("span", "caret", "▾"));
    }
    syncBtn();

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const existing = chip.querySelector(".popover");
      closeAll();
      if (existing) return;
      const pop = CRM.el("div", "popover");
      pop.addEventListener("click", (e) => e.stopPropagation());

      let searchInput = null;
      if (dim.searchable) {
        const sw = CRM.el("div", "pop-search");
        searchInput = document.createElement("input");
        searchInput.placeholder = "검색…";
        sw.append(searchInput);
        pop.append(sw);
      }
      const actions = CRM.el("div", "pop-actions");
      const selAll = CRM.el("button", "", "전체 선택");
      const clear = CRM.el("button", "", "선택 해제");
      actions.append(selAll, clear);
      pop.append(actions);

      const list = CRM.el("div", "pop-list");
      pop.append(list);

      function renderList() {
        list.textContent = "";
        const q = searchInput ? searchInput.value.trim().toLowerCase() : "";
        let shown = 0;
        labels.forEach((label, code) => {
          if (q && !label.toLowerCase().includes(q)) return;
          shown++;
          const item = CRM.el("label", "pop-item");
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = !!(state.filters[dim.key] && state.filters[dim.key].has(code));
          cb.addEventListener("change", () => {
            let sel = state.filters[dim.key];
            if (!sel) sel = state.filters[dim.key] = new Set();
            if (cb.checked) sel.add(code); else sel.delete(code);
            if (sel.size === 0) state.filters[dim.key] = null;
            syncBtn();
            CRM.app.onStateChange({ debounce: true });
          });
          const lbl = CRM.el("span", "lbl", label);
          lbl.title = label;
          item.append(cb, lbl);
          list.append(item);
        });
        if (!shown) list.append(CRM.el("div", "pop-empty", "일치하는 항목이 없습니다"));
      }
      renderList();
      if (searchInput) {
        searchInput.addEventListener("input", renderList);
        setTimeout(() => searchInput.focus(), 0);
      }
      selAll.addEventListener("click", () => {
        state.filters[dim.key] = new Set(labels.map((_, code) => code));
        syncBtn(); renderList();
        CRM.app.onStateChange({ debounce: true });
      });
      clear.addEventListener("click", () => {
        state.filters[dim.key] = null;
        syncBtn(); renderList();
        CRM.app.onStateChange({ debounce: true });
      });
      chip.append(pop);
    });
    bar.append(chip);
  }

  function build() {
    const bar = document.getElementById("filterbar");
    bar.textContent = "";
    buildDateChip(bar);
    DIMS.forEach((d) => buildDimChip(bar, d));
    const reset = CRM.el("button", "reset-btn", "필터 초기화");
    reset.addEventListener("click", () => {
      CRM.state.range = { preset: "30d", from: null, to: null };
      Object.keys(CRM.state.filters).forEach((k) => (CRM.state.filters[k] = null));
      build();
      CRM.app.onStateChange();
    });
    bar.append(reset);
  }

  document.addEventListener("click", closeAll);

  return { build, resolveRange, closeAll, DIMS };
})();
