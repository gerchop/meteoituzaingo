#!/usr/bin/env python3
"""MeteoItuzaingo SMN Collector: zero-dependency, SQLite-backed acquisition prototype."""
from __future__ import annotations
import argparse, hashlib, json, logging, logging.handlers, os, sqlite3, ssl, sys, time, urllib.error, urllib.request
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

IFRC_URL = "https://alerthub-api.ifrc.org/graphql/"
USER_AGENT = "MeteoItuzaingo-SMN-Collector/0.1 (+https://meteoituzaingo.com.ar)"
QUERY = """query Collector($country:ID!,$admin1:ID!,$limit:Int!){public{alerts(filters:{country:{pk:$country},admin1:$admin1,DISTINCT:true},order:{sent:DESC},pagination:{limit:$limit,offset:0}){count items{id identifier sender sent status statusDisplay msgType msgTypeDisplay scope references url infos{language event urgency urgencyDisplay severity severityDisplay certainty certaintyDisplay effective onset expires headline description instruction areas{areaDesc polygons{value} circles{value} geocodes{valueName value}}}}}}}"""

def utcnow(): return datetime.now(timezone.utc).isoformat()
def digest(data: bytes): return hashlib.sha256(data).hexdigest()

class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True); self.db = sqlite3.connect(path, timeout=5)
        self.db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS documents(sender TEXT NOT NULL,identifier TEXT NOT NULL,sent TEXT NOT NULL,sha256 TEXT NOT NULL,payload TEXT NOT NULL,seen_at TEXT NOT NULL,PRIMARY KEY(sender,identifier,sent));
        CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY,document_key TEXT NOT NULL UNIQUE,payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TEXT,confirmed_at TEXT);
        """); self.db.commit()
    def get(self, key, default=None):
        row=self.db.execute("SELECT value FROM state WHERE key=?",(key,)).fetchone(); return json.loads(row[0]) if row else default
    def set(self, key, value):
        self.db.execute("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(key,json.dumps(value,separators=(",",":")))); self.db.commit()
    def save(self, item):
        raw=json.dumps(item,ensure_ascii=False,separators=(",",":")); key=f"{item['sender']}|{item['identifier']}|{item['sent']}"
        cur=self.db.execute("INSERT OR IGNORE INTO documents VALUES(?,?,?,?,?,?)",(item["sender"],item["identifier"],item["sent"],digest(raw.encode()),raw,utcnow()))
        if cur.rowcount: self.db.execute("INSERT OR IGNORE INTO outbox(document_key,payload) VALUES(?,?)",(key,raw))
        self.db.commit(); return cur.rowcount == 1
    def close(self): self.db.close()

@contextmanager
def single_instance(lock_path: Path):
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    try: fd=os.open(lock_path, os.O_CREAT|os.O_EXCL|os.O_WRONLY); os.write(fd,str(os.getpid()).encode())
    except FileExistsError: raise RuntimeError("collector_already_running")
    try: yield
    finally: os.close(fd); lock_path.unlink(missing_ok=True)

def acquire_ifrc(store: Store, opener=urllib.request.urlopen, timeout=20, max_bytes=2_000_000):
    cooldown=store.get("cooldown_until",0)
    if cooldown and cooldown > time.time(): return {"status":"cooldown","until":cooldown}
    body=json.dumps({"query":QUERY,"variables":{"country":"8","admin1":"2567","limit":100}}).encode()
    request=urllib.request.Request(IFRC_URL,data=body,headers={"Content-Type":"application/json","User-Agent":USER_AGENT},method="POST")
    try:
        with opener(request,timeout=timeout,context=ssl.create_default_context()) as response:
            raw=response.read(max_bytes+1)
            if len(raw)>max_bytes: raise ValueError("response_too_large")
    except urllib.error.HTTPError as exc:
        if exc.code==429:
            delay=min(21600,max(900,int(exc.headers.get("Retry-After","900"))))
            store.set("cooldown_until",time.time()+delay); return {"status":"cooldown","retryAfterSeconds":delay}
        raise
    payload=json.loads(raw); alerts=payload.get("data",{}).get("public",{}).get("alerts")
    if not isinstance(alerts,dict) or not isinstance(alerts.get("items"),list): raise ValueError("invalid_ifrc_contract")
    discovered=len(alerts["items"]); added=sum(store.save(item) for item in alerts["items"] if all(item.get(k) for k in ("sender","identifier","sent")))
    result={"status":"ok","discovered":discovered,"new":added,"count":alerts.get("count"),"coverage":"complete" if alerts.get("count")==discovered else "partial","sha256":digest(raw),"at":utcnow()}
    store.set("heartbeat",result); store.set("cooldown_until",0); return result

def configure_logging(path: Path):
    path.parent.mkdir(parents=True,exist_ok=True); handler=logging.handlers.RotatingFileHandler(path,maxBytes=1_000_000,backupCount=3,encoding="utf-8")
    logging.basicConfig(level=logging.INFO,handlers=[handler,logging.StreamHandler()],format="%(asctime)s %(levelname)s %(message)s")

def main(argv=None):
    parser=argparse.ArgumentParser(); parser.add_argument("--config",default="config.json"); parser.add_argument("--offline",help="read a preserved IFRC JSON response")
    args=parser.parse_args(argv); cfg=json.loads(Path(args.config).read_text(encoding="utf-8")); root=Path(cfg.get("data_dir","data")); configure_logging(root/"collector.log")
    store=Store(root/"collector.sqlite3")
    try:
        with single_instance(root/"collector.lock"):
            if args.offline:
                raw=Path(args.offline).read_bytes()
                class Response:
                    def __enter__(self): return self
                    def __exit__(self,*_): return False
                    def read(self,n): return raw[:n]
                result=acquire_ifrc(store,opener=lambda *_args,**_kwargs: Response())
            elif cfg.get("ifrc_enabled") is True: result=acquire_ifrc(store,timeout=int(cfg.get("timeout_seconds",20)))
            else: result={"status":"disabled"}
            logging.info("cycle %s",json.dumps(result,separators=(",",":"))); return 0
    finally: store.close()
if __name__=="__main__": raise SystemExit(main())
