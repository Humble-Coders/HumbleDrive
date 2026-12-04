# HumbleDrive truck tracker - settings that are safe to keep in code.
#
# Secrets are NOT here. Each lives in its own file on the board so it can be
# replaced on its own:
#   wifi.json         saved Wi-Fi networks (managed by the setup portal)
#   ap_password.txt   password of the tracker's own setup hotspot
#   device_token.txt  this device's token from the HumbleDrive backend
#   ca.pem            pinned root CAs for *.supabase.co (GTS Root R1/R4, ISRG Root X1/X2)
#   dev_endpoint.txt  (optional, testing only) full URL of a local mock server

SUPABASE_URL = "https://ldjozlaguxpfucehqnwn.supabase.co"
TRACK_PATH = "/functions/v1/device-track"

SAMPLE_SECONDS = 5        # store one fix every 5 s
SEND_SECONDS = 5          # send every 5 s, so each new position goes out right away
MAX_BACKOFF_SECONDS = 120 # longest wait between retries after failures
CHECKIN_SECONDS = 30      # empty-batch check-in while there are no positions
SEGMENT_MAX_FIXES = 15    # fixes per stored batch / POST (small = fewer resets on mobile hotspots)
MIN_FREE_BYTES = 64 * 1024

GPS_UART = 2
GPS_RX_PIN = 16           # ESP32 RX2  <- GPS TX
GPS_TX_PIN = 17           # ESP32 TX2  -> GPS RX
GPS_BAUD = 9600

# Wi-Fi transmit power in dBm (ESP32 max ~20). Lower power = smaller current
# spikes on USB, so the 5 V line (and the GPS fed from it) dips less. 11 dBm
# is plenty when the router or hotspot is in the same room.
WIFI_TXPOWER_DBM = 11

LED_PIN = 2               # built-in LED
BUTTON_PIN = 0            # BOOT button: hold 2 s to open the setup portal
PORTAL_BUTTON_SECONDS = 300
