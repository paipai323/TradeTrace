import argparse,sys,threading
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from tests import monitor_browser_server as fixture
from tests.test_no_wick_alerts import Feed,Notifier
from no_wick_alerts import NoWickAlerts
import time
from credentials import KeyStore
from telegram_notifications import TelegramNotifications
from tests.test_telegram_notifications import Response

def phone_request(request,timeout):
 if request.full_url.endswith("getUpdates"):
  (Path(args.folder)/"find-started").write_text("ready");time.sleep(1)
 return Response(dict(ok=True,result=[dict(message=dict(chat=dict(id=12345678,type="private",first_name="Test phone")))] if request.full_url.endswith("getUpdates") else dict(message_id=1)))
parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,required=True);parser.add_argument('--folder',required=True);args=parser.parse_args()
notifier=Notifier();manager=NoWickAlerts(Feed(time.time),Path(args.folder)/'draft.json',fixture.server.api_lock,notifier=notifier)
manager.telegram=TelegramNotifications(KeyStore(Path(args.folder)/'phone.bin'),opener=phone_request)
fixture.server.no_wick_alerts=manager
app=fixture.server.AppServer(('127.0.0.1',args.port),fixture.Handler);manager.launch()
print(f'http://127.0.0.1:{args.port}',flush=True)
try:app.serve_forever()
finally:manager.close();app.server_close()
