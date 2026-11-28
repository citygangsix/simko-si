# Test only: tiny fake of Supabase auth (email OTP) + storage for the backup UI test. Logs every call as JSON lines.
import json, os, sys, uuid
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
PORT = int(sys.argv[1]); LOG = sys.argv[2]; STORE = sys.argv[3]
os.makedirs(STORE, exist_ok=True)
UID = str(uuid.UUID(int=0x1234))
TOK = {}
def log(d):
    with open(LOG, "a") as f: f.write(json.dumps(d) + "\n")
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def _authed(self):
        return self.headers.get("Authorization", "") == "Bearer " + TOK.get("access", "-") and self.headers.get("apikey", "").startswith("sb_publishable_")
    def do_GET(self):
        log({"m": "GET", "p": self.path, "authed": self._authed()})
        if self.path == "/auth/v1/user":
            return self._send(200, {"id": UID}) if self._authed() else self._send(401, {"msg": "no"})
        pre = "/storage/v1/object/authenticated/simko-backups/"
        if self.path.startswith(pre):
            if not self._authed(): return self._send(401, {})
            fp = os.path.join(STORE, self.path[len(pre):])
            if os.path.isfile(fp): return self._send(200, open(fp, "rb").read(), "application/octet-stream")
            return self._send(404, {"error": "not found"})
        self._send(404, {})
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0); raw = self.rfile.read(n) if n else b""
        if self.path == "/auth/v1/otp":
            body = json.loads(raw or b"{}"); log({"m": "POST", "p": self.path, "email": body.get("email"), "apikey": self.headers.get("apikey", "")[:15]})
            return self._send(200, {})
        if self.path == "/auth/v1/verify":
            body = json.loads(raw or b"{}")
            ok = (body.get("type") == "email" and body.get("token") == "123456") or (body.get("type") in ("signup", "magiclink") and body.get("token_hash") == "ab12" * 14 and not TOK.get("used"))
            log({"m": "POST", "p": self.path, "email": body.get("email"), "type": body.get("type"), "ok": ok})
            if not ok: return self._send(403, {"msg": "Token has expired or is invalid"})
            if body.get("token_hash"): TOK["used"] = True
            TOK["access"] = "acc-" + uuid.uuid4().hex; return self._send(200, {"access_token": TOK["access"], "refresh_token": "ref-1", "user": {"id": UID}})
        pre = "/storage/v1/object/"
        if self.path.startswith("/storage/v1/object/list/simko-backups"):
            if not self._authed(): return self._send(401, {})
            prefix = json.loads(raw or b"{}").get("prefix", "")
            d = os.path.join(STORE, prefix)
            names = sorted(os.listdir(d), reverse=True) if os.path.isdir(d) else []
            log({"m": "POST", "p": "list", "prefix": prefix, "n": len(names)})
            return self._send(200, [{"name": x} for x in names])
        if self.path.startswith(pre + "simko-backups/"):
            if not self._authed(): return self._send(401, {})
            name = self.path[len(pre + "simko-backups/"):]
            fp = os.path.join(STORE, name)
            log({"m": "POST", "p": "upload", "name": name, "bytes": len(raw)})
            if os.path.exists(fp): return self._send(409, {"error": "exists"})
            os.makedirs(os.path.dirname(fp), exist_ok=True); open(fp, "wb").write(raw)
            return self._send(200, {"Key": name})
        self._send(404, {})
ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
