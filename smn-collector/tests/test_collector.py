import json, tempfile, unittest, urllib.error
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).parents[1]))
from collector import Store, acquire_ifrc, single_instance

FIXTURE=Path(__file__).parents[2]/"cloudflare"/"test"/"fixtures"/"smn-v3"/"ifrc-buenos-aires-active-2026-12-21.json"
class Response:
    def __init__(self,data): self.data=data
    def __enter__(self): return self
    def __exit__(self,*_): return False
    def read(self,n): return self.data[:n]
class CollectorTest(unittest.TestCase):
    def test_offline_dedup_restart_and_outbox(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder); raw=FIXTURE.read_bytes(); store=Store(path/"db.sqlite")
            opener=lambda *_a,**_k: Response(raw)
            self.assertEqual(acquire_ifrc(store,opener=opener)["new"],1)
            self.assertEqual(acquire_ifrc(store,opener=opener)["new"],0)
            self.assertEqual(store.db.execute("SELECT count(*) FROM outbox").fetchone()[0],1); store.close()
            reopened=Store(path/"db.sqlite")
            self.assertEqual(reopened.db.execute("SELECT count(*) FROM documents").fetchone()[0],1); reopened.close()
    def test_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            lock=Path(folder)/"x.lock"
            with single_instance(lock):
                with self.assertRaisesRegex(RuntimeError,"already_running"):
                    with single_instance(lock): pass
    def test_429_cooldown(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Store(Path(folder)/"db.sqlite")
            error=urllib.error.HTTPError("x",429,"rate",{"Retry-After":"1200"},None)
            self.assertEqual(acquire_ifrc(store,opener=lambda *_a,**_k: (_ for _ in ()).throw(error))["status"],"cooldown")
            self.assertGreater(store.get("cooldown_until"),0)
            store.close()
if __name__=="__main__": unittest.main()
