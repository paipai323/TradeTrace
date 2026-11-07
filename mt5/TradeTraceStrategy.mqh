#ifndef TT_STRATEGY_MQH
#define TT_STRATEGY_MQH
// Native repeated strategy. It does not read TradeTrace condition drafts.
class TStrategy {
public:
 CJSON json;int body,config,attempts;string id,symbol,phase,message,frame,direction,kind,action,entry,last_child,last_result,log[];int strength,cooldown,limit;long started,last_poll,pause_start,last_attempt_bar;bool uncertain;TStructure model;TBar last_bar;
 bool Active(){return phase=="running"||phase=="paused";}
 void Note(string value){message=value;AppendJSON(log,"{\"at\":"+(string)((long)TimeGMT()*1000)+",\"message\":"+JQ(value)+"}",50);}
 string State(){return "{\"id\":"+JQ(id)+",\"instance\":"+JQ(g_instance)+",\"phase\":"+JQ(phase)+",\"message\":"+JQ(message)+",\"started\":"+(string)started+",\"updated\":"+(string)(long)TimeGMT()+",\"index\":0,\"attempts\":"+(string)attempts+",\"uncertain\":"+JB(uncertain)+",\"last_child\":"+JQ(last_child)+",\"last_result\":"+last_result+",\"bias\":"+(string)model.bias+",\"last_candle\":"+(string)model.last_time+",\"events\":"+JSONArray(log)+"}";}
 bool Save(){return CommonWrite(g_root+"\\"+id+".state.json",State());}
 void Finish(string reason,string state="stopped"){phase=state;Note(reason);Save();}
 bool StopRequested(){return FileIsExist(g_root+"\\"+id+".stop.json",FILE_COMMON);}
 bool Bars(string tf,TBar &bars[]){MqlRates rates[];ArraySetAsSeries(rates,false);int n=CopyRates(symbol,TTFrame(tf),0,1001,rates);if(n<3)return false;ArrayResize(bars,n-1);for(int i=0;i<n-1;i++)bars[i]=FromRate(rates[i]);return true;}
 bool Number(string key,double lo,double hi,bool integer=false){double n=json.Num(config,key,-1);return MathIsValidNumber(n)&&n>=lo&&n<=hi&&(!integer||n==MathFloor(n));}
 bool Load(string raw,string &error){
  attempts=0;last_poll=0;pause_start=0;last_attempt_bar=0;last_child="";last_result="null";uncertain=false;ArrayResize(log,0);
  if(!json.Parse(raw)||json.Num(0,"version")!=1){error="Invalid strategy protocol.";return false;}id=json.Str(0,"id");body=json.Get(0,"body");config=json.Get(body,"config");
  if(!Identity()||json.Str(body,"expected_account")!=g_account||json.Str(body,"expected_server")!=g_server||json.Str(0,"instance")!=g_instance||json.Num(0,"expires")<=(double)TimeGMT()){error="Strategy expired or account/EA changed; no delayed Start.";return false;}
  symbol=json.Str(body,"symbol");frame=json.Str(config,"timeframe");direction=json.Str(config,"direction");kind=json.Str(config,"signal");action=json.Str(config,"action");entry=json.Str(config,"entry");strength=(int)json.Num(config,"sensitivity");cooldown=(int)json.Num(config,"cooldown");limit=(int)json.Num(config,"max_trades");
  string trend=json.Str(config,"trend_timeframe");
  if(StringLen(symbol)<1||StringLen(symbol)>128||TTFrame(frame)==PERIOD_CURRENT||TTFrame(trend)==PERIOD_CURRENT||(direction!="BOTH"&&direction!="BUY"&&direction!="SELL"&&direction!="TREND")||(kind!="BOS"&&kind!="MS"&&kind!="BOTH")||(action!="ALERT"&&action!="AUTO")||(entry!="MARKET"&&entry!="RETEST")){error="Invalid strategy inputs.";return false;}
  if(direction=="TREND"&&PeriodSeconds(TTFrame(trend))<=PeriodSeconds(TTFrame(frame))){error="Trend frame must be higher than signal frame.";return false;}
  if(!Number("risk",.01,2)||!Number("rr",.1,100)||!Number("sensitivity",1,10,true)||!Number("buffer",0,1000000,true)||!Number("expiry",1,1440,true)||!Number("cooldown",1,100,true)||!Number("max_trades",1,20,true)){error="Invalid strategy numeric inputs.";return false;}
  if(!SymbolSelect(symbol,true)){error="Cannot select strategy symbol.";return false;}
  MqlTick q;if(!SymbolInfoTick(symbol,q)||q.bid<=0||q.ask<q.bid||TimeTradeServer()-q.time>30||q.time>TimeTradeServer()+5){error="Fresh quote required to Start strategy.";return false;}
  if(action=="AUTO"&&(!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders))){error="Native order permissions disabled.";return false;}
  TBar bars[];if(!Bars(frame,bars)||ArraySize(bars)<2*strength+1){error="Strategy warm-up history unavailable.";return false;}
  model.Reset(strength);for(int i=0;i<ArraySize(bars);i++)model.Push(bars[i]);last_bar=bars[ArraySize(bars)-1];
  if(direction=="TREND"){TBar higher[];if(!Bars(trend,higher)||ArraySize(higher)<2*strength+1){error="Trend history unavailable.";return false;}}
  started=(long)TimeGMT()*1000;last_poll=(long)TimeGMT();phase="running";Note("Native BOS/MS strategy started. Only new completed candles qualify; historical signals are not entered.");return true;
 }
 bool Exposure(){for(int i=0;i<PositionsTotal();i++)if(PositionGetSymbol(i)==symbol)return true;for(int i=0;i<OrdersTotal();i++)if(OrderGetTicket(i)>0&&OrderGetString(ORDER_SYMBOL)==symbol)return true;return false;}
 bool OtherStrategy(){string name;long find=FileFindFirst(g_root+"\\str-*.state.json",name,FILE_COMMON);if(find==INVALID_HANDLE)return false;bool found=false;
  do {string other=StringSubstr(name,0,StringLen(name)-11);if(other==id)continue;string raw,cmd;CJSON state,command;if(!CommonRead(g_root+"\\"+name,raw)||!state.Parse(raw)||state.Str(0,"instance")!=g_instance)continue;string p=state.Str(0,"phase");if(p!="running"&&p!="paused"&&!state.Bool(0,"uncertain"))continue;if(CommonRead(g_root+"\\"+other+".cmd.json",cmd)&&command.Parse(cmd)&&command.Str(command.Get(0,"body"),"symbol")==symbol){found=true;break;}
  }while(FileFindNext(find,name));FileFindClose(find);return found;
 }
 void Signal(MqlTick &q,TSignal &signal){
  if(kind!="BOTH"&&kind!=signal.type)return;
  if((direction=="BUY"&&signal.direction<0)||(direction=="SELL"&&signal.direction>0))return;
  if(direction=="TREND"){TBar bars[];if(!Bars(json.Str(config,"trend_timeframe"),bars)){Finish("Trend history unavailable; strategy stopped.");return;}TStructure trend;trend.Reset(strength);for(int i=0;i<ArraySize(bars);i++)trend.Push(bars[i]);if(trend.bias!=signal.direction){Note("Signal skipped: higher-timeframe structure does not match, or is unclear.");Save();return;}}
  if(last_attempt_bar>0&&signal.candle.time-last_attempt_bar<(long)cooldown*PeriodSeconds(TTFrame(frame))){Note("Signal skipped: candle cooldown.");Save();return;}
  if(Exposure()){Note("Signal skipped: this symbol already has a position or pending order (including manual orders).");Save();return;}
  if(StopRequested()){Finish("Stopped by user. Existing broker orders remain in MT5.");return;}
  if(attempts>=limit){Finish("Configured signal-attempt limit reached.","finished");return;}
  string receipt_name;int receipts=0;long receipt_find=FileFindFirst(g_root+"\\ea-*.cmd.json",receipt_name,FILE_COMMON);if(receipt_find!=INVALID_HANDLE){do{receipts++;}while(FileFindNext(receipt_find,receipt_name));FileFindClose(receipt_find);}if(receipts>=100){Finish("Native execution receipt capacity reached (100). No new order attempted.");return;}
  // Unique child receipt per signal attempt, persisted before execution. Never retried.
  attempts++;last_attempt_bar=signal.candle.time;last_child="ea-"+StringSubstr(id,4,24)+StringFormat("%08X",attempts);last_result="null";Note("New "+signal.type+" signal; preparing attempt "+(string)attempts+"/"+(string)limit+".");
  if(!Save()){phase="stopped";message="Cannot save strategy signal claim; no order sent.";return;}
  if(FileIsExist(g_root+"\\"+last_child+".state.json",FILE_COMMON)||FileIsExist(g_root+"\\"+last_child+".cmd.json",FILE_COMMON)){uncertain=true;Finish("Child receipt already exists. Check MT5; no retry.");return;}
  string rule=signal.type+(signal.direction>0?"_UP":"_DOWN"),side=signal.direction>0?"BUY":"SELL";
  string row="{\"rule\":"+JQ(rule)+",\"mode\":\"CANDLE\",\"timeframe\":"+JQ(frame)+",\"sensitivity\":"+(string)strength+"}";
  string settings="{\"executor\":\"EA\",\"strategy\":{\"id\":"+JQ(id)+",\"name\":\"BOS/MS strategy\",\"config\":"+json.Raw(config)+"},\"action\":"+JQ(action)+",\"sizing\":\"AUTO\",\"timeout\":\"0\",\"gap\":\"0\",\"autoPlan\":{\"enabled\":true,\"entry\":"+JQ(entry)+",\"timeframe\":"+JQ(frame)+",\"sensitivity\":"+(string)strength+",\"stop_basis\":\"SWING\",\"hold_breakout\":true,\"risk\":"+JN(json.Num(config,"risk"))+",\"rr\":"+JN(json.Num(config,"rr"))+",\"buffer\":"+JN(json.Num(config,"buffer"))+",\"expiry\":"+JN(json.Num(config,"expiry"))+"},\"ticket\":{\"side\":"+JQ(side)+",\"order-kind\":\"MARKET\",\"volume\":0.01,\"sl\":0,\"tp\":0}}";
  string body_json="{\"strategy_id\":"+JQ(id)+",\"request_id\":"+JQ(last_child)+",\"name\":"+JQ(symbol+" "+side+" · strategy "+signal.type)+",\"symbol\":"+JQ(symbol)+",\"expected_account\":"+JQ(g_account)+",\"expected_server\":"+JQ(g_server)+",\"rows\":["+row+"],\"settings\":"+settings+"}";
  string command="{\"version\":1,\"id\":"+JQ(last_child)+",\"instance\":"+JQ(g_instance)+",\"expires\":"+(string)((long)TimeGMT()+20)+",\"body\":"+body_json+"}";
  TJob child;string error;if(!child.Load(command,error)||!child.Ready(error)){Note("Signal attempt skipped: "+error);Save();return;}
  child.index=1;child.signal_levels[0]=signal.level;child.signal_candles[0]=signal.candle;child.signal_directions[0]=signal.direction;
  string structure="{\"type\":"+JQ(signal.type)+",\"direction\":"+(string)signal.direction+",\"level\":"+JN(signal.level)+",\"swing_time\":"+(string)signal.swing+",\"confirmed_time\":"+(string)signal.confirmed+",\"bias_before\":"+(string)signal.bias_before+",\"candle\":"+BarJSON(signal.candle)+"}";
  AppendJSON(child.observations,"{\"type\":\"passed\",\"index\":0,\"observed_at\":"+(string)((long)TimeGMT()*1000)+",\"bid\":"+JN(q.bid)+",\"candle\":"+BarJSON(signal.candle)+",\"structure\":"+structure+"}");
  child.Event("Strategy signal",signal.type+" passed; native strategy "+id+".");
  if(!child.Save()||!CommonWrite(g_root+"\\"+last_child+".cmd.json",command)){child.Finish("Cannot persist child execution snapshot. No order sent.");Finish("Cannot persist child execution snapshot. Strategy stopped.");return;}
  if(StopRequested()){child.Finish("Strategy Stop processed before execution. No order sent.");Finish("Stopped by user. Existing orders remain in MT5.");return;}
  child.Execute(q);last_result=child.result;Note(child.message);
  CJSON execution;bool unlinked=child.result!="null"&&execution.Parse(child.result)&&(execution.Num(0,"retcode")==10008||execution.Num(0,"retcode")==10009||execution.Num(0,"retcode")==10010)&&execution.Str(0,"order")=="0";
  if(child.sent&&(child.result=="null"||unlinked)){uncertain=true;Finish("Order outcome unconfirmed. Strategy disarmed; check MT5. No automatic retry.");return;}
  if(attempts>=limit){Finish("Configured signal-attempt limit reached. Existing broker orders remain in MT5.","finished");return;}Save();
 }
 void Tick(){
  if(!Active())return;if(StopRequested()){Finish("Stopped by user. Existing positions and pending orders remain in MT5.");return;}
  long now=(long)TimeGMT();if(!Identity()||!TerminalInfoInteger(TERMINAL_CONNECTED)){Finish("Account changed or MT5 disconnected. Explicit restart required.");return;}
  if(last_poll>0&&now-last_poll>30){Finish("Native strategy timer interrupted over 30 seconds. Missed signals are not replayed.");return;}last_poll=now;
  if(action=="AUTO"&&(!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders))){Finish("Native order permissions disabled. Strategy stopped.");return;}
  MqlTick q;if(!SymbolInfoTick(symbol,q)||q.bid<=0||q.ask<q.bid||q.time>TimeTradeServer()+5){Finish("Invalid strategy quote.");return;}
  if(TimeTradeServer()-q.time>30){if(phase!="paused"){phase="paused";pause_start=now;Note("Stale quotes: signals and orders paused for up to 120 seconds.");}else if(now-pause_start>=120){Finish("Quote recovery window expired.");return;}Save();return;}
  TBar bars[];if(!Bars(frame,bars)){Finish("Strategy candle history unavailable.");return;}int n=ArraySize(bars),newer=0,code=0;
  bool verified=false;for(int i=0;i<n;i++)if(bars[i].time==last_bar.time){verified=true;if(bars[i].open!=last_bar.open||bars[i].high!=last_bar.high||bars[i].low!=last_bar.low||bars[i].close!=last_bar.close){Finish("Observed candle revised; strategy stopped.");return;}}
  if(!verified){Finish("Strategy candle continuity unavailable.");return;}
  if(phase=="paused"){if(bars[n-1].time!=model.last_time){Finish("Required candle closed during quote pause. No missed signal replay.");return;}phase="running";Note("Fresh quotes restored; signals resume next timer.");Save();return;}
  for(int i=0;i<n;i++)if(bars[i].time>model.last_time){code=model.Push(bars[i]);newer++;}
  if(newer>1){Finish("Missed strategy candles. No historical entry replay.");return;}
  last_bar=bars[n-1];if(newer==1&&code!=0){TSignal signal=model.signal;Signal(q,signal);}else if(newer==1){Note(Exposure()?"Waiting: symbol has a position or pending order. Fresh signals are still tracked.":"Waiting for a fresh BOS/MS signal candle close.");Save();}
 }
};
TStrategy *strategies[20];int strategy_used=0;
bool StrategyID(string id){if(StringLen(id)!=36||StringSubstr(id,0,4)!="str-")return false;for(int i=4;i<36;i++)if(StringFind("0123456789abcdef",StringSubstr(id,i,1))<0)return false;return true;}
void StrategyReject(string id,string error){CommonWrite(g_root+"\\"+id+".state.json","{\"id\":"+JQ(id)+",\"instance\":"+JQ(g_instance)+",\"phase\":\"stopped\",\"message\":"+JQ(error)+"}");}
void StrategyCommands(){
 string name;long find=FileFindFirst(g_root+"\\str-*.cmd.json",name,FILE_COMMON);if(find==INVALID_HANDLE)return;
 do {string id=StringSubstr(name,0,StringLen(name)-9);if(!StrategyID(id)||FileIsExist(g_root+"\\"+id+".state.json",FILE_COMMON))continue;
  if(FileIsExist(g_root+"\\"+id+".stop.json",FILE_COMMON)){StrategyReject(id,"Start cancelled before acceptance.");continue;}
  int free_slot=-1;for(int i=0;i<strategy_used;i++)if(!strategies[i].Active()){free_slot=i;break;}
  if(strategy_used>=20&&free_slot<0){StrategyReject(id,"Active strategy capacity reached. No strategy started.");continue;}
  string raw,error;if(!CommonRead(g_root+"\\"+name,raw))continue;TStrategy *strategy=new TStrategy;
  if(!strategy.Load(raw,error)||strategy.id!=id||strategy.OtherStrategy()){StrategyReject(id,error==""?"A strategy already owns this symbol.":error);delete strategy;continue;}
  if(!strategy.Save()){delete strategy;continue;}if(free_slot>=0){delete strategies[free_slot];strategies[free_slot]=strategy;}else strategies[strategy_used++]=strategy;
 }while(FileFindNext(find,name));FileFindClose(find);
}
void StrategyTick(){for(int i=0;i<strategy_used;i++)strategies[i].Tick();}
void StrategyClose(){for(int i=0;i<strategy_used;i++){if(strategies[i].Active())strategies[i].Finish("EA removed/reloaded. Strategy disarmed; explicitly Start again.","saved");delete strategies[i];}strategy_used=0;}
#endif
