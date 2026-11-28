# Test only: send https://wxvjajecvklfjxppawdx.supabase.co calls to a local fake (SIMKO_FAKE_SUPABASE). Never shipped.
import os, urllib.request
_fake = os.environ.get("SIMKO_FAKE_SUPABASE", "")
if _fake:
    _real = urllib.request.urlopen
    def _urlopen(req, *a, **k):
        url = req.full_url if isinstance(req, urllib.request.Request) else str(req)
        if url.startswith("https://wxvjajecvklfjxppawdx.supabase.co"):
            new = _fake.rstrip("/") + url[len("https://wxvjajecvklfjxppawdx.supabase.co"):]
            if isinstance(req, urllib.request.Request):
                req.full_url = new
            else:
                req = new
        return _real(req, *a, **k)
    urllib.request.urlopen = _urlopen
