# -*- coding: utf-8 -*-
"""خادم منصة الولاء — Python stdlib فقط (بدون أي مكتبات خارجية).

التشغيل:  python server.py
ثم افتح:  http://127.0.0.1:8000
البيانات تُحفظ في data/loyalty.db (SQLite). المنفذ/المضيف عبر PORT / HS_HOST.
"""
import json
import mimetypes
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    # لازم مع Python المضمّنة (Embeddable) التي لا تضيف مجلد السكربت تلقائياً
    sys.path.insert(0, str(ROOT))

from app import api, db  # noqa: E402
from app.engine import ApiError  # noqa: E402
DB_PATH = Path(os.environ.get("HS_DB", ROOT / "data" / "loyalty.db"))
HOST = os.environ.get("HS_HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
# مجلدات لا تُقدّم أبداً عبر HTTP مهما كان الطلب
BLOCKED_DIRS = {"data", "app", "backup-v1", "docs", "tests"}


class Handler(BaseHTTPRequestHandler):
    server_version = "LoyaltySAAS/2.0"

    def log_message(self, fmt, *args):  # سجل موجز في الطرفية
        print("%s - %s" % (self.address_string(), fmt % args))

    def _send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _handle_api(self, method):
        parsed = urlparse(self.path)
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            self._send_json(400, {"error": "ترويسة Content-Length غير صالحة"})
            return
        if length < 0:
            self._send_json(400, {"error": "ترويسة Content-Length غير صالحة"})
            return
        if length > 5_000_000:
            self._send_json(413, {"error": "الطلب كبير جداً"})
            return
        raw = self.rfile.read(length) if length > 0 else b""
        body = {}
        if raw:
            try:
                body = json.loads(raw.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send_json(400, {"error": "جسم الطلب ليس JSON صالحاً"})
                return
            if not isinstance(body, dict):
                self._send_json(400, {"error": "جسم الطلب يجب أن يكون كائن JSON"})
                return
        headers = {k.lower(): v for k, v in self.headers.items()}
        conn = db.connect(DB_PATH)
        try:
            status, obj = api.dispatch(conn, method, parsed.path, parsed.query, headers, body)
            self._send_json(status, obj)
        except ApiError as exc:
            payload = {"error": exc.message}
            if getattr(exc, "code", None):
                payload["code"] = exc.code
            self._send_json(exc.status, payload)
        except Exception:  # لا تُسرّب التفاصيل للعميل؛ التفاصيل في سجل الخادم
            traceback.print_exc()
            self._send_json(500, {"error": "حدث خطأ داخلي في الخادم"})
        finally:
            conn.close()

    SPA_PREFIXES = ("engineer", "manager", "customer", "login")

    def _handle_static(self):
        parsed = urlparse(self.path)
        rel = unquote(parsed.path).lstrip("/")
        if rel in ("", "/"):
            rel = "index.html"
        target = (ROOT / rel).resolve()
        try:
            target.relative_to(ROOT)
        except ValueError:
            self.send_response(403)
            self.end_headers()
            return
        rel_parts = target.relative_to(ROOT).parts
        if target.suffix.lower() == ".py":
            self.send_response(404)
            self.end_headers()
            return
        if rel_parts and rel_parts[0] in BLOCKED_DIRS:
            self.send_response(404)
            self.end_headers()
            return
        if not target.is_file():
            # إعادة توجيه مسارات الواجهات المفصولة إلى index.html (SPA fallback)
            first = rel.split("/")[0].lower() if rel else ""
            if first in self.SPA_PREFIXES and "." not in Path(rel).name:
                target = ROOT / "index.html"
            else:
                self.send_response(404)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.end_headers()
                self.wfile.write("غير موجود".encode("utf-8"))
                return
        ctype = MIME.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if urlparse(self.path).path.startswith("/api/"):
            self._handle_api("GET")
        else:
            self._handle_static()

    def do_POST(self):
        self._handle_api("POST")

    def do_PATCH(self):
        self._handle_api("PATCH")

    def do_DELETE(self):
        self._handle_api("DELETE")


def main():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = db.connect(DB_PATH)
    try:
        db.init_db(conn)
    finally:
        conn.close()
    # إن كان المنفذ المطلوب مشغولاً (شائع على 8000) جرّب الذي يليه تلقائياً
    server = None
    chosen_port = PORT
    last_exc = None
    for candidate in range(PORT, PORT + 20):
        try:
            server = ThreadingHTTPServer((HOST, candidate), Handler)
            chosen_port = candidate
            break
        except OSError as exc:
            last_exc = exc
    if server is None:
        print("تعذر بدء الخادم على أي منفذ بين {} و{} — {}".format(PORT, PORT + 19, last_exc))
        print("حرّر المنافذ أو حدّد واحداً آخر: set PORT=9000 ثم python server.py")
        raise SystemExit(1)
    server.daemon_threads = True
    url = "http://{}:{}".format(HOST, chosen_port)
    if chosen_port != PORT:
        print("المنفذ {} مشغول — انتقلت تلقائياً إلى {}".format(PORT, chosen_port))
    print("منصة الولاء تعمل على {}".format(url))
    print("قاعدة البيانات: {}".format(DB_PATH))
    print("أبقِ هذه النافذة مفتوحة أثناء الاستخدام، وأغلقها لإيقاف الخادم.")
    if os.environ.get("HS_NO_BROWSER") != "1":
        try:
            import webbrowser

            webbrowser.open(url)
        except Exception:
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nإيقاف الخادم...")
        server.shutdown()


if __name__ == "__main__":
    main()
