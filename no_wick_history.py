"""Bounded local No Wick detections, independent of notification delivery queues."""
import copy
import math
import json
from collections import deque
from ea_bridge import atomic,read_json

class NoWickHistory:
 def __init__(self,path):
  self.path=path;self.rows=deque(maxlen=500);self.warning=''
  if path.exists():
   try:
    values=read_json(path,1048576)['detections']
    if not isinstance(values,list):raise ValueError('Invalid history.')
    for value in values[-500:]:
     clean=self.clean(value)
     if clean:self.rows.append(clean)
   except Exception:self.warning='Saved No Wick history could not be read. New detections will still be recorded.'
 @staticmethod
 def clean(value):
  if not isinstance(value,dict) or value.get('type')!='detected' or value.get('direction') not in ('BULL','BEAR'):return None
  row=dict(type='detected',direction=value['direction'])
  for key,limit in (('symbol',80),('timeframe',10),('account',80),('server',200),('terminal_data_path',1000),('message',2000)):
   field=value.get(key)
   if not isinstance(field,str) or not 0<len(field)<=limit:return None
   row[key]=field
  for key in ('at','candle'):
   field=value.get(key)
   if type(field) not in (int,float) or not math.isfinite(field) or field<=0:return None
   row[key]=field
  return row
 def record(self,value):
  row=self.clean(value)
  if row is None:return
  identity=lambda e:tuple(e[key] for key in ('account','server','terminal_data_path','symbol','timeframe','candle','direction'))
  if any(identity(old)==identity(row) for old in self.rows):return
  self.rows.append(row)
  while len(json.dumps(dict(version=1,detections=list(self.rows)),separators=(',',':')).encode('utf-8'))>1000000:self.rows.popleft()
  try:atomic(self.path,dict(version=1,detections=list(self.rows)));self.warning=''
  except Exception:self.warning='Recent No Wick detections could not be saved. They may be lost on restart.'
 def recent(self,now):return copy.deepcopy([row for row in self.rows if -5000<=now*1000-row['at']<=86400000])
