# -*- coding: utf-8 -*-
"""구글 시트 RAW 탭 → 클리닝 → 대시보드 페이로드 빌드.

server.py가 import해서 사용하며, 단독 실행 시 검증 리포트를 출력한다:
    python data_pipeline.py --probe
"""
import datetime
import gzip
import json
import os
import re
import sys
from collections import Counter

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SA_PATH = os.path.join(BASE_DIR, "service_account.json")
SHEET_ID = "1P_bK67o8Felt124NRZTwHsp6_hiqRYuzHWo3O-YYbk0"
RAW_GID = 2025158115
RAW_TITLE = "RAW"

# ---------------------------------------------------------------- 분류 규칙

BRAND_ALIASES = {"95p": "95P"}

# 1차(AA) → 탭 인덱스 (0=루틴, 1=데일리, 2=스팟)
TAB_OF_CAT1 = {
    "루틴": 0,
    "미도달_루틴": 0,
    "데일리": 1,
    "스팟": 2,
    "스팟_미도달": 2,
    "기타": 2,
}

# 데일리: 2차(AB) → 그룹명 (사용자 확정 6개)
DAILY_SUB_OF_SEG2 = {
    "장바구니미구매자": "장바구니",
    "방문후미구매자": "방문이탈",
    "주문서_이탈자": "주문서이탈",
    "신규회원_미구매자": "첫구매",
    "재구매자": "재구매",
    "미구매자": "관심상품미구매",
}

# 그룹(sub) 사전은 고정 순서 — 클라이언트 색상 슬롯이 인덱스에 고정됨
SUB_ORDER = [
    "루틴", "미도달",                                   # 루틴 탭
    "장바구니", "방문이탈", "주문서이탈", "첫구매",       # 데일리 탭
    "재구매", "관심상품미구매",
    "외부몰",                                           # 스팟 탭
    "기타",                                             # 공통 잔여
]

# 직원 발송 판정에 '직원' 문자열을 스캔할 컬럼들 (사용자 확정 규칙, 14,941행 매칭 검증됨)
EMPLOYEE_SCAN_COLS = ("프로모션", "차수", "모수_신규_구분", "모수_상세")

# ---------------------------------------------------------------- 파싱

RE_DATE_ISO = re.compile(r"^(\d{4})-(\d{1,2})-(\d{1,2})$")
RE_DATE_DOT = re.compile(r"^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.?$")
BAD_NUMBER_VALUES = {"", "-", "–", "—", "#DIV/0!", "#N/A", "#REF!", "#VALUE!", "#ERROR!", "#NAME?"}


def parse_date(value):
    """시트의 두 가지 날짜 표기('2024-01-06', '2026. 7. 12')를 date로. 실패 시 None."""
    s = value.replace(" ", " ").strip()
    m = RE_DATE_ISO.match(s) or RE_DATE_DOT.match(s)
    if not m:
        return None
    try:
        return datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def parse_number(value):
    """콤마/통화기호 포함 숫자 문자열 → int(round). 빈값·오류값은 0."""
    s = value.replace(" ", " ").strip().replace(",", "").replace("₩", "").replace("원", "")
    if s in BAD_NUMBER_VALUES:
        return 0, True
    try:
        return round(float(s)), True
    except ValueError:
        return 0, False

# ---------------------------------------------------------------- 페치

def fetch_raw():
    """RAW 탭 전체를 형식 문자열 그대로 가져온다."""
    import gspread
    gc = gspread.service_account(filename=SA_PATH)
    sh = gc.open_by_key(SHEET_ID)
    try:
        ws = sh.get_worksheet_by_id(RAW_GID)
    except Exception:
        ws = sh.worksheet(RAW_TITLE)
    return ws.get_all_values()

# ---------------------------------------------------------------- 클리닝

