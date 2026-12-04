import gc
import ssl
import asyncio

# Memory notes (ESP32 without PSRAM): TLS buffers come from the same RAM the
# Python heap grows into. To keep TLS working we (1) parse the CA bundle once
# and reuse one SSLContext, (2) never build big contiguous strings - bodies are
# sent as small parts, (3) read at most 1 KB of each reply.

_ctx = None


class UplinkError(Exception):
    pass


def tls_context(ca_path="ca.pem"):
    """One shared SSLContext: CA bundle parsed once, verification required."""
    global _ctx
    if _ctx is None:
        try:
            with open(ca_path, "rb") as f:
                cadata = f.read()
        except OSError:
            raise UplinkError("no pinned CA bundle (%s); refusing unverified HTTPS" % ca_path)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.verify_mode = ssl.CERT_REQUIRED
        ctx.load_verify_locations(cadata=cadata)
        _ctx = ctx
        gc.collect()
    return _ctx


def _parse_url(url):
    scheme, _, rest = url.partition("://")
    hostport, _, path = rest.partition("/")
    if ":" in hostport:
        host, port = hostport.split(":")
        port = int(port)
    else:
        host, port = hostport, (443 if scheme == "https" else 80)
    return scheme == "https", host, port, "/" + path


async def _request(method, url, parts, headers):
    gc.collect()
    tls, host, port, path = _parse_url(url)
    ctx = tls_context() if tls else None
    r, w = await asyncio.open_connection(host, port, ssl=ctx, server_hostname=host if tls else None)
    try:
        head = "%s %s HTTP/1.1\r\nHost: %s\r\nConnection: close\r\nUser-Agent: humbledrive-tracker/1\r\n" % (
            method, path, host)
        for k, v in (headers or {}).items():
            head += "%s: %s\r\n" % (k, v)
        # `parts` is a list of pieces, or a streaming body with .length and
        # .chunks() (read from flash while sending, so the batch never has
        # to sit in RAM during the TLS session).
        streaming = parts is not None and hasattr(parts, "chunks")
        if parts is not None:
            length = parts.length if streaming else sum(len(p) for p in parts)
            head += "Content-Type: application/json\r\nContent-Length: %d\r\n" % length
        w.write((head + "\r\n").encode())
        await w.drain()
        if parts is not None:
            pending = 0
            for p in (parts.chunks() if streaming else parts):
                w.write(p.encode() if isinstance(p, str) else p)
                pending += len(p)
                if pending >= 1024:
                    await w.drain()  # flush often so no big output buffer builds up
                    pending = 0
            await w.drain()
        resp = await r.read(1024)
    finally:
        w.close()
        await w.wait_closed()
    if not resp:
        raise UplinkError("empty HTTP response")
    head, _, payload = resp.partition(b"\r\n\r\n")
    try:
        status = int(head.split(b" ", 2)[1])
    except (IndexError, ValueError):
        raise UplinkError("bad HTTP response")
    return status, payload


async def request(method, url, parts=None, headers=None, timeout=30):
    """Non-blocking HTTP(S) request with an overall time limit. `parts` is a
    list of str/bytes pieces that together form the body. HTTPS always verifies
    the server certificate against the pinned CA bundle and the hostname."""
    return await asyncio.wait_for(_request(method, url, parts, headers), timeout)


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


async def _http_date(host):
    r, w = await asyncio.open_connection(host, 80)
    try:
        w.write(("HEAD / HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n" % host).encode())
        await w.drain()
        while True:
            line = await r.readline()
            if not line or line == b"\r\n":
                return None
            if line.lower().startswith(b"date:"):
                # Date: Sat, 28 Nov 2026 13:28:58 GMT
                p = line.decode().split()
                hh, mm, ss = p[5].split(":")
                return (int(p[4]), _MONTHS.index(p[3]) + 1, int(p[2]), int(hh), int(mm), int(ss))
    finally:
        w.close()
        await w.wait_closed()


async def http_date(host, timeout=10):
    """UTC time from a plain HTTP reply's Date header: (y, mo, d, h, mi, s)."""
    return await asyncio.wait_for(_http_date(host), timeout)
