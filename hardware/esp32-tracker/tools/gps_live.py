"""Live GPS signal page for the HumbleDrive ESP32 tracker.

Reads the board's USB serial (the tracker prints one "GPS {json}" line per
second when gps_debug.txt exists on the board) and serves a page at
http://localhost:8090 that refreshes twice a second.
"""
import json
import sys
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import serial

PORT_NAME = sys.argv[1] if len(sys.argv) > 1 else "COM13"
HTTP_PORT = 8090

state = {"gps": None, "gps_at": 0, "serial": "starting", "events": deque(maxlen=40),
         "history": deque(maxlen=300), "marks": []}
lock = threading.Lock()


def reader():
    while True:
        try:
            s = serial.Serial()
            s.port, s.baudrate, s.timeout = PORT_NAME, 115200, 0.5
            s.dtr = False
            s.rts = False
            s.open()
            with lock:
                state["serial"] = "connected to " + PORT_NAME
            buf = b""
            while True:
                buf += s.read(512)
                while b"\n" in buf:
                    raw, buf = buf.split(b"\n", 1)
                    line = raw.decode("utf-8", "replace").strip()
                    if not line:
                        continue
                    now = time.time()
                    if line.startswith("GPS {"):
                        try:
                            g = json.loads(line[4:])
                        except ValueError:
                            continue
                        snr = [v for v in (g.get("snr") or {}).values() if v]
                        top = sorted(snr, reverse=True)[:4]
                        with lock:
                            state["gps"], state["gps_at"] = g, now
                            state["history"].append({
                                "t": now, "tracked": len(snr),
                                "score": round(sum(top) / len(top), 1) if top else 0})
                    elif any(k in line for k in ("upload:", "wifi:", "portal:", "clock:", "button:",
                                                 "crashed", "Error", "tracker:")):
                        with lock:
                            state["events"].appendleft(time.strftime("%H:%M:%S") + "  " + line[:160])
        except Exception as e:
            with lock:
                state["serial"] = "waiting for board on %s (%s)" % (PORT_NAME, str(e)[:80])
            time.sleep(2)