def clean(raw_rows):
    """원시 2차원 배열 → (정제 행 리스트, 경고 리스트, 제외 건수)."""
    headers = [h.strip() for h in raw_rows[0]]
    idx = {h: i for i, h in enumerate(headers)}

    required = ["날짜", "브랜드", "페이지테마", "프로모션", "혜택", "모수_상세", "발송형태",
                "발송건수", "클릭수", "전환수", "구매 금액", "비용(+vat)", "문안", "1차", "2차",
                "차수", "모수_신규_구분"]
    missing = [c for c in required if c not in idx]
    if missing:
        raise RuntimeError(f"RAW 탭에서 필요한 컬럼을 찾지 못했습니다: {missing} — 시트 헤더가 변경되었는지 확인하세요.")

    def cell(row, name):
        i = idx[name]
        v = row[i] if i < len(row) else ""
        return v.replace(" ", " ").strip()

    today = datetime.date.today()
    max_valid = today + datetime.timedelta(days=7)
    warnings = []
    date_fail = 0
    number_fail = 0
    out_of_range = 0
    unknown_cat1 = Counter()
    rows = []

    for rno, raw in enumerate(raw_rows[1:], start=2):
        if not any(c.strip() for c in raw):
            continue
        d = parse_date(cell(raw, "날짜"))
        if d is None:
            date_fail += 1
            continue
        if not (datetime.date(2023, 1, 1) <= d <= max_valid):
            out_of_range += 1  # 유지하되 경고

        cat1 = cell(raw, "1차")
        tab = TAB_OF_CAT1.get(cat1)
        if tab is None:
            unknown_cat1[cat1 or "(공란)"] += 1
            tab = 2  # 신규/미지 값은 스팟 탭 '기타'로 — 유실 방지

        seg2 = cell(raw, "2차")
        if tab == 0:
            sub = "미도달" if cat1 == "미도달_루틴" else "루틴"
        elif tab == 1:
            sub = DAILY_SUB_OF_SEG2.get(seg2, "기타")
        else:
            sub = "외부몰" if seg2 == "외부몰_구매유도" else "기타"

        brand = cell(raw, "브랜드")
        brand = BRAND_ALIASES.get(brand, brand) or "(미지정)"

        emp = any("직원" in cell(raw, c) for c in EMPLOYEE_SCAN_COLS)

        nums = {}
        for name, key in (("발송건수", "sent"), ("클릭수", "clicks"), ("전환수", "conv"),
                          ("구매 금액", "revenue"), ("비용(+vat)", "cost")):
            v, ok = parse_number(cell(raw, name))
            if not ok:
                number_fail += 1
            nums[key] = v

        rows.append({
            "date": d,
            "brand": brand,
            "theme": cell(raw, "페이지테마"),
            "promo": cell(raw, "프로모션"),
            "benefit": cell(raw, "혜택"),
            "modet": cell(raw, "모수_상세"),
            "send": cell(raw, "발송형태"),
            "cat1": cat1 if cat1 in TAB_OF_CAT1 else (cat1 or "(공란)"),
            "seg2": seg2,
            "tab": tab,
            "sub": sub,
            "emp": 1 if emp else 0,
            "copy": cell(raw, "문안"),
            **nums,
        })

    if date_fail:
        warnings.append(f"날짜 파싱 실패로 제외된 행 {date_fail}건")
    if out_of_range:
        warnings.append(f"날짜가 정상 범위(2023-01-01~{max_valid}) 밖인 행 {out_of_range}건 (포함됨)")
    if number_fail:
        warnings.append(f"숫자 파싱 실패로 0 처리된 셀 {number_fail}건")
    for v, n in unknown_cat1.most_common():
        warnings.append(f"1차 미매핑 값 '{v}' {n}건 → 스팟 탭 '기타'로 분류")

    return rows, warnings, date_fail

# ---------------------------------------------------------------- 페이로드

def _freq_ordered(values, weight=None):
    """빈도(또는 가중치) 내림차순 고유값 리스트. 빈 문자열은 '(미지정)'으로 치환해 항상 마지막."""
    c = Counter()
    for i, v in enumerate(values):
        c[v] += weight[i] if weight is not None else 1
    ordered = [v for v, _ in c.most_common() if v != ""]
    if "" in c:
        ordered.append("")
    return ordered


