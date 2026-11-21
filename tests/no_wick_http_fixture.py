import argparse,sys,threading
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from tests import monitor_browser_server as fixture
from tests.test_no_wick_alerts import Feed,Notifier
from no_wick_alerts import NoWickAlerts
import time
parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,required=True);parser.add_argument('--folder',required=True);args=parser.parse_args()
notifier=Notifier();manager=NoWickAlerts(Feed(time.time),Path(args.folder)/'draft.json',fixture.server.api_lock,notifier=notifier)
fixture.server.no_wick_alerts=manager
app=fixture.server.AppServer(('127.0.0.1',args.port),fixture.Handler);manager.launch()
print(f'http://127.0.0.1:{args.port}',flush=True)
try:app.serve_forever()
finally:manager.close();app.server_close()
