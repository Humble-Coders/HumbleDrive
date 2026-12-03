import time


def _checksum_ok(line):
    if not line.startswith("$") or "*" not in line:
        return False
    body, cs = line[1:].split("*", 1)
    c = 0
    for ch in body:
        c ^= ord(ch)
    try:
        return c == int(cs[:2], 16)
    except ValueError:
        return False


def _deg(value, hemi):
    if not value:
        return None
    dot = value.index(".")
    deg = float(value[: dot - 2]) + float(value[dot - 2 :]) / 60
    return -deg if hemi in ("S", "W") else deg


class GPS:
    """Parses NMEA from the NEO-6M. `fix` holds the latest valid fix in the
    backend's format, or None while the receiver has no valid position."""

    def __init__(self, uart):
        self.uart = uart
        self.buf = b""
        self.fix = None
        self.fix_ms = 0
        self.utc = None
        self.hdop = None
        self.sats = None
        self.in_view = 0
        self.snr = {}
        self._sv = {}
        self.rx_ms = None  # last time any byte arrived from the module

    def poll(self):
        # Read in small pieces so a backlog never needs one big allocation.
        for _ in range(16):
            data = self.uart.read(512)
            if not data:
                return
            self.rx_ms = time.ticks_ms()
            self.buf += data
            if len(self.buf) > 1024:
                self.buf = self.buf[-512:]
            while b"\n" in self.buf:
                raw, self.buf = self.buf.split(b"\n", 1)
                try:
                    line = raw.decode().strip()
                except UnicodeError:
                    continue
                if _checksum_ok(line):
                    try:
                        self._handle(line)
                    except (ValueError, IndexError):
                        pass

    def _handle(self, line):
        f = line.split("*")[0].split(",")
        kind = f[0][3:]
        if kind == "GGA" and len(f) > 8:
            self.sats = int(f[7]) if f[7] else None
            self.hdop = float(f[8]) if f[8] else None
        elif kind == "GSV" and len(f) > 3:
            total, num = int(f[1] or 1), int(f[2] or 1)
            if num == 1:
                self._sv = {}
            self.in_view = int(f[3] or 0)
            for i in range(4, len(f) - 3, 4):
                if f[i]:
                    self._sv[f[i]] = int(f[i + 3]) if f[i + 3] else 0
            if num == total:
                self.snr = self._sv  # satellite id -> signal strength (dB-Hz, 0 = not tracked)
        elif kind == "RMC" and len(f) > 9:
            tm, status, date = f[1], f[2], f[9]
            if len(tm) >= 6 and len(date) == 6:
                self.utc = (2000 + int(date[4:6]), int(date[2:4]), int(date[0:2]),
                            int(tm[0:2]), int(tm[2:4]), int(tm[4:6]))
            lat, lng = _deg(f[3], f[4]), _deg(f[5], f[6])
            if status != "A" or self.utc is None or lat is None or lng is None:
                self.fix = None  # 'V' = void: never report it
                return
            y, mo, d, h, mi, s = self.utc
            self.fix = {
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "speed_mps": round(float(f[7]) * 0.514444, 2) if f[7] else None,
                "heading_deg": round(float(f[8]), 1) if f[8] else None,
                "accuracy_m": None,
                "hdop": self.hdop,
                "satellites": self.sats,
                "recorded_at": "%04d-%02d-%02dT%02d:%02d:%02dZ" % (y, mo, d, h, mi, s),
            }
            self.fix_ms = time.ticks_ms()

    def fresh_fix(self, max_age_ms=3000):
        if self.fix and time.ticks_diff(time.ticks_ms(), self.fix_ms) < max_age_ms:
            return self.fix
        return None
