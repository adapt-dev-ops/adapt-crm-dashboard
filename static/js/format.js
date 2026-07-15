/* 한국어 숫자/금액/퍼센트 포맷 */
window.CRM = window.CRM || {};

CRM.fmt = {
  int(v) {
    if (v == null || !isFinite(v)) return "-";
    return Math.round(v).toLocaleString("ko-KR");
  },
  /* 축약 금액: 12.3억 / 3,450만 / 9,500 */
  krw(v) {
    if (v == null || !isFinite(v)) return "-";
    const sign = v < 0 ? "-" : "";
    const abs = Math.abs(v);
    if (abs >= 1e8) {
      const eok = abs / 1e8;
      return sign + (eok >= 100 ? Math.round(eok).toLocaleString("ko-KR") : eok.toFixed(1).replace(/\.0$/, "")) + "억";
    }
    if (abs >= 1e4) return sign + Math.round(abs / 1e4).toLocaleString("ko-KR") + "만";
    return sign + Math.round(abs).toLocaleString("ko-KR");
  },
  krwFull(v) {
    if (v == null || !isFinite(v)) return "-";
    return Math.round(v).toLocaleString("ko-KR") + "원";
  },
  pct(v, digits) {
    if (v == null || !isFinite(v)) return "-";
    return (v * 100).toFixed(digits == null ? 2 : digits) + "%";
  },
  /* 그래프 축용 짧은 수치 */
  axis(v) {
    if (v == null || !isFinite(v)) return "";
    const abs = Math.abs(v);
    if (abs >= 1e8) return (v / 1e8).toFixed(abs >= 1e9 ? 0 : 1).replace(/\.0$/, "") + "억";
    if (abs >= 1e4) return (v / 1e4).toFixed(abs >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "만";
    return v.toLocaleString("ko-KR");
  },

  /* 시간 버킷 라벨 */
  bucketLabel(gran, key) {
    const m = CRM.model;
    if (gran === "year") return key + "년";
    if (gran === "month") return Math.floor(key / 100) + "." + String(key % 100).padStart(2, "0");
    if (gran === "week") {
      const start = m.weekStart[key];
      if (!start) return String(key);
      return start.slice(2, 4) + "." + start.slice(5, 7) + "." + start.slice(8, 10) + "주";
    }
    return m.dates[key]; // day: ISO 그대로
  },
};
