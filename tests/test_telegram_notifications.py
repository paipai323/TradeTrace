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
 def test_edit_prompt_requests_a_direct_reply(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  self.client.trade_message('Reply with the new SL.',[],self.client.revision,force_reply=True)
  self.assertEqual(json.loads(self.calls[-1][0].data)['reply_markup'],dict(force_reply=True))
 def test_confirm_button_can_be_red_without_changing_callback(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  self.client.trade_message('Review before confirming',[[('Confirm close','pt:confirm:test','danger')]],self.client.revision)
  payload=json.loads(self.calls[-1][0].data)
  self.assertEqual(payload['reply_markup']['inline_keyboard'][0][0],
                   dict(text='Confirm close',callback_data='pt:confirm:test',style='danger'))
 def test_trade_review_photo_keeps_the_approval_keyboard(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  self.client.trade_message('Fixed entry 1.1',[[('Approve & send','nw:a:code:approval')]],self.client.revision,photo=b'fixture-png')
  request,_=self.calls[-1]
  self.assertTrue(request.full_url.endswith('/sendPhoto'))
  self.assertIn(b'name="caption"',request.data)
  self.assertIn(b'name="reply_markup"',request.data)
  self.assertIn(b'nw:a:code:approval',request.data)
  self.assertIn(b'fixture-png',request.data)
 def test_trade_approval_uses_private_chat_keyboard_and_updates(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  revision=self.client.revision
  self.client.trade_message('Review EURUSD',[ [('Approve & send','nw:a:draft:approval')] ],revision)
  request,_=self.calls[-1];body=json.loads(request.data)
  self.assertEqual(body['chat_id'],'12345678')
  self.assertEqual(body['reply_markup']['inline_keyboard'][0][0]['callback_data'],'nw:a:draft:approval')
  self.client.trade_updates(10,revision)
  self.assertEqual(json.loads(self.calls[-1][0].data)['offset'],10)
  self.client.trade_answer('callback',revision)
  self.assertTrue(self.calls[-1][0].full_url.endswith('/answerCallbackQuery'))
  with self.assertRaisesRegex(ValueError,'changed'):self.client.trade_message('stale',[],revision-1)
 def test_album_upload_keeps_captions_with_each_photo_in_one_request(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  self.client.send_batch([('EURUSD M5',b'firstpng'),('USDJPY M15',b'secondpng')],revision=self.client.revision)
  self.assertEqual(len(self.calls),1);request,_=self.calls[0];self.assertTrue(request.full_url.endswith('/sendMediaGroup'));self.assertIn(b'attach://chart0',request.data);self.assertIn(b'attach://chart1',request.data);self.assertIn(b'EURUSD M5',request.data);self.assertIn(b'USDJPY M15',request.data);self.assertIn(b'firstpng',request.data);self.assertIn(b'secondpng',request.data)
 def test_partial_image_failure_keeps_remaining_photos_and_text(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'));self.client.send_batch([('has chart',b'png'),('text fallback',None)],revision=self.client.revision)
  self.assertEqual(len(self.calls),2);self.assertTrue(self.calls[0][0].full_url.endswith('/sendPhoto'));self.assertEqual(json.loads(self.calls[1][0].data)['text'],'text fallback')
 def test_photo_timeout_is_sanitized_and_does_not_retry_or_duplicate_text(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  with patch.object(self.client,'opener',side_effect=OSError('secret '+TOKEN)) as opener:
   with self.assertRaises(ValueError) as error:self.client.send('signal',photo=b'png')
   self.assertNotIn(TOKEN,str(error.exception));self.assertEqual(opener.call_count,1)
 def test_send_chart_uses_photo_upload_with_caption_and_revision_check(self):
  self.client.save(dict(token=TOKEN,chat_id='12345678'))
  self.client.send('USDJPY M15 Bearish No Wick',revision=self.client.revision,photo=b'\x89PNG\r\n\x1a\nchart')
  request,timeout=self.calls[0];self.assertTrue(request.full_url.endswith('/sendPhoto'));self.assertIn('multipart/form-data',request.get_header('Content-type'));self.assertIn(b'name="photo"; filename="no-wick.png"',request.data);self.assertIn(b'USDJPY M15 Bearish No Wick',request.data);self.assertIn(b'12345678',request.data)
  with self.assertRaisesRegex(ValueError,'changed'):self.client.send('stale',revision=-1,photo=b'png')
  self.assertEqual(len(self.calls),1)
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
