"""Private Telegram delivery. Secrets stay in Windows user-scoped encrypted storage."""
import json
import re
import threading
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError

class NoRedirect(HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):return None

class TelegramNotifications:
 def __init__(self,store,opener=None):
  self.store=store;self.opener=opener or build_opener(NoRedirect()).open;self.lock=threading.RLock();self.connection=None;self.warning='';self.revision=0
  try:self.connection=store.load()
  except ValueError:self.warning='Cannot unlock saved Telegram connection. Re-enter it or forget it.'
 def status(self):
  with self.lock:return dict(configured=bool(self.connection),chat_id=self.connection['url'] if self.connection else '',message=self.warning or ('Connection saved. Send a test to check your phone.' if self.connection else 'Add your bot token and private chat ID.'))
 def save(self,body):
  with self.lock:
   token=body.get('token','');chat=body.get('chat_id','')
   if not isinstance(token,str) or not isinstance(chat,str):raise ValueError('Enter a bot token and private chat ID.')
   token=token.strip() or (self.connection['key'] if self.connection else '');chat=chat.strip()
   if not re.fullmatch(r'[0-9]{5,16}:[A-Za-z0-9_-]{20,100}',token):raise ValueError('Enter the bot token supplied by BotFather.')
   if not re.fullmatch(r'[1-9][0-9]{0,19}',chat):raise ValueError('Enter your positive numeric private chat ID.')
   self.store.save(chat,token);self.connection=dict(url=chat,key=token);self.warning='';self.revision+=1;return self.status()
 def forget(self):
  with self.lock:self.store.forget();self.connection=None;self.warning='';self.revision+=1
 def send(self,message,revision=None):
  with self.lock:
   if revision is not None and revision!=self.revision:raise ValueError('Telegram connection changed; queued alert skipped.')
   if not self.connection:raise ValueError('Save your Telegram connection first.')
   connection=self.connection.copy()
  self._request(connection['key'],'sendMessage',dict(chat_id=connection['url'],text=message[:4000]))
 def find_chats(self,token=''):
  with self.lock:token=token.strip() if isinstance(token,str) else '';token=token or (self.connection['key'] if self.connection else '')
  if not re.fullmatch(r'[0-9]{5,16}:[A-Za-z0-9_-]{20,100}',token):raise ValueError('Enter the bot token supplied by BotFather first.')
  updates=self._request(token,'getUpdates',dict(limit=100,timeout=0))
  chats={}
  for update in updates if isinstance(updates,list) else []:
   chat=update.get('message',{}).get('chat',{})
   if chat.get('type')=='private' and isinstance(chat.get('id'),int) and chat['id']>0:chats[str(chat['id'])]=dict(id=str(chat['id']),name=str(chat.get('first_name') or 'Private chat')[:80])
  return list(chats.values())[-10:]
 def _request(self,token,method,payload):
  request=Request('https://api.telegram.org/bot'+token+'/'+method,data=json.dumps(payload).encode('utf-8'),headers={'Content-Type':'application/json'},method='POST')
  try:
   with self.opener(request,timeout=8) as response:value=json.loads(response.read(65536))
   if not isinstance(value,dict) or value.get('ok') is not True:self._reject(value.get('error_code') if isinstance(value,dict) else None)
   return value.get('result')
  except HTTPError as error:self._reject(error.code)
  except ValueError as error:
   if str(error).startswith('Telegram:'):raise
   raise ValueError('Telegram: invalid response. No automatic retry.') from None
  except Exception:raise ValueError('Telegram connection failed or timed out. No automatic retry; check your connection and send a test.') from None
 @staticmethod
 def _reject(code):
  messages={400:'check your private chat ID and press Start in your bot chat',401:'bot token rejected; replace it using BotFather',403:'bot blocked or chat unavailable; unblock it and press Start',429:'rate limit reached; wait before sending a test'}
  raise ValueError('Telegram: '+messages.get(code,'delivery rejected; check the connection and send a test')+'. No automatic retry.')
