"""Local stand-in for the future HumbleDrive device-track endpoint.

Behaviour is read from mock_mode.txt on every request:
  ok   -> 200 {"accepted": n}
  500  -> 500 server error
  400  -> 400 malformed batch
  401  -> 401 unauthorized
Each batch is checked against the backend contract. Coordinates are never printed.
"""
import json
import re
import sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MODE_FILE = Path(__file__).with_name("mock_mode.txt")
PATH = "/functions/v1/device-track"
TS = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
seen = set()


def check(fix):
    problems = []
    for key in ("lat", "lng", "recorded_at"):
        if fix.get(key) is None:
            problems.append("missing " + key)
    if not TS.match(str(fix.get("recorded_at", ""))):
        problems.append("bad recorded_at")
    if fix.get("lat") == 0 and fix.get("lng") == 0:
        problems.append("0,0 position")
    if fix.get("accuracy_m") is not None:
        problems.append("accuracy_m should be null")
    for key in ("speed_mps", "heading_deg", "hdop", "satellites"):
        if key in fix and fix[key] is not None and not isinstance(fix[key], (int, float)):
            problems.append(key + " not a number")
    return problems


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        mode = MODE_FILE.read_text().strip() if MODE_FILE.exists() else "ok"
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        now = datetime.now().strftime("%H:%M:%S")
        auth = self.headers.get("Authorization", "")
        try:
            fixes = json.loads(raw)["fixes"]
        except (ValueError, KeyError, TypeError):
            fixes = None
        if self.path != PATH:
            print(f"{now} wrong path {self.path}", flush=True)
            return self.reply(404, {"error": "not_found", "message": "unknown path"})
        if fixes is None:
            print(f"{now} BAD JSON body ({len(raw)} bytes)", flush=True)
            return self.reply(400, {"error": "bad_request", "message": "body must be {fixes: [...]}"})
        problems = sorted({p for f in fixes for p in check(f)})
        dupes = sum(1 for f in fixes if f.get("recorded_at") in seen)
        times = [f.get("recorded_at") for f in fixes]
        print(f"{now} POST mode={mode} fixes={len(fixes)} {min(times)} .. {max(times)} "
              f"auth={'bearer' if auth.startswith('Bearer ') else 'MISSING'} "
              f"dupes={dupes} problems={problems or 'none'} bytes={len(raw)}", flush=True)
        if mode == "500":
            return self.reply(500, {"error": "internal", "message": "mock server error"})
        if mode == "400":
            return self.reply(400, {"error": "bad_request", "message": "mock malformed batch"})
        if mode == "401":
            return self.reply(401, {"error": "unauthorized", "message": "mock bad token"})
        seen.update(times)
        return self.reply(200, {"accepted": len(fixes), "duplicates": dupes})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8787
    print(f"mock device-track listening on 0.0.0.0:{port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
