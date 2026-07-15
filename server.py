# -*- coding: utf-8 -*-
"""CRM 캠페인 대시보드 로컬 서버.

    python server.py            # 서버 시작 + 브라우저 자동 오픈
    python server.py --no-open  # 브라우저 열지 않음 (스크립트/테스트용)
"""
import gzip
import io
import json
import os
import sys
import threading
import time
import traceback
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import data_pipeline

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DISK_CACHE = os.path.join(BASE_DIR, "data_cache.json")
PORTS = range(8765, 8776)
CACHE_TTL = 600  # 초


class DataCache:
    """시트 데이터 캐시: 인메모리(TTL) + 디스크(재시작·페치 실패 대비)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._payload = None      # dict
        self._copy_full = []      # 문안 전문 (id → text)
        self._fetched_at = 0.0
        self._stale = True        # 디스크 캐시에서 온 경우 True
        self._error = None
        self._load_disk()

    def _load_disk(self):
        try:
            with open(DISK_CACHE, encoding="utf-8") as f:
                saved = json.load(f)
            self._payload = saved["payload"]
            self._copy_full = saved["copyFull"]
            self._stale = True
            print(f"디스크 캐시 로드: {self._payload['meta']['fetchedAt']} 기준"
                  f" {self._payload['meta']['rowCount']:,}행")
        except FileNotFoundError:
            pass
        except Exception as e:  # 캐시 파일 손상 등 — 무시하고 새로 페치
            print(f"디스크 캐시를 읽지 못했습니다({e}) — 새로 가져옵니다.")

    def _save_disk(self):
        tmp = DISK_CACHE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"payload": self._payload, "copyFull": self._copy_full},
                      f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, DISK_CACHE)

    def refresh(self, force=False):
        """필요 시 재페치. 실패해도 기존 데이터는 유지(stale 표시)."""
        with self._lock:
            fresh = self._payload is not None and not self._stale \
                and (time.time() - self._fetched_at) < CACHE_TTL
            if fresh and not force:
                return
            try:
                print("구글 시트에서 데이터를 가져오는 중…")
                t0 = time.time()
                payload, copy_full = data_pipeline.build()
                self._payload = payload
                self._copy_full = copy_full
                self._fetched_at = time.time()
                self._stale = False
                self._error = None
                print(f"완료: {payload['meta']['rowCount']:,}행, {time.time() - t0:.1f}초")
                try:
                    self._save_disk()
                except Exception as e:
                    print(f"디스크 캐시 저장 실패(무시): {e}")
            except Exception as e:
                self._error = str(e)
                traceback.print_exc()
                if self._payload is None:
                    raise

    def get_data_json(self, force=False):
        """(json bytes, gzip bytes) — meta.stale/error 반영."""
        self.refresh(force=force)
        payload = dict(self._payload)
        meta = dict(payload["meta"])
        meta["stale"] = self._stale
        meta["error"] = self._error
        payload["meta"] = meta
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return body, gzip.compress(body, 6)

    def get_copies(self, ids):
        return {str(i): self._copy_full[i] for i in ids
                if 0 <= i < len(self._copy_full)}


CACHE = DataCache()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        # static\ 디렉터리만 서빙 — service_account.json 등 상위 폴더 접근 차단
        super().__init__(*args, directory=STATIC_DIR, **kwargs)

    def log_message(self, fmt, *args):  # 정적 파일 요청 로그는 침묵
        pass

    def _send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/data":
            qs = urllib.parse.parse_qs(parsed.query)
            force = qs.get("refresh", ["0"])[0] == "1"
            try:
                body, body_gz = CACHE.get_data_json(force=force)
            except Exception as e:
                self._send_json({"error": f"데이터를 불러오지 못했습니다: {e}"}, status=503)
                return
            use_gzip = "gzip" in self.headers.get("Accept-Encoding", "")
            out = body_gz if use_gzip else body
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            if use_gzip:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(out)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(out)
            return
        if parsed.path == "/api/copy":
            qs = urllib.parse.parse_qs(parsed.query)
            try:
                ids = [int(x) for x in qs.get("ids", [""])[0].split(",") if x]
            except ValueError:
                self._send_json({"error": "ids 형식 오류"}, status=400)
                return
            self._send_json(CACHE.get_copies(ids[:500]))
            return
        super().do_GET()


def main():
    os.chdir(BASE_DIR)
    server = None
    port = None
    for p in PORTS:
        try:
            server = ThreadingHTTPServer(("127.0.0.1", p), Handler)
            port = p
            break
        except OSError:
            continue
    if server is None:
        print(f"포트 {PORTS.start}~{PORTS.stop - 1}가 모두 사용 중입니다. 실행 중인 대시보드 창을 닫고 다시 시도하세요.")
        sys.exit(1)

    url = f"http://localhost:{port}"
    print("=" * 52)
    print(f"  CRM 캠페인 대시보드 실행 중: {url}")
    print("  이 창을 닫으면 대시보드가 종료됩니다.")
    print("=" * 52)

    # 첫 화면 로딩과 겹치도록 백그라운드 선페치
    threading.Thread(target=lambda: _safe_warm(), daemon=True).start()

    if "--no-open" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n대시보드를 종료합니다.")


def _safe_warm():
    try:
        CACHE.refresh()
    except Exception:
        pass  # 첫 /api/data 요청에서 에러가 그대로 전달됨


if __name__ == "__main__":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", line_buffering=True)
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", line_buffering=True)
    main()
