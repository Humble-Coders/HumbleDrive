import os
import json
import time
import socket
import network
import asyncio

FILE = "wifi.json"
AP_IP = "192.168.4.1"
MAX_SAVED = 10


# ---------- saved networks ----------

def load():
    try:
        with open(FILE) as f:
            nets = json.load(f)
        return nets if isinstance(nets, list) else []
    except (OSError, ValueError):
        return []


def _save(nets):
    with open(FILE + ".tmp", "w") as f:
        json.dump(nets[:MAX_SAVED], f)
    os.rename(FILE + ".tmp", FILE)


def add(ssid, password):
    nets = [n for n in load() if n.get("ssid") != ssid]
    nets.insert(0, {"ssid": ssid, "password": password})
    _save(nets)


def forget(ssid):
    _save([n for n in load() if n.get("ssid") != ssid])


def migrate_secrets_file():
    """Move a filled-in wifi_secrets.py into wifi.json, then delete it."""
    try:
        import wifi_secrets
    except ImportError:
        return
    ssid = getattr(wifi_secrets, "WIFI_SSID", "")
    pw = getattr(wifi_secrets, "WIFI_PASSWORD", "")
    if ssid and ssid != "your-wifi-name":
        add(ssid, pw)
        print("wifi: imported 1 network from wifi_secrets.py")
    os.remove("wifi_secrets.py")


# ---------- small helpers ----------

