"""Cloud sign-in for encrypted backup (SIMKO_CLOUD_BACKUP=1).

Email one-time code on the approved Supabase project only (wxvjajecvklfjxppawdx).
Tokens live in process memory (offline_sync._TOKENS), never on disk or in logs,
so the user signs in to the cloud again after the app restarts. Backups made
while signed out stay encrypted in the local outbox and upload after sign-in.
"""
from __future__ import annotations

import json
import os
import re
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import offline_sync

_STATE = {"email": "", "owner": ""}
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$")


def _base() -> tuple[str, str]:
    if not offline_sync.cloud_configured():
        raise PermissionError("cloud not configured")
    return offline_sync.cloud_url().rstrip("/"), os.environ.get("SUPABASE_ANON_KEY", "").strip()


def _post(path: str, body: dict, opener=None) -> dict:
    url, key = _base()
    req = Request(url + path, method="POST", data=json.dumps(body).encode(),
                  headers={"apikey": key, "Content-Type": "application/json"})
    with (opener or urlopen)(req, timeout=20) as response:
        raw = response.read()
    return json.loads(raw) if raw else {}


def status(owner: str) -> dict:
    with offline_sync._TOKENS_LOCK:
        signed = bool(offline_sync._TOKENS.get("access")) and _STATE["owner"] == owner and bool(owner)
    return {"ok": True, "configured": offline_sync.cloud_configured(), "signed_in": signed,
            "email": _STATE["email"] if signed else ""}


def send_code(owner: str, email: str, *, opener=None) -> dict:
    email = (email or "").strip().lower()
    if not owner:
        return {"ok": False, "error": "sign in required"}
    if not _EMAIL.match(email):
        return {"ok": False, "error": "Enter a valid email address."}
    try:
        _post("/auth/v1/otp", {"email": email, "create_user": True}, opener)
    except HTTPError as exc:
        if exc.code == 429:
            return {"ok": False, "error": "Too many codes asked for. Wait a minute and try again."}
        return {"ok": False, "error": "Could not send the code. Try again."}
    except Exception:
        return {"ok": False, "error": "The cloud is not reachable. Backups stay on this computer for now."}
    return {"ok": True, "sent": True, "email": email}


def verify_code(owner: str, email: str, code: str, *, opener=None) -> dict:
    email = (email or "").strip().lower()
    code = re.sub(r"\s+", "", code or "")
    if not owner:
        return {"ok": False, "error": "sign in required"}
    body = None
    if "token=" in code:
        # The default Supabase emails carry a link, not a code: accept the pasted link (not clicked).
        from urllib.parse import urlparse, parse_qs
        parsed = urlparse(code)
        q = parse_qs(parsed.query)
        token, kind = (q.get("token") or [""])[0], (q.get("type") or ["magiclink"])[0]
        if parsed.netloc == offline_sync.PODCODER_PROJECT_REF + ".supabase.co" and re.fullmatch(r"[0-9a-f]{20,128}", token) and kind in ("signup", "magiclink", "email"):
            body = {"type": kind, "token_hash": token}
    elif _EMAIL.match(email) and re.fullmatch(r"\d{6,10}", code):
        body = {"type": "email", "email": email, "token": code}
    if body is None:
        return {"ok": False, "error": "Paste the link from the email, or type the code."}
    try:
        doc = _post("/auth/v1/verify", body, opener)
    except HTTPError:
        return {"ok": False, "error": "That code did not work. Ask for a new one."}
    except Exception:
        return {"ok": False, "error": "The cloud is not reachable. Try again."}
    if not isinstance(doc, dict) or not doc.get("access_token"):
        return {"ok": False, "error": "That code did not work. Ask for a new one."}
    with offline_sync._TOKENS_LOCK:
        offline_sync._TOKENS.clear()
        offline_sync._TOKENS.update(env_access=os.environ.get("SUPABASE_ACCESS_TOKEN", ""),
                                    access=str(doc["access_token"]), refresh=str(doc.get("refresh_token") or ""))
    _STATE.update(email=email, owner=owner)
    os.environ["SIMKO_SYNC_LOCAL_USER"] = owner  # cloud_backup only uploads for the mapped local account
    return {"ok": True, "signed_in": True, "email": email}


def sign_out(owner: str) -> dict:
    with offline_sync._TOKENS_LOCK:
        offline_sync._TOKENS.clear()
        offline_sync._TOKENS.update(env_access=os.environ.get("SUPABASE_ACCESS_TOKEN", ""), access="", refresh="")
    if os.environ.get("SIMKO_SYNC_LOCAL_USER") == owner:
        os.environ.pop("SIMKO_SYNC_LOCAL_USER", None)
    _STATE.update(email="", owner="")
    return {"ok": True, "signed_in": False}
