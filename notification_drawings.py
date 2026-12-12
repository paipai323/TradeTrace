"""Local, bounded copy of browser drawings for server-generated notifications."""
import copy
import math
import json
import re
import threading
from ea_bridge import atomic,read_json

def symbol_key(symbol, *, standard_suffix=False):
 currencies=set('AUD CAD CHF EUR GBP JPY NZD USD XAU XAG SGD HKD NOK SEK DKK ZAR MXN TRY CNH CNY PLN CZK HUF THB'.split())
 suffix='c|cent|m' if standard_suffix else 'c|cent'
 match=re.fullmatch(r'([A-Z]{3})([A-Z]{3})(?:[._-]?(?:'+suffix+'))?',symbol,re.I)
 return (match[1]+match[2]).upper() if match and match[1].upper() in currencies and match[2].upper() in currencies else symbol

def clean_drawings(value):
 if not isinstance(value,dict) or len(value)>200:raise ValueError('Too many drawing symbols for notifications.')
 result={};total=0
 for symbol,items in value.items():
  if not isinstance(symbol,str) or not 1<=len(symbol)<=80 or not isinstance(items,list) or len(items)>500:raise ValueError('Invalid notification drawings.')
  total+=len(items)
  if total>5000:raise ValueError('Too many drawings for notifications.')
  clean=[]
  for item in items:
   if not isinstance(item,dict) or item.get('type') not in ('level','trend','rectangle','fib','long-position','short-position'):raise ValueError('Unsupported notification drawing.')
   row=dict(type=item['type'])
   for key in ('a',) if row['type']=='level' else ('a','b','c') if row['type'].endswith('-position') else ('a','b'):
    point=item.get(key)
    if not isinstance(point,dict) or any(type(point.get(field)) not in (int,float) or not math.isfinite(point[field]) or abs(point[field])>1e12 for field in ('time','price')):raise ValueError('Invalid drawing anchor.')
    row[key]={field:point[field] for field in ('time','price')}
   if isinstance(item.get('text'),str):row['text']=item['text'][:120]
   if isinstance(item.get('color'),str) and re.fullmatch(r'#[0-9a-fA-F]{6}',item['color']):row['color']=item['color']
   if item.get('style') in ('SOLID','DASHED','DOTTED'):row['style']=item['style']
   clean.append(row)
  target=result.setdefault(symbol_key(symbol),[])
  if len(target)+len(clean)>500:raise ValueError('Too many drawings for one symbol.')
  target.extend(clean)
 return result

class NotificationDrawings:
 def __init__(self,path):
  self.path=path;self.lock=threading.RLock();self.drawings={}
  if path.exists():
   try:self.drawings=clean_drawings(read_json(path,2*1024*1024)['drawings'])
   except Exception:pass
 def save(self,body):
  drawings=clean_drawings(body.get('drawings'))
  if len(json.dumps(dict(version=1,drawings=drawings)).encode('utf-8'))>=2*1024*1024:raise ValueError('Notification drawings exceed the local storage limit.')
  with self.lock:atomic(self.path,dict(version=1,drawings=drawings));self.drawings=drawings
  return dict(saved=True,count=sum(len(items) for items in drawings.values()))
 def snapshot(self,symbol):
  with self.lock:return copy.deepcopy(self.drawings.get(symbol_key(symbol),[]))
