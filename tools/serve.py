import http.server
import functools
import json
import mimetypes
import os
import sys
import time
import urllib.parse
import urllib.request

import rhm

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/octet-stream", ".pck")


PIXEL = bytes.fromhex("47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b")
REPORT_DIR = "/tmp/rhythia-report"
MAPDB_PREFIX = "/rhythia-web/build/mapdb/"
CDN = "https://cdn.rhythia.net/"
MAPDB_TTL = 600.0
IMPORT_PREFIX = "/rhythia-web/build/imported/"
IMPORT_DIR = os.path.join(ROOT, "rhythia-web", "build", "imported")
IMPORT_INDEX = os.path.join(IMPORT_DIR, "index.json")
_mapdb_cache = {"at": 0.0, "data": None}


def cdn_get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "rhythia-web/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.status, response.headers.get("Content-Type", "application/octet-stream"), response.read()


def imported_entries():
    try:
        with open(IMPORT_INDEX, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def mapdb_index(host):
    base = "http://" + host
    if not _mapdb_cache["data"] or time.time() - _mapdb_cache["at"] >= MAPDB_TTL:
        status, _, body = cdn_get(CDN + "index.json")
        if status != 200:
            raise OSError("cdn index status %s" % status)
        body = body.replace(CDN.encode(), MAPDB_PREFIX.encode())
        _mapdb_cache["data"] = json.loads(body.decode("utf-8"))
        _mapdb_cache["at"] = time.time()
    data = dict(_mapdb_cache["data"])
    for map_id, entry in imported_entries().items():
        local = dict(entry)
        local["download"] = base + IMPORT_PREFIX + os.path.basename(local.get("download", ""))
        data[map_id] = local
    text = json.dumps(data, ensure_ascii=False)
    return text.replace(MAPDB_PREFIX, base + MAPDB_PREFIX).encode("utf-8")


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0"))
        if parsed.path == "/rhythia-web/build/rhm":
            body = self.rfile.read(length) if length else b""
            try:
                map_id, sspm, entry = rhm.convert(body, "imported")
            except rhm.RhmError as error:
                self.send_error(400, str(error))
                return
            os.makedirs(IMPORT_DIR, exist_ok=True)
            with open(os.path.join(IMPORT_DIR, map_id + ".sspm"), "wb") as handle:
                handle.write(sspm)
            entries = imported_entries()
            entries[map_id] = entry
            with open(IMPORT_INDEX, "w", encoding="utf-8") as handle:
                json.dump(entries, handle, ensure_ascii=False, indent=1)
            payload = json.dumps({"ok": True, "id": map_id, "name": entry["name"], "notes": entry["note_count"]}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if not parsed.path.endswith("/report"):
            self.send_error(404)
            return
        body = self.rfile.read(length) if length else b""
        os.makedirs(REPORT_DIR, exist_ok=True)
        if body[:4] == b"\x89PNG":
            name = urllib.parse.parse_qs(parsed.query).get("name", ["shot"])[0]
            safe = "".join(c for c in name if c.isalnum() or c in "-_.") or "shot"
            with open(os.path.join(REPORT_DIR, safe + ".png"), "wb") as handle:
                handle.write(body)
        else:
            with open(os.path.join(REPORT_DIR, "report.jsonl"), "ab") as handle:
                handle.write(body + b"\n")
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == MAPDB_PREFIX + "index.json":
            try:
                body = mapdb_index(self.headers.get("Host", "127.0.0.1:%d" % PORT))
            except Exception as error:
                self.send_error(502, str(error))
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path.startswith(MAPDB_PREFIX) and len(parsed.path) > len(MAPDB_PREFIX):
            rest = urllib.parse.unquote(parsed.path[len(MAPDB_PREFIX):])
            if ".." in rest or rest.startswith("/"):
                self.send_error(400)
                return
            try:
                status, kind, body = cdn_get(CDN + rest)
            except Exception as error:
                self.send_error(502, str(error))
                return
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path == "/_slow":
            query = urllib.parse.parse_qs(parsed.query)
            delay = min(max(float(query.get("ms", ["1000"])[0]), 0.0) / 1000.0, 180.0)
            time.sleep(delay)
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.send_header("Content-Length", str(len(PIXEL)))
            self.end_headers()
            self.wfile.write(PIXEL)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    handler = functools.partial(Handler, directory=ROOT)
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as httpd:
        print("serving %s on http://127.0.0.1:%d" % (ROOT, PORT), flush=True)
        httpd.serve_forever()
