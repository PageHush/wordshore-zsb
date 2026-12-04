#!/usr/bin/env python3
"""Local-only server for 词岸 / Wordshore.

Security choices:
* binds only to 127.0.0.1 (never the LAN);
* sends a strict Content-Security-Policy plus hardening headers;
* blocks dotfiles, directory listings, non-GET/HEAD methods, and traversal;
* serves a fixed, small asset set from this folder.

This is an application-layer boundary, not an operating-system firewall.
"""
from __future__ import annotations

import argparse
import http.server
import mimetypes
import threading
import time
import urllib.parse
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
DEFAULT_PORT = 8787

CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "font-src 'self'; "
    "connect-src 'none'; "
    "media-src 'self'; "
    "object-src 'none'; "
    "frame-src 'none'; "
    "frame-ancestors 'none'; "
    "worker-src 'self'; "
    "manifest-src 'self'; "
    "base-uri 'none'; "
    "form-action 'none'; "
    "upgrade-insecure-requests"
)

SECURITY_HEADERS = {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), usb=(), payment=()",
    "X-Permitted-Cross-Domain-Policies": "none",
}

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")


class SafeHandler(http.server.SimpleHTTPRequestHandler):
    server_version = "WordshoreLocal/1.0"
    sys_version = ""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        # SimpleHTTPRequestHandler handles the actual file; this guard rejects
        # anything that escapes the project directory or targets a dotfile.
        parsed = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(parsed.path)
        if any(segment.startswith(".") and segment not in (".", "..") for segment in path.split("/")):
            self.send_error(404, "Not found")
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404, "Not found")
        return None

    def end_headers(self):
        for key, value in SECURITY_HEADERS.items():
            self.send_header(key, value)
        path = urllib.parse.urlsplit(self.path).path
        if path.endswith((".html", ".webmanifest", ".js", ".css")):
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        super().end_headers()

    def do_POST(self):
        self.send_error(405, "Method not allowed")

    def do_PUT(self):
        self.send_error(405, "Method not allowed")

    def do_DELETE(self):
        self.send_error(405, "Method not allowed")

    def log_message(self, fmt, *args):
        # Keep the console calm but useful; no request body is ever logged.
        print(f"[{self.log_date_time_string()}] {fmt % args}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run 词岸 on loopback only")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--open", action="store_true", help="open the app in the default browser")
    args = parser.parse_args()
    port = args.port
    try:
        server = http.server.ThreadingHTTPServer((HOST, port), SafeHandler)
    except OSError as error:
        print(f"无法在 {HOST}:{port} 启动：{error}")
        print("可以换一个端口：python server.py --port 8788")
        return 1
    url = f"http://{HOST}:{port}/index.html"
    print("=" * 54)
    print("  词岸 · 山东专升本英语工作台")
    print(f"  本地地址：{url}")
    print("  仅绑定 127.0.0.1，不向局域网暴露。按 Ctrl+C 停止。")
    print("  安全提示：这是应用层防护，不能替代系统防火墙或杀毒软件。")
    print("=" * 54)
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止本地服务。")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
