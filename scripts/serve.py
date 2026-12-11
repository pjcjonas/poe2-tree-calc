"""Serve the web app with caching disabled, so code and data changes show on a normal reload.

Usage: python scripts/serve.py [port]   (default 8765), then open http://127.0.0.1:8765/
"""
import functools
import http.server
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = functools.partial(NoCacheHandler, directory=str(WEB))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as srv:
        print(f"Serving {WEB} at http://127.0.0.1:{port}/  (Ctrl+C to stop)")
        srv.serve_forever()


if __name__ == "__main__":
    main()
