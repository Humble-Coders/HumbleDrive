import gc
import os
import sys
import json
import time
import asyncio
import esp32
from machine import UART, Pin, RTC

import config
import uplink
import wifimgr
from gps import GPS
from store import Store


def read_file(path, binary=False):
    try:
        with open(path, "rb" if binary else "r") as f:
            data = f.read()
        return data if binary else data.strip()
    except OSError:
        return None


def _json_field(payload, key):
    """Read one field from a (possibly chunk-encoded) JSON reply body."""
    try:
        s = payload.decode()
        return json.loads(s[s.index("{"):s.rindex("}") + 1]).get(key)
    except (ValueError, AttributeError):
        return None


def _ap_password():
    pw = read_file("ap_password.txt")
    if pw and len(pw) >= 8:
        return pw
    alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    pw = "".join(alphabet[b % len(alphabet)] for b in os.urandom(12))
    with open("ap_password.txt", "w") as f:
        f.write(pw)
    print("portal: generated a new hotspot password in ap_password.txt")
    return pw


class App:
    def __init__(self):
        self.led = Pin(config.LED_PIN, Pin.OUT)
        self.button = Pin(config.BUTTON_PIN, Pin.IN, Pin.PULL_UP)
        uart = UART(config.GPS_UART, baudrate=config.GPS_BAUD, rx=config.GPS_RX_PIN,
                    tx=config.GPS_TX_PIN, rxbuf=2048, timeout=0)
        self.gps = GPS(uart)
        self.store = Store(config.SEGMENT_MAX_FIXES, config.MIN_FREE_BYTES)
        wifimgr.migrate_secrets_file()
        self.wifi = wifimgr.WifiManager("HumbleDrive-Tracker", _ap_password(), self.status_rows)
        mac = self.wifi.sta.config("mac")
        self.device_id = ":".join("%02x" % b for b in mac)
        self.wifi.ap_ssid = "HumbleDrive-Tracker-%02X%02X" % (mac[4], mac[5])
        self.upload_state = "starting"
        self.fault = False
        self.failures = 0
        self.sent = 0
        self.last_saved = None
        self.clock_ok = False
        self.clock_source = None
        self.last_checkin = time.ticks_add(time.ticks_ms(), -10 ** 6)
        self.last_ok_ms = None    # last 2xx from the server (batch or check-in)
        self.last_err_ms = None   # last failed exchange (network, 5xx, 4xx)
        self.sent_flash = False   # LED flashes once per accepted batch
        self.enomem_run = 0       # consecutive TLS out-of-memory failures

    # ----- status -----

    def gps_text(self):
        if self.gps.fresh_fix():
            return "fix, %s satellites, HDOP %s" % (self.gps.sats, self.gps.hdop)
        return "searching (%d satellites in view)" % self.gps.in_view

    def status_rows(self):
        return [("Wi-Fi", self.wifi.state), ("GPS", self.gps_text()),
                ("Queued fixes", self.store.pending()), ("Sent fixes", self.sent),
                ("Upload", self.upload_state), ("Device ID", self.device_id)]

    # ----- clock (TLS certificate checks need the real date) -----

    def sync_clock_from_gps(self):
        if self.gps.utc and self.gps.fresh_fix():
            y, mo, d, h, mi, s = self.gps.utc
            RTC().datetime((y, mo, d, 0, h, mi, s, 0))
            if self.clock_source != "gps":
                print("clock: set from GPS")
            self.clock_ok = True
            self.clock_source = "gps"

    async def ensure_clock(self):
        """The board has no clock battery. Order: GPS (sample task), NTP, then
        the Date header of a plain HTTP reply (networks that block NTP)."""
        if self.clock_ok:
            return
        try:
            import ntptime
            ntptime.timeout = 3
            ntptime.settime()
            self.clock_ok = True
            self.clock_source = "ntp"
            print("clock: set from internet time (NTP)")
            return
        except Exception as e:
            print("clock: NTP failed", e)
        try:
            host = config.SUPABASE_URL.split("://", 1)[1]
            t = await uplink.http_date(host)
            if t:
                RTC().datetime((t[0], t[1], t[2], 0, t[3], t[4], t[5], 0))
                self.clock_ok = True
                self.clock_source = "http"  # unauthenticated: GPS replaces it on the next fix
                print("clock: set from HTTP Date header")
        except Exception as e:
            print("clock: HTTP date failed", e)

    # ----- tasks -----

    async def gps_task(self):
        while True:
            self.gps.poll()
            await asyncio.sleep_ms(100)

    async def sample_task(self):
        n = 0
        while True:
            await asyncio.sleep(config.SAMPLE_SECONDS)
            fix = self.gps.fresh_fix()
            if fix and fix["recorded_at"] != self.last_saved:
                self.store.append(dict(fix))
                self.last_saved = fix["recorded_at"]
            n += 1
            if fix and (self.clock_source != "gps" or n % 720 == 0):
                self.sync_clock_from_gps()
            gc.collect()

    async def upload_task(self):
        delay = config.SEND_SECONDS
        while True:
            await asyncio.sleep(delay)
            delay = config.SEND_SECONDS
            if self.fault:
                continue
            if not self.wifi.connected():
                self.upload_state = "waiting for Wi-Fi"
                continue
            token = read_file("device_token.txt")
            if not token:
                self.upload_state = "no device token yet (storing only)"
                continue
            endpoint = read_file("dev_endpoint.txt") or (config.SUPABASE_URL + config.TRACK_PATH)
            name, count, body = self.store.oldest_body()
            if name is None:
                # No positions yet (e.g. no GPS fix): send an empty batch now and
                # then so the dashboard shows "Connected, waiting for GPS".
                if time.ticks_diff(time.ticks_ms(), self.last_checkin) >= config.CHECKIN_SECONDS * 1000:
                    await self.check_in(endpoint, token)
                continue
            if not count:
                self.store.remove(name)
                continue
            await self.ensure_clock()
            if endpoint.startswith("https") and not self.clock_ok:
                self.upload_state = "waiting for the correct time (needed for HTTPS)"
                continue
            # The body streams from flash while sending, so the TLS handshake
            # happens with the batch still on flash, not in RAM.
            gc.collect()
            try:
                status, payload = await uplink.request("POST", endpoint, body,
                                                       {"Authorization": "Bearer " + token})
            except Exception as e:
                self.failures += 1
                self.last_err_ms = time.ticks_ms()
                delay = min(config.SEND_SECONDS * 2 ** self.failures, config.MAX_BACKOFF_SECONDS)
                self.upload_state = "network error (%s %s), retry in %d s" % (
                    type(e).__name__, e, delay)
                print("upload:", self.upload_state)
                self.note_enomem(e)
                continue
            body = None
            if 200 <= status < 300:
                self.store.remove(name)
                self.failures = 0
                self.enomem_run = 0
                self.sent += count
                self.last_checkin = self.last_ok_ms = time.ticks_ms()
                self.sent_flash = True
                rejected = _json_field(payload, "rejected")
                self.upload_state = "OK, sent %d fixes (HTTP %d%s)" % (
                    count, status, ", %s rejected by server" % rejected if rejected else "")
                if self.store.segments():
                    delay = 1  # backlog: keep draining
            elif status in (401, 403):
                self.fault = True
                self.upload_state = "STOPPED: token rejected (HTTP %d)" % status
            elif status in (400, 422):
                self.store.reject(name, status, payload[:300].decode("utf-8", "replace"))
                self.upload_state = "server rejected batch (HTTP %d), %d fixes moved to q/rejected.jsonl" % (
                    status, count)
            else:
                self.failures += 1
                self.last_err_ms = time.ticks_ms()
                delay = min(config.SEND_SECONDS * 2 ** self.failures, config.MAX_BACKOFF_SECONDS)
                self.upload_state = "server error HTTP %d, retry in %d s" % (status, delay)
            print("upload:", self.upload_state, payload[:200] if status >= 300 else "")

    def note_enomem(self, e):
        """Last-resort watchdog: if TLS keeps failing for lack of RAM, restart.
        Queued fixes are on flash and the GPS module stays powered (keeps its
        fix), so a restart costs ~10 s and gives TLS a fresh heap."""
        if "ENOMEM" in str(e) or getattr(e, "errno", None) == 12:
            self.enomem_run += 1
            if self.enomem_run >= 3:
                print("upload: repeated ENOMEM, restarting to free memory")
                time.sleep_ms(200)
                import machine
                machine.reset()
        else:
            self.enomem_run = 0

    async def check_in(self, endpoint, token):
        await self.ensure_clock()
        if endpoint.startswith("https") and not self.clock_ok:
            self.upload_state = "waiting for the correct time (needed for HTTPS)"
            return
        self.last_checkin = time.ticks_ms()
        try:
            status, payload = await uplink.request("POST", endpoint, ['{"fixes":[]}'],
                                                   {"Authorization": "Bearer " + token})
        except Exception as e:
            self.last_err_ms = time.ticks_ms()
            self.upload_state = "check-in failed (%s %s)" % (type(e).__name__, e)
            print("upload:", self.upload_state)
            sys.print_exception(e)
            return
        if 200 <= status < 300:
            self.last_ok_ms = time.ticks_ms()
            self.upload_state = "connected to server, waiting for GPS positions"
        elif status in (401, 403):
            self.fault = True
            self.upload_state = "STOPPED: token rejected (HTTP %d)" % status
        else:
            self.last_err_ms = time.ticks_ms()
            self.upload_state = "check-in got HTTP %d" % status
        print("upload: check-in ->", self.upload_state)

    def server_ok(self):
        """True unless the latest server exchange failed."""
        if self.last_err_ms is None:
            return True
        if self.last_ok_ms is None:
            return False
        return time.ticks_diff(self.last_ok_ms, self.last_err_ms) > 0

    def gps_silent(self):
        rx = self.gps.rx_ms
        return rx is None or time.ticks_diff(time.ticks_ms(), rx) > 5000

    async def _blinks(self, n, on=120, off=180, pause=900):
        for _ in range(n):
            self.led.on(); await asyncio.sleep_ms(on)
            self.led.off(); await asyncio.sleep_ms(off)
        await asyncio.sleep_ms(pause)

    async def led_task(self):
        """The blue LED tells the whole story without a laptop. Most serious
        problem wins:
          solid on            token rejected by the server
          slow blink (1 s)    no Wi-Fi yet, searching
          2 blinks + pause    setup hotspot open (join it from a phone)
          mostly on, blips    GPS module not sending anything (power/wiring)
          3 blinks + pause    Wi-Fi fine, but the server isn't accepting
          fast blink          all connected, GPS searching for satellites
          dark + one flash    ALL GOOD: each flash = positions accepted
        """
        led = self.led
        while True:
            if self.fault:
                led.on(); await asyncio.sleep_ms(500)
            elif self.wifi.ap.active():
                await self._blinks(2)
            elif not self.wifi.connected():
                led.on(); await asyncio.sleep_ms(1000)
                led.off(); await asyncio.sleep_ms(1000)
            elif self.gps_silent():
                led.on(); await asyncio.sleep_ms(1400)
                led.off(); await asyncio.sleep_ms(150)
            elif not self.server_ok():
                await self._blinks(3)
            elif not self.gps.fresh_fix():
                led.on(); await asyncio.sleep_ms(100)
                led.off(); await asyncio.sleep_ms(150)
            elif self.sent_flash:
                self.sent_flash = False
                led.on(); await asyncio.sleep_ms(250)
                led.off(); await asyncio.sleep_ms(250)
            else:
                led.off(); await asyncio.sleep_ms(100)

    async def button_task(self):
        held = 0
        while True:
            await asyncio.sleep_ms(100)
            if self.button.value() == 0:
                held += 1
                if held == 20:
                    print("button: opening setup portal")
                    await self.wifi.start_portal(config.PORTAL_BUTTON_SECONDS)
            else:
                held = 0

    async def gps_debug_task(self):
        """If gps_debug.txt exists on the board, print the GPS state as one JSON
        line per second (read by the live signal page on the PC)."""
        n = 0
        on = False
        while True:
            await asyncio.sleep(1)
            if n % 10 == 0:
                on = read_file("gps_debug.txt") is not None
            n += 1
            if not on:
                continue
            g = self.gps
            fx = g.fresh_fix()
            t = g.utc
            print("GPS " + json.dumps({
                "rx_age": time.ticks_diff(time.ticks_ms(), g.rx_ms) / 1000 if g.rx_ms is not None else None,
                "in_view": g.in_view, "used": g.sats, "hdop": g.hdop, "snr": g.snr,
                "fix": fx is not None,
                "lat": fx["lat"] if fx else None, "lng": fx["lng"] if fx else None,
                "speed": fx["speed_mps"] if fx else None,
                "utc": "%02d:%02d:%02d" % t[3:6] if t else None,
                "wifi": self.wifi.state, "upload": self.upload_state,
                "queued": self.store.cur_count + len(self.store.segments()) * config.SEGMENT_MAX_FIXES,
            }))

    async def log_task(self):
        while True:
            heap = esp32.idf_heap_info(esp32.HEAP_DATA)
            print("status: wifi=%s | gps=%s | queued batches=%d + %d current | upload=%s | flash free=%dKB"
                  " | mem py=%d/%dKB idf=%dKB largest=%dKB"
                  % (self.wifi.state, self.gps_text(), len(self.store.segments()),
                     self.store.cur_count, self.upload_state, self.store.free_bytes() // 1024,
                     gc.mem_free() // 1024, (gc.mem_free() + gc.mem_alloc()) // 1024,
                     sum(h[1] for h in heap) // 1024,
                     max(h[2] for h in heap) // 1024))
            await asyncio.sleep(30)

    async def _guard(self, name, fn):
        # A crashing task restarts instead of dying silently.
        while True:
            try:
                await fn()
            except Exception as e:
                print("task %s crashed, restarting:" % name)
                sys.print_exception(e)
                gc.collect()
                await asyncio.sleep(2)

    async def run(self):
        print("tracker: device", self.device_id, "hotspot name", self.wifi.ap_ssid)
        # Collect garbage early and often so the Python heap does not grow into
        # the RAM that TLS needs (ESP32 split heap).
        gc.collect()
        gc.threshold(8 * 1024)
        try:
            uplink.tls_context()  # parse the CA bundle once, while RAM is plentiful
        except Exception as e:
            print("tls: CA bundle problem:", e)
        for name, fn in (("gps", self.gps_task), ("sample", self.sample_task),
                         ("upload", self.upload_task), ("led", self.led_task),
                         ("button", self.button_task), ("log", self.log_task),
                         ("gpsdebug", self.gps_debug_task)):
            asyncio.create_task(self._guard(name, fn))
        await self._guard("wifi", self.wifi.run)
