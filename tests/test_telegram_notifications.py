import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from credentials import KeyStore
from telegram_notifications import TelegramNotifications

TOKEN='123456:'+('a'*35)
class Response:
 def __init__(self,value):self.value=value
 def __enter__(self):return self
 def __exit__(self,*args):pass
 def read(self,size):return json.dumps(self.value).encode()
class TelegramTests(unittest.TestCase):
 def setUp(self):
  self.folder=tempfile.TemporaryDirectory();self.addCleanup(self.folder.cleanup)
  self.path=Path(self.folder.name)/'telegram.bin';self.calls=[]
  def opener(request,timeout):
   self.calls.append((request,timeout));return Response(dict(ok=True,result=dict(message_id=1)))
  self.client=TelegramNotifications(KeyStore(self.path),opener=opener)
 def test_encrypted_roundtrip_never_returns_token_and_blank_retains_it(self):
  state=self.client.save(dict(token=TOKEN,chat_id='12345678'))
  self.assertTrue(state['configured']);self.assertNotIn(TOKEN,json.dumps(state));self.assertNotIn(TOKEN.encode(),self.path.read_bytes())
  self.client.save(dict(token='',chat_id='87654321'))
  other=TelegramNotifications(KeyStore(self.path));self.assertTrue(other.status()['configured']);self.assertEqual(other.status()['chat_id'],'87654321')
 def test_send_plain_text_over_fixed_https_without_retries(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'));self.client.send('EURUSD · M5 · Bullish No Wick · closed 2026-11-21 00:00 UTC')
  request,timeout=self.calls[0];self.assertEqual(request.full_url,'https://api.telegram.org/bot'+TOKEN+'/sendMessage');self.assertLessEqual(timeout,10)
  value=json.loads(request.data);self.assertEqual(value['chat_id'],'12345678');self.assertIn('Bullish',value['text']);self.assertNotIn('parse_mode',value)
 def test_failure_is_sanitized_and_not_retried(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  with patch.object(self.client,'opener',side_effect=OSError('secret '+TOKEN)) as opener:
   with self.assertRaisesRegex(ValueError,'connection') as error:self.client.send('test')
   self.assertNotIn(TOKEN,str(error.exception));self.assertEqual(opener.call_count,1)
 def test_api_rejection_is_visible_without_echoing_remote_description(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'));self.client.opener=lambda *a,**k:Response(dict(ok=False,error_code=403,description=TOKEN))
  with self.assertRaisesRegex(ValueError,'blocked') as error:self.client.send('test')
  self.assertNotIn(TOKEN,str(error.exception))
 def test_invalid_credentials_do_not_replace_existing_connection(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  for value in (dict(token='bad',chat_id='123'),dict(token=TOKEN,chat_id='https://example.com'),dict(token=TOKEN,chat_id='-1001234')):
   with self.assertRaises(ValueError):self.client.save(value)
  self.assertEqual(self.client.status()['chat_id'],'12345678')
 def test_forget_removes_encrypted_credentials(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'));self.client.forget();self.assertFalse(self.path.exists());self.assertFalse(self.client.status()['configured'])
 def test_find_chat_only_returns_private_chats_and_does_not_save_token(self):
  self.client.opener=lambda *a,**k:Response(dict(ok=True,result=[dict(message=dict(chat=dict(id=123,type='private',first_name='Me'))),dict(message=dict(chat=dict(id=-456,type='group',title='Group'))),dict(message=dict(chat=dict(id=123,type='private',first_name='Me')))]))
  self.assertEqual(self.client.find_chats(TOKEN),[dict(id='123',name='Me')]);self.assertFalse(self.path.exists())

if __name__=='__main__':unittest.main()