def _esc(s):
    return (str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;").replace("'", "&#39;"))


def _unquote(s):
    s = s.replace("+", " ")
    out = bytearray()
    i = 0
    b = s.encode()
    while i < len(b):
        if b[i] == 37 and i + 2 < len(b):  # '%'
            try:
                out.append(int(b[i + 1:i + 3], 16))
                i += 3
                continue
            except ValueError:
                pass
        out.append(b[i])
        i += 1
    return out.decode()


def _form(body):
    out = {}
    for pair in body.split("&"):
        if "=" in pair:
            k, v = pair.split("=", 1)
            out[_unquote(k)] = _unquote(v)
    return out


# ---------- manager ----------

class WifiManager:
    def __init__(self, ap_ssid, ap_password, status_fn):
        self.sta = network.WLAN(network.WLAN.IF_STA)
        self.sta.active(True)
        self.set_txpower()
        self.ap = network.WLAN(network.WLAN.IF_AP)
        self.ap.active(False)
        self.ap_ssid = ap_ssid
        self.ap_password = ap_password
        self.status_fn = status_fn
        self.state = "starting"
        self.ssid = None
        self.scan = []
        self.portal_until = 0
        self.portal_seen = 0
        self.http = None
        self.dns_task = None
        self.wake = asyncio.Event()

    def connected(self):
        return self.sta.isconnected()

    def set_txpower(self):
        """Cap transmit power so Wi-Fi bursts draw less current from USB."""
        try:
            import config
            dbm = getattr(config, "WIFI_TXPOWER_DBM", None)
            if dbm:
                self.sta.config(txpower=dbm)
                print("wifi: transmit power set to", self.sta.config("txpower"), "dBm")
        except Exception as e:
            print("wifi: could not set transmit power:", e)

    # ----- station side -----

    def _scan(self):
        try:
            found = {}
            for s in self.sta.scan():
                name = s[0].decode("utf-8", "replace")
                if name and s[3] > found.get(name, -999):
                    found[name] = s[3]
            self.scan = sorted(found.items(), key=lambda x: -x[1])
        except OSError:
            pass
        return dict(self.scan)

    async def _try_connect(self):
        nets = load()
        if not nets:
            self.state = "no saved Wi-Fi networks"
            return False
        found = self._scan()
        # Saved order is priority order (first = preferred); signal strength
        # only matters if the preferred network fails to connect.
        cands = [n for n in nets if n.get("ssid") in found]
        if not cands:
            self.state = "no saved network in range"
            return False
        for n in cands:
            self.state = "connecting to " + n["ssid"]
            print("wifi:", self.state)
            self.sta.disconnect()
            await asyncio.sleep_ms(300)
            self.sta.connect(n["ssid"], n.get("password", ""))
            for i in range(40):
                if self.sta.isconnected():
                    self.ssid = n["ssid"]
                    self.state = "connected to " + n["ssid"]
                    print("wifi:", self.state, self.sta.ifconfig()[0])
                    self.set_txpower()  # some IDF versions reset it on connect
                    return True
                # Right after connect() the status still shows the PREVIOUS
                # attempt's result (often NO_AP_FOUND) for a moment. Only
                # trust a failure status after a few seconds, or a single
                # stale code would cancel every later attempt.
                if i >= 8 and self.sta.status() in (network.STAT_WRONG_PASSWORD, network.STAT_NO_AP_FOUND,
                                                    network.STAT_CONNECT_FAIL, network.STAT_HANDSHAKE_TIMEOUT):
                    break
                await asyncio.sleep_ms(500)
            if self.sta.status() == network.STAT_WRONG_PASSWORD:
                self.state = "wrong password for " + n["ssid"]
            else:
                self.state = "could not join " + n["ssid"]
            print("wifi:", self.state)
            self.sta.disconnect()
        return False

    def _preferred_in_range(self):
        """A saved network ranked above the current one that is in range now."""
        nets = load()
        names = [n.get("ssid") for n in nets]
        if self.ssid not in names or names.index(self.ssid) == 0:
            return None
        found = self._scan()
        for n in names[: names.index(self.ssid)]:
            if n in found:
                return n
        return None

    async def run(self):
        last_upgrade_check = time.ticks_ms()
        while True:
            if not self.sta.isconnected():
                self.ssid = None
                user_busy = self.ap.active() and time.ticks_diff(time.ticks_ms(), self.portal_seen) < 45000
                if not user_busy:
                    await self._try_connect()
            elif time.ticks_diff(time.ticks_ms(), last_upgrade_check) > 120000:
                # On a lower-priority network: every 2 min, switch if a
                # preferred one (e.g. the phone hotspot) has come into range.
                last_upgrade_check = time.ticks_ms()
                better = self._preferred_in_range()
                if better:
                    print("wifi: preferred network", better, "in range, switching")
                    self.sta.disconnect()
                    await asyncio.sleep_ms(500)
                    await self._try_connect()
            if self.sta.isconnected():
                if self.ap.active() and time.ticks_diff(time.ticks_ms(), self.portal_until) > 0:
                    await self.stop_portal()
            elif not self.ap.active():
                await self.start_portal(0)
            self.wake.clear()
            try:
                await asyncio.wait_for(self.wake.wait(), 30 if not self.sta.isconnected() else 10)
            except asyncio.TimeoutError:
                pass

    # ----- setup portal -----

    async def start_portal(self, seconds):
        self.portal_until = time.ticks_add(time.ticks_ms(), seconds * 1000)
        if self.ap.active():
            return
        self.ap.active(True)
        self.ap.config(ssid=self.ap_ssid, key=self.ap_password, security=network.WLAN.SEC_WPA2)
        while not self.ap.active():
            await asyncio.sleep_ms(100)
        self.http = await asyncio.start_server(self._http, AP_IP, 80)
        self.dns_task = asyncio.create_task(self._dns())
        print("portal: open, join hotspot", self.ap_ssid, "then visit http://" + AP_IP)

    async def stop_portal(self):
        if self.http:
            self.http.close()
            await self.http.wait_closed()
            self.http = None
        self.ap.active(False)  # also ends the DNS loop
        print("portal: closed")

    async def _dns(self):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((AP_IP, 53))
        sock.setblocking(False)
        answer = b"\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04" + bytes(int(x) for x in AP_IP.split("."))
        try:
            while self.ap.active():
                try:
                    data, addr = sock.recvfrom(512)
                except OSError:
                    await asyncio.sleep_ms(50)
                    continue
                if len(data) < 17:
                    continue
                end = 12
                while end < len(data) and data[end]:
                    end += data[end] + 1
                end += 5
                # every name resolves to the portal, so phones show the sign-in page
                sock.sendto(data[:2] + b"\x81\x80\x00\x01\x00\x01\x00\x00\x00\x00" + data[12:end] + answer, addr)
        finally:
            sock.close()

    async def _send(self, w, code, body, extra=""):
        reason = {200: "OK", 302: "Found", 404: "Not Found"}.get(code, "OK")
        body = body.encode()
        w.write(("HTTP/1.1 %d %s\r\nContent-Type: text/html; charset=utf-8\r\n"
                 "Content-Length: %d\r\nCache-Control: no-store\r\nConnection: close\r\n%s\r\n"
                 % (code, reason, len(body), extra)).encode())
        w.write(body)
        await w.drain()

    async def _http(self, r, w):
        try:
            line = await r.readline()
            parts = line.decode().split(" ")
            method = parts[0]
            path = parts[1] if len(parts) > 1 else "/"
            length = 0
            while True:
                h = await r.readline()
                if not h or h == b"\r\n":
                    break
                if h.lower().startswith(b"content-length:"):
                    length = min(int(h.split(b":")[1]), 2048)
            body = (await r.readexactly(length)).decode() if length else ""
            self.portal_seen = time.ticks_ms()
            route = path.split("?")[0]
            if route == "/" or route == "/index.html":
                await self._send(w, 200, self._page())
            elif route == "/scan":
                self._scan()
                await self._send(w, 302, "", "Location: http://%s/\r\n" % AP_IP)
            elif route == "/save" and method == "POST":
                f = _form(body)
                ssid = f.get("ssid", "").strip()
                if not ssid:
                    await self._send(w, 200, self._page("Enter a network name first."))
                else:
                    add(ssid, f.get("password", ""))
                    self.portal_until = time.ticks_add(time.ticks_ms(), 30000)
                    self.portal_seen = time.ticks_add(time.ticks_ms(), -60000)
                    self.sta.disconnect()
                    self.wake.set()
                    await self._send(w, 200, self._saved(ssid))
            elif route == "/forget" and method == "POST":
                forget(_form(body).get("ssid", ""))
                await self._send(w, 302, "", "Location: http://%s/\r\n" % AP_IP)
            else:
                await self._send(w, 302, "", "Location: http://%s/\r\n" % AP_IP)
        except Exception as e:
            print("portal: request error", e)
        finally:
            try:
                w.close()
                await w.wait_closed()
            except Exception:
                pass

    # ----- pages -----

    def _shell(self, inner):
        return ("<!doctype html><html><head><meta charset=utf-8>"
                "<meta name=viewport content='width=device-width,initial-scale=1'>"
                "<title>Tracker setup</title><style>"
                "body{font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:16px;color:#222;background:#fafafa}"
                "h1{font-size:20px}h2{font-size:16px;margin-top:24px}"
                ".card{background:#fff;border:1px solid #ddd;border-radius:10px;padding:12px;margin:8px 0}"
                "input,button{font-size:16px;padding:10px;border-radius:8px;border:1px solid #bbb;width:100%;box-sizing:border-box;margin:4px 0}"
                "button{background:#1d4ed8;color:#fff;border:0}.net{background:#eef2ff;color:#1e3a8a;text-align:left}"
                ".row{display:flex;justify-content:space-between;align-items:center;gap:8px}"
                ".small{font-size:13px;color:#666}.err{color:#b91c1c}.fg{background:#fee2e2;color:#991b1b;width:auto}"
                "</style></head><body>" + inner + "</body></html>")

    def _page(self, error=""):
        st = self.status_fn()
        rows = "".join("<div class=row><span>%s</span><b>%s</b></div>" % (_esc(k), _esc(v)) for k, v in st)
        nearby = "".join(
            "<button type=button class=net onclick=\"document.getElementById('s').value=this.dataset.s;"
            "document.getElementById('p').focus()\" data-s=\"%s\">%s <span class=small>(%d dBm)</span></button>"
            % (_esc(n), _esc(n), rssi) for n, rssi in self.scan[:12])
        saved = "".join(
            "<form method=post action=/forget class=row><span>%s</span>"
            "<input type=hidden name=ssid value=\"%s\"><button class=fg>Forget</button></form>"
            % (_esc(n["ssid"]), _esc(n["ssid"])) for n in load())
        return self._shell(
            "<h1>HumbleDrive tracker</h1><div class=card>%s</div>"
            "<h2>Connect to Wi-Fi or a hotspot</h2>%s"
            "<form method=post action=/save class=card>"
            "<label>Network name<input id=s name=ssid autocomplete=off autocapitalize=none></label>"
            "<label>Password<input id=p name=password type=password></label>"
            "<button>Save and connect</button>"
            "<p class=small>2.4 GHz networks only. Tap a network below to fill in its name.</p></form>"
            "<h2>Nearby networks</h2>%s<p><a href=/scan>Scan again</a></p>"
            "<h2>Saved networks</h2><div class=card>%s</div>"
            % (rows, "<p class=err>%s</p>" % _esc(error) if error else "",
               nearby or "<p class=small>None found yet.</p>",
               saved or "<span class=small>None yet.</span>"))

    def _saved(self, ssid):
        return self._shell(
            "<h1>Saved</h1><div class=card><p>The tracker is now connecting to <b>%s</b>.</p>"
            "<p>If it succeeds, this setup hotspot switches off within about a minute and your phone "
            "goes back to its normal network.</p><p>If the hotspot stays, the password was probably wrong. "
            "Reconnect and open <b>http://%s</b> to check the status.</p></div>"
            "<p><a href=/>Back</a></p>" % (_esc(ssid), AP_IP))