def build_payload(rows, warnings, dropped, fetched_at=None):
    """정제 행 → (클라이언트 페이로드 dict, 문안 전문 리스트)."""
    fetched_at = fetched_at or datetime.datetime.now()

    # 날짜 사전 (정렬) + 파생 키
    dates = sorted({r["date"] for r in rows})
    date_code = {d: i for i, d in enumerate(dates)}
    date_meta = {"y": [], "ym": [], "yw": [], "dow": []}
    for d in dates:
        iso = d.isocalendar()
        date_meta["y"].append(d.year)
        date_meta["ym"].append(d.year * 100 + d.month)
        date_meta["yw"].append(iso[0] * 100 + iso[1])  # ISO 연*100+주차 (월요일 시작)
        date_meta["dow"].append(d.weekday())            # 0=월
    # 주차 라벨용: yw → 해당 주 월요일 날짜
    week_start = {}
    for d in dates:
        iso = d.isocalendar()
        yw = iso[0] * 100 + iso[1]
        if yw not in week_start:
            week_start[yw] = (d - datetime.timedelta(days=d.weekday())).isoformat()

    # 범주 사전 (브랜드는 발송량 가중, 나머지는 행 빈도)
    dims = {}
    dim_codes = {}
    brand_order = _freq_ordered([r["brand"] for r in rows], weight=[r["sent"] for r in rows])
    for name, order in (
        ("brand", brand_order),
        ("theme", _freq_ordered([r["theme"] for r in rows])),
        ("promo", _freq_ordered([r["promo"] for r in rows])),
        ("benefit", _freq_ordered([r["benefit"] for r in rows])),
        ("modet", _freq_ordered([r["modet"] for r in rows])),
        ("send", _freq_ordered([r["send"] for r in rows])),
        ("cat1", _freq_ordered([r["cat1"] for r in rows])),
        ("seg2", _freq_ordered([r["seg2"] for r in rows])),
        ("sub", list(SUB_ORDER)),
    ):
        display = ["(미지정)" if v == "" else v for v in order]
        dims[name] = display
        dim_codes[name] = {v: i for i, v in enumerate(order)}

    # 문안: 전문 중복 제거, 절단본만 페이로드에 포함 (전문은 /api/copy로 지연 제공)
    copy_full = [""]
    copy_code = {"": 0}
    copy_short = [""]
    for r in rows:
        t = r["copy"]
        if t not in copy_code:
            copy_code[t] = len(copy_full)
            copy_full.append(t)
            copy_short.append(t if len(t) <= 60 else t[:60] + "…")
    dims["copyShort"] = copy_short

    cols = {k: [] for k in ("d", "brand", "theme", "promo", "benefit", "modet", "send",
                             "cat1", "seg2", "tab", "sub", "emp",
                             "sent", "clicks", "conv", "revenue", "cost", "copyId")}
    for r in rows:
        cols["d"].append(date_code[r["date"]])
        for name in ("brand", "theme", "promo", "benefit", "modet", "send", "cat1", "seg2", "sub"):
            cols[name].append(dim_codes[name][r[name]])
        cols["tab"].append(r["tab"])
        cols["emp"].append(r["emp"])
        for name in ("sent", "clicks", "conv", "revenue", "cost"):
            cols[name].append(r[name])
        cols["copyId"].append(copy_code[r["copy"]])

    control = {k: sum(cols[k]) for k in ("sent", "clicks", "conv", "revenue", "cost")}
    tab_counts = Counter(cols["tab"])

    payload = {
        "meta": {
            "fetchedAt": fetched_at.strftime("%Y-%m-%d %H:%M:%S"),
            "rowCount": len(rows),
            "dropped": dropped,
            "dateMin": dates[0].isoformat() if dates else None,
            "dateMax": dates[-1].isoformat() if dates else None,
            "warnings": warnings,
            "stale": False,
            "control": control,
            "tabCounts": {"routine": tab_counts.get(0, 0), "daily": tab_counts.get(1, 0),
                          "spot": tab_counts.get(2, 0)},
        },
        "dims": {**dims, "dates": [d.isoformat() for d in dates], "dateMeta": date_meta,
                 "weekStart": week_start},
        "cols": cols,
    }
    return payload, copy_full


def build():
    """페치→클리닝→페이로드. server.py의 진입점."""
    raw = fetch_raw()
    rows, warnings, dropped = clean(raw)
    if not rows:
        raise RuntimeError("정제 후 남은 행이 없습니다 — 시트 구조 변경 여부를 확인하세요.")
    return build_payload(rows, warnings, dropped)

# ---------------------------------------------------------------- probe

def _probe():
    print("구글 시트 접속 중…")
    raw = fetch_raw()
    print(f"수신: {len(raw) - 1}행 (헤더 제외)")
    rows, warnings, dropped = clean(raw)
    print(f"정제 후: {len(rows)}행 (제외 {dropped}건)")
    for w in warnings:
        print(f"  [경고] {w}")

    payload, copy_full = build_payload(rows, warnings, dropped)
    meta = payload["meta"]
    print(f"\n기간: {meta['dateMin']} ~ {meta['dateMax']}")
    print(f"탭별 행수: 루틴 {meta['tabCounts']['routine']:,} / 데일리 {meta['tabCounts']['daily']:,}"
          f" / 스팟 {meta['tabCounts']['spot']:,}")
    print(f"직원 발송 행: {sum(payload['cols']['emp']):,}")
    print(f"브랜드({len(payload['dims']['brand'])}): {payload['dims']['brand']}")

    sub_counter = Counter()
    for tab, sub in zip(payload["cols"]["tab"], payload["cols"]["sub"]):
        if tab == 1:
            sub_counter[payload["dims"]["sub"][sub]] += 1
    print("데일리 그룹별 행수:", dict(sub_counter))

    print("컨트롤 합계:", {k: f"{v:,}" for k, v in meta["control"].items()})
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    print(f"\n페이로드 크기: {len(body) / 1024 / 1024:.2f} MB"
          f" / gzip {len(gzip.compress(body, 6)) / 1024 / 1024:.2f} MB")
    print(f"문안 사전: {len(copy_full):,}개")


if __name__ == "__main__":
    sys.stdout = __import__("io").TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    _probe()