PAGE = r"""<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GPS Signal Live</title>
<style>
:root{--bg:#0f1115;--card:#171a21;--line:#2a2f3a;--txt:#e6e8ee;--mut:#8a91a3;--good:#22c55e;--ok:#eab308;--bad:#ef4444;--acc:#60a5fa}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.45 system-ui,Segoe UI,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:16px}
h1{font-size:20px;margin:0 0 4px}.sub{color:var(--mut);font-size:13px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.k{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.04em}.v{font-size:26px;font-weight:600;margin-top:2px}
.big{display:flex;align-items:center;gap:12px;font-size:22px;font-weight:600}
.dot{width:14px;height:14px;border-radius:50%;background:var(--bad)}.dot.on{background:var(--good);box-shadow:0 0 0 6px rgba(34,197,94,.18)}
.row{display:grid;grid-template-columns:1.2fr 1fr;gap:10px;margin-top:10px}@media(max-width:800px){.row{grid-template-columns:1fr}}
#bars{display:flex;align-items:flex-end;gap:6px;height:180px;padding-top:8px;overflow-x:auto}
.bar{flex:0 0 34px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%}
.bar i{display:block;width:100%;border-radius:6px 6px 2px 2px;transition:height .3s}
.bar b{font-size:12px;margin-bottom:3px}.bar span{font-size:11px;color:var(--mut);margin-top:4px}
canvas{width:100%;height:180px;display:block}
button{background:#1f2937;color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:7px 12px;cursor:pointer;font:inherit}
button:hover{border-color:var(--acc)}
#log{font:12px/1.5 ui-monospace,Consolas,monospace;color:#c9cdd8;max-height:220px;overflow:auto;white-space:pre-wrap}
a{color:var(--acc)}.legend{font-size:12px;color:var(--mut)}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 4px 0 10px;vertical-align:-1px}
</style></head><body><div class="wrap">
<h1>GPS signal — live</h1>
<div class="sub" id="conn">connecting…</div>
<div class="card big"><div class="dot" id="dot"></div><div id="fixtxt">Waiting for data…</div></div>
<div class="grid" style="margin-top:10px">
 <div class="card"><div class="k">Satellites in view</div><div class="v" id="inview">–</div></div>
 <div class="card"><div class="k">Tracked (signal &gt; 0)</div><div class="v" id="tracked">–</div></div>
 <div class="card"><div class="k">Used in fix</div><div class="v" id="used">–</div></div>
 <div class="card"><div class="k">Signal score (avg top 4)</div><div class="v" id="score">–</div></div>
 <div class="card"><div class="k">HDOP (lower = better)</div><div class="v" id="hdop">–</div></div>
 <div class="card"><div class="k">GPS time (UTC)</div><div class="v" id="utc">–</div></div>
</div>
<div class="row">
 <div class="card"><div class="k">Signal strength per satellite (dB-Hz)</div>
  <div id="bars"></div>
  <div class="legend"><i style="background:var(--bad)"></i>&lt;20 weak<i style="background:var(--ok)"></i>20–30 usable<i style="background:var(--good)"></i>&gt;30 strong</div></div>
 <div class="card"><div class="k" style="display:flex;justify-content:space-between;align-items:center">
  <span>Last 5 minutes — signal score &amp; tracked satellites</span>
  <button onclick="mark()">Mark: antenna changed</button></div><canvas id="chart" width="600" height="180"></canvas>
  <div class="legend"><i style="background:var(--acc)"></i>signal score<i style="background:#a78bfa"></i>tracked satellites<i style="background:#f97316"></i>your marks</div></div>
</div>
<div class="row">
 <div class="card"><div class="k">Position</div><div id="pos" style="margin-top:6px">No fix yet</div></div>
 <div class="card"><div class="k">Tracker</div><div id="trk" style="margin-top:6px">–</div></div>
</div>
<div class="card" style="margin-top:10px"><div class="k">Tracker events</div><div id="log"></div></div>
</div>
<script>
const $=id=>document.getElementById(id);
function col(v){return v>=30?'var(--good)':v>=20?'var(--ok)':'var(--bad)'}
async function mark(){await fetch('/mark',{method:'POST'})}
function draw(h,marks){const c=$('chart'),x=c.getContext('2d'),W=c.width=c.clientWidth*devicePixelRatio,H=c.height=180*devicePixelRatio;
 x.clearRect(0,0,W,H);const now=Date.now()/1000,span=300,px=t=>W-(now-t)/span*W,py=(v,m)=>H-6-(v/m)*(H-16);
 x.strokeStyle='#2a2f3a';x.lineWidth=1;for(let i=1;i<4;i++){x.beginPath();x.moveTo(0,H*i/4);x.lineTo(W,H*i/4);x.stroke()}
 marks.forEach(t=>{if(now-t<span){x.strokeStyle='#f97316';x.lineWidth=2*devicePixelRatio;x.beginPath();x.moveTo(px(t),0);x.lineTo(px(t),H);x.stroke()}});
 const line=(key,m,color)=>{x.strokeStyle=color;x.lineWidth=2*devicePixelRatio;x.beginPath();let s=false;
  h.forEach(p=>{if(now-p.t<=span){const X=px(p.t),Y=py(p[key],m);s?x.lineTo(X,Y):x.moveTo(X,Y);s=true}});x.stroke()};
 line('score',50,'#60a5fa');line('tracked',12,'#a78bfa');}
async function tick(){try{const r=await fetch('/state');const s=await r.json();$('conn').textContent='Board: '+s.serial+(s.age!=null?' · last GPS update '+s.age.toFixed(1)+' s ago':'');
 const g=s.gps;if(g){const snr=g.snr||{},ids=Object.keys(snr).sort((a,b)=>snr[b]-snr[a]),tracked=ids.filter(i=>snr[i]>0);
  const dead=g.rx_age==null||g.rx_age>3;
  $('dot').className='dot'+(g.fix&&!dead?' on':'');
  $('fixtxt').innerHTML=dead?'<span style="color:var(--bad)">No data from GPS module</span> <span class="legend">— '+(g.rx_age==null?'nothing received since the tracker started':'silent for '+Math.round(g.rx_age)+' s')+'. Check GPS power (VCC/GND) and the GPS TX → ESP32 RX2 (GPIO16) wire.</span>':g.fix?'GPS FIX — live location available':'GPS module OK — searching for satellites';
  $('inview').textContent=g.in_view;$('tracked').textContent=tracked.length;$('used').textContent=g.used??'–';$('hdop').textContent=g.hdop??'–';$('utc').textContent=g.utc??'–';
  const top=tracked.map(i=>snr[i]).slice(0,4);$('score').textContent=top.length?(top.reduce((a,b)=>a+b,0)/top.length).toFixed(1):'0';
  $('bars').innerHTML=ids.length?ids.map(i=>`<div class="bar"><b>${snr[i]||'·'}</b><i style="height:${Math.max(2,(snr[i]||0)/50*150)}px;background:${snr[i]?col(snr[i]):'#333'}"></i><span>${i}</span></div>`).join(''):'<div class="legend">No satellites reported.</div>';
  $('pos').innerHTML=g.fix?`<div style="font-size:20px;font-weight:600">${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}</div><div class="legend" style="margin:4px 0">speed ${g.speed!=null?(g.speed*3.6).toFixed(1)+' km/h':'–'}</div><a target="_blank" href="https://maps.google.com/?q=${g.lat},${g.lng}">Open in Google Maps</a>`:'No fix yet';
  $('trk').innerHTML=`Wi-Fi: ${g.wifi}<br>Upload: ${g.upload}<br>Positions waiting to send: ~${g.queued}`;}
 $('log').textContent=s.events.join('\n');draw(s.history,s.marks);}catch(e){$('conn').textContent='Page server not reachable'}}
setInterval(tick,500);tick();window.addEventListener('resize',tick);
</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype):
        b = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path == "/state":
            with lock:
                age = time.time() - state["gps_at"] if state["gps_at"] else None
                body = json.dumps({"gps": state["gps"], "age": age, "serial": state["serial"],
                                   "events": list(state["events"]), "history": list(state["history"]),
                                   "marks": state["marks"]})
            self._send(200, body, "application/json")
        else:
            self._send(200, PAGE, "text/html; charset=utf-8")

    def do_POST(self):
        if self.path == "/mark":
            with lock:
                state["marks"].append(time.time())
            self._send(200, "{}", "application/json")

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    threading.Thread(target=reader, daemon=True).start()
    print("GPS live page on http://localhost:%d (reading %s)" % (HTTP_PORT, PORT_NAME), flush=True)
    ThreadingHTTPServer(("127.0.0.1", HTTP_PORT), Handler).serve_forever()
