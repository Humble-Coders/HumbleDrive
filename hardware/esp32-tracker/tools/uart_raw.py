# Is anything at all arriving from the GPS on RX2 (GPIO16)? Try common baud rates.
import time
from machine import UART, Pin

print("GPIO16 (RX2) idle level:", Pin(16, Pin.IN).value(), "(1 = line held high, normal when the GPS is powered)")
for baud in (9600, 4800, 38400, 115200):
    u = UART(2, baudrate=baud, rx=16, tx=17, rxbuf=2048, timeout=0)
    u.read()
    time.sleep(2.5)
    d = u.read() or b""
    print("baud %6d: %4d bytes  sample=%r" % (baud, len(d), d[:60]))
    u.deinit()
