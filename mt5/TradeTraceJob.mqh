#ifndef TT_JOB_MQH
#define TT_JOB_MQH
bool CommonWrite(string path,string text){
 string temp=path+".tmp-"+g_instance;uchar data[];int n=StringToCharArray(text,data,0,WHOLE_ARRAY,CP_UTF8)-1;
 int h=FileOpen(temp,FILE_WRITE|FILE_BIN|FILE_COMMON);if(h==INVALID_HANDLE)return false;
 uint wrote=FileWriteArray(h,data,0,n);FileFlush(h);FileClose(h);if((int)wrote!=n)return false;
 return FileMove(temp,FILE_COMMON,path,FILE_COMMON|FILE_REWRITE);
}
bool CommonRead(string path,string &text){int h=FileOpen(path,FILE_READ|FILE_BIN|FILE_COMMON|FILE_SHARE_READ);if(h==INVALID_HANDLE)return false;long n=(long)FileSize(h);if(n<2||n>262144){FileClose(h);return false;}uchar data[];ArrayResize(data,(int)n);uint count=FileReadArray(h,data,0,(int)n);FileClose(h);if(count!=n)return false;text=CharArrayToString(data,0,(int)n,CP_UTF8);return true;}
bool NativeOrders(){return InpEnableOrders&&MQLInfoInteger(MQL_TRADE_ALLOWED)&&TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)&&AccountInfoInteger(ACCOUNT_TRADE_ALLOWED)&&AccountInfoInteger(ACCOUNT_TRADE_EXPERT);}
bool Identity(){return (string)AccountInfoInteger(ACCOUNT_LOGIN)==g_account&&AccountInfoString(ACCOUNT_SERVER)==g_server;}
void AppendJSON(string &items[],string value,int limit=100){int n=ArraySize(items);if(n>=limit){for(int i=1;i<n;i++)items[i-1]=items[i];n--;}ArrayResize(items,n+1);items[n]=value;}
string JSONArray(string &items[]){string result="[";for(int i=0;i<ArraySize(items);i++){if(i)result+=",";result+=items[i];}return result+"]";}
class TJob {
public:
 CJSON json;int body,settings,ticket,plan,quality,guard_config,index;TRule rules[];TStructure tracker;bool tracker_ready,above,below,attempted,sent,guard_enabled;double previous,guard_level;string guard_direction,id,symbol,side,action,phase,message,automatic_plan,result,observations[],events[];long started,last_poll,last_quote,last_sequence,sequence_started,candle,pause_start;int event_no;double signal_levels[100];TBar signal_candles[100];int signal_directions[100];
 bool StopRequested(){string parent=json.Str(body,"strategy_id");return FileIsExist(g_root+"\\"+id+".stop.json",FILE_COMMON)||(parent!=""&&FileIsExist(g_root+"\\"+parent+".stop.json",FILE_COMMON));}
 bool StrategyExposure(){if(json.Str(body,"strategy_id")=="")return false;for(int i=0;i<PositionsTotal();i++)if(PositionGetSymbol(i)==symbol)return true;for(int i=0;i<OrdersTotal();i++)if(OrderGetTicket(i)>0&&OrderGetString(ORDER_SYMBOL)==symbol)return true;return false;}
 bool Active(){return phase=="running"||phase=="paused"||phase=="finishing";}
 void Event(string type,string value){message=value;AppendJSON(events,"{\"id\":"+(string)(event_no++)+",\"at\":"+(string)((long)TimeGMT()*1000)+",\"type\":"+JQ(type)+",\"message\":"+JQ(value)+"}");}
 string Guard(){return guard_enabled?"{\"enabled\":true,\"source\":"+JQ(json.Str(guard_config,"source"))+",\"direction\":"+JQ(guard_direction)+",\"level\":"+JN(guard_level)+",\"frozen_at\":"+(string)started+"}":"{\"enabled\":false}";}
 string State(){string model=index<ArraySize(rules)&&IsStructure(rules[index].rule)&&tracker_ready?tracker.Snapshot(rules[index].rule):"null";
  return "{\"id\":"+JQ(id)+",\"instance\":"+JQ(g_instance)+",\"phase\":"+JQ(phase)+",\"message\":"+JQ(message)+",\"index\":"+(string)index+",\"started\":"+(string)started+",\"updated\":"+(string)(long)TimeGMT()+",\"last_quote_time\":"+(last_quote>0?(string)(last_quote/1000-(long)(TimeTradeServer()-TimeGMT())):"null")+",\"attempted\":"+JB(attempted)+",\"sent\":"+JB(sent)+",\"guard\":"+Guard()+",\"structure\":"+model+",\"result\":"+result+",\"automatic_plan\":"+automatic_plan+",\"events\":"+JSONArray(events)+",\"observations\":"+JSONArray(observations)+"}";
 }
 bool Save(){return CommonWrite(g_root+"\\"+id+".state.json",State());}
 void Finish(string reason,string state="stopped"){phase=state;Event(state=="skipped"?"Entry skipped":"Finished",reason);Save();}
 bool Cancelled(double bid){if(guard_enabled&&(guard_direction=="BELOW"?bid<=guard_level:bid>=guard_level)){Finish("Waiting setup cancellation level reached; no order sent.","invalidated");return true;}return false;}
 bool Closed(string frame,TBar &bars[]){
  MqlRates rates[];ArraySetAsSeries(rates,false);int n=CopyRates(symbol,TTFrame(frame),0,1001,rates);if(n<3)return false;
  ArrayResize(bars,n-1);for(int i=0;i<n-1;i++)bars[i]=FromRate(rates[i]);return true;
 }
 bool Load(string raw,string &error){
  index=0;tracker_ready=false;above=false;below=false;attempted=false;sent=false;guard_enabled=false;previous=0;last_poll=0;last_quote=0;last_sequence=0;sequence_started=0;candle=0;pause_start=0;event_no=0;result="null";automatic_plan="null";ArrayResize(events,0);ArrayResize(observations,0);ArrayInitialize(signal_levels,0);ArrayInitialize(signal_directions,0);
  if(!json.Parse(raw)||json.Num(0,"version")!=1){error="Invalid command protocol.";return false;}id=json.Str(0,"id");
  if(StringLen(id)!=35||StringSubstr(id,0,3)!="ea-"){error="Invalid setup ID.";return false;}for(int k=3;k<35;k++)if(StringFind("0123456789abcdef",StringSubstr(id,k,1))<0){error="Invalid setup ID.";return false;}
  body=json.Get(0,"body");settings=json.Get(body,"settings");ticket=json.Get(settings,"ticket");plan=json.Get(settings,"autoPlan");quality=json.Get(settings,"entryQuality");guard_config=json.Get(settings,"invalidation");
  symbol=json.Str(body,"symbol");side=json.Str(ticket,"side");action=json.Str(settings,"action");
  if(!Identity()||json.Str(body,"expected_account")!=g_account||json.Str(body,"expected_server")!=g_server){error="Account/server mismatch.";return false;}
  if(json.Str(0,"instance")!=g_instance||json.Num(0,"expires")<=(double)TimeGMT()){error="Command expired or EA was reloaded; no delayed arm.";return false;}
  if(action!="ALERT"&&action!="AUTO"){error="Native v1 does not support review-before-entry.";return false;}
  if(side!="BUY"&&side!="SELL"){error="Invalid side.";return false;}if(json.Str(body,"group")!=""||json.Str(body,"group_policy","ALL")!="ALL"){error="Linked setups require Python.";return false;}
  if(json.Bool(plan,"enabled")&&json.Str(plan,"entry")!="MARKET"&&json.Str(plan,"entry")!="RETEST"){error="Native v1 requires market or retest-limit plan.";return false;}
  int array=json.Get(body,"rows"),n=json.Count(array);if(n<1||n>100){error="Use 1-100 conditions.";return false;}ArrayResize(rules,n);
  for(int i=0;i<n;i++){int row=json.At(array,i);rules[i].rule=json.Str(row,"rule");rules[i].mode=json.Str(row,"mode");rules[i].frame=json.Str(row,"timeframe");rules[i].level=json.Num(row,"level");rules[i].low=json.Num(row,"low");rules[i].high=json.Num(row,"high");rules[i].sensitivity=(int)json.Num(row,"sensitivity",2);
   if(!ValidRule(rules[i].rule)||TTFrame(rules[i].frame)==PERIOD_CURRENT||(rules[i].mode!="LIVE"&&rules[i].mode!="CANDLE")){error="Invalid condition.";return false;}
   if((IsStructure(rules[i].rule)||StringFind(rules[i].rule,"CLOSE_")==0||StringFind(rules[i].rule,"CROSS_")==0)&&rules[i].mode!="CANDLE"){error="This rule requires closed candles.";return false;}
   if(IsStructure(rules[i].rule)){if(rules[i].sensitivity<1||rules[i].sensitivity>10){error="Invalid sensitivity.";return false;}}
   else if(IsZone(rules[i].rule)){if(rules[i].low<=0||rules[i].low>=rules[i].high){error="Invalid zone.";return false;}}
   else if(rules[i].level<=0){error="Invalid condition price.";return false;}
  }
  if(!SymbolSelect(symbol,true)){error="Cannot select broker symbol.";return false;}phase="running";started=(long)TimeGMT()*1000;return true;
 }
 bool Ready(string &error){
  MqlTick q;if(!SymbolInfoTick(symbol,q)||q.bid<=0||q.ask<q.bid||TimeTradeServer()-q.time>30||q.time>TimeTradeServer()+5){error="Fresh broker quote unavailable.";return false;}
  if(action=="AUTO"&&(!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders))){error="Enable the EA order permissions in MT5 first.";return false;}
  guard_enabled=json.Bool(guard_config,"enabled");guard_level=0;
  if(guard_enabled){string source=json.Str(guard_config,"source");
   if(source=="LEVEL"){guard_level=json.Num(guard_config,"level");guard_direction=json.Str(guard_config,"direction");}
   else if(source=="SWING"){string tf=json.Str(guard_config,"timeframe");int n=(int)json.Num(guard_config,"sensitivity");if(TTFrame(tf)==PERIOD_CURRENT||n<1||n>10){error="Invalid cancellation swing.";return false;}TBar bars[];if(!Closed(tf,bars)){error="Cancellation history unavailable.";return false;}TStructure model;model.Reset(n);for(int i=0;i<ArraySize(bars);i++)model.Push(bars[i]);TPivot p;ZeroMemory(p);if(side=="BUY"&&model.nl>0)p=model.lows[model.nl-1];if(side=="SELL"&&model.nh>0)p=model.highs[model.nh-1];if(!p.valid||p.broken){error="A usable confirmed cancellation swing is unavailable.";return false;}
    double unit=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE),buffer=json.Num(guard_config,"buffer");if(unit<=0||buffer<0){error="Invalid cancellation buffer.";return false;}guard_direction=side=="BUY"?"BELOW":"ABOVE";guard_level=Round(p.price+(side=="BUY"?-1:1)*buffer*unit,side=="SELL");
   }else{error="Invalid cancellation source.";return false;}
   if(guard_level<=0||(guard_direction!="BELOW"&&guard_direction!="ABOVE")){error="Invalid cancellation level.";return false;}
   if(guard_direction=="BELOW"?q.bid<=guard_level:q.bid>=guard_level){error="Setup already invalid at current Bid.";return false;}
  }
  previous=q.bid;last_quote=q.time_msc;last_sequence=q.time_msc;last_poll=(long)TimeGMT();
  if(rules[0].mode=="CANDLE"){TBar bars[];if(!Closed(rules[0].frame,bars)){error="Condition history unavailable.";return false;}candle=bars[ArraySize(bars)-1].time;
   if(IsStructure(rules[0].rule)){tracker.Reset(rules[0].sensitivity);for(int i=0;i<ArraySize(bars);i++)tracker.Push(bars[i]);tracker_ready=true;}}
  Event("Started","MT5 EA monitoring; configuration frozen. No automatic retry after an order attempt.");return true;
 }
 double Round(double value,bool up){double unit=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);return unit>0?NormalizeDouble((up?MathCeil(value/unit-1e-8):MathFloor(value/unit+1e-8))*unit,(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS)):0;}
 void ResetSequence(string reason,MqlTick &q){index=0;previous=q.bid;above=false;below=false;candle=0;tracker_ready=false;sequence_started=0;ArrayResize(observations,0);ArrayInitialize(signal_levels,0);ArrayInitialize(signal_directions,0);Event("Reset",reason);}
 bool Quality(double entry,double modeled,double stop,double target,string &error){
  if(!json.Bool(quality,"enabled"))return true;int direction=side=="BUY"?1:-1;double maximum=json.Num(quality,"max_distance"),minimum=json.Num(quality,"min_rr"),nearby=json.Num(quality,"target");
  if(maximum>0){int ref=(int)json.Num(quality,"reference_step")-1;if(ref<0||ref>=ArraySize(rules)){error="Distance reference is invalid.";return false;}double lo,hi;
   if(IsStructure(rules[ref].rule)){if(signal_levels[ref]<=0){error="Reference structure break was not observed.";return false;}lo=hi=signal_levels[ref];}else if(IsZone(rules[ref].rule)){lo=rules[ref].low;hi=rules[ref].high;}else lo=hi=rules[ref].level;
   if(MathMax(MathMax(lo-entry,entry-hi),MathMax(lo-modeled,modeled-hi))>maximum+1e-8){error="Entry too far from the reference condition.";return false;}
  }
  double risk=direction*(modeled-stop),reward=direction*(target-modeled);if(nearby>0)reward=MathMin(reward,direction*(nearby-modeled));
  if(minimum>0&&(risk<=0||reward/risk+1e-8<minimum)){error="Available RR below the configured minimum.";return false;}return true;
 }
 bool Prepare(MqlTradeRequest &request,MqlTick &q,string &error){
  ZeroMemory(request);bool buy=side=="BUY";int direction=buy?1:-1;double unit=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE),point=SymbolInfoDouble(symbol,SYMBOL_POINT),minimum=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN),step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP),maximum=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX),equity=AccountInfoDouble(ACCOUNT_EQUITY);
  if(unit<=0||point<=0||minimum<=0||step<=0||equity<=0){error="Broker contract or equity unavailable.";return false;}
  double entry=buy?q.ask:q.bid,stop=json.Num(ticket,"sl"),target=json.Num(ticket,"tp"),volume=json.Num(ticket,"volume"),budget=0,multiple=0,modeled=entry+direction*20*point;string kind=json.Str(ticket,"order-kind"),stop_json="null";
  bool auto_plan=json.Bool(plan,"enabled"),risk_auto=auto_plan||json.Str(settings,"sizing")=="AUTO";
  if(kind!="MARKET"&&kind!="PENDING"){error="Invalid ticket type.";return false;}
  if(auto_plan){
   string tf=json.Str(plan,"timeframe"),method=json.Str(plan,"entry"),basis=json.Str(plan,"stop_basis","SWING");int strength=(int)json.Num(plan,"sensitivity");double risk=json.Num(plan,"risk"),buffer=json.Num(plan,"buffer");multiple=json.Num(plan,"rr");
   if(strength<1||strength>10||TTFrame(tf)==PERIOD_CURRENT||risk<.01||risk>2||multiple<.1||multiple>100||buffer<0||buffer>1000000){error="Invalid automatic plan.";return false;}
   TBar bars[];if(!Closed(tf,bars)){error="Stop swing history unavailable.";return false;}TStructure model;model.Reset(strength);for(int i=0;i<ArraySize(bars);i++)model.Push(bars[i]);TPivot swing;ZeroMemory(swing);if(buy&&model.nl>0)swing=model.lows[model.nl-1];if(!buy&&model.nh>0)swing=model.highs[model.nh-1];if(!swing.valid||swing.broken){error="No usable confirmed stop swing.";return false;}
   int ref=-1;for(int i=0;i<ArraySize(rules);i++)if(signal_directions[i]==direction)ref=i;
   if((method=="RETEST"||basis=="SIGNAL"||json.Bool(plan,"hold_breakout"))&&ref<0){error="Matching BOS/MS signal required.";return false;}
   double anchor=swing.price;if(basis=="SIGNAL")anchor=buy?MathMin(anchor,signal_candles[ref].low):MathMax(anchor,signal_candles[ref].high);else if(basis!="SWING"){error="Invalid stop basis.";return false;}
   if(json.Bool(plan,"hold_breakout")&&method=="MARKET"&&(buy?q.bid<=signal_levels[ref]:q.ask>=signal_levels[ref])){error="Breakout no longer holding.";return false;}
   stop=Round(anchor-direction*buffer*unit,!buy);
   if(method=="RETEST"){
    kind="LIMIT";entry=Round(signal_levels[ref],!buy);modeled=entry;
    if(buy?entry>=q.ask:entry<=q.bid){error="Retest already reached or wrong side; no stop-order fallback.";return false;}
    int expiry=(int)json.Num(plan,"expiry");if(expiry<1||expiry>1440||!(SymbolInfoInteger(symbol,SYMBOL_EXPIRATION_MODE)&SYMBOL_EXPIRATION_SPECIFIED)){error="Specified pending expiry unavailable.";return false;}request.type_time=ORDER_TIME_SPECIFIED;request.expiration=TimeTradeServer()+expiry*60;
   }else if(method=="MARKET"){kind="MARKET";entry=buy?q.ask:q.bid;modeled=entry+direction*20*point;}else{error="Retest confirmation requires Python.";return false;}
   double distance=direction*(modeled-stop);if(stop<=0||distance<=0){error="Invalid automatic stop distance.";return false;}target=Round(modeled+direction*multiple*distance,buy);budget=equity*risk/100;
   stop_json="{\"price\":"+JN(swing.price)+",\"time\":"+(string)swing.time+",\"confirmed_time\":"+(string)swing.confirmed+"}";
  }else{if(kind=="PENDING"){entry=json.Num(ticket,"order-price");kind=buy?(entry<q.ask?"LIMIT":"STOP"):(entry>q.bid?"LIMIT":"STOP");}modeled=entry+direction*20*point;if(risk_auto)budget=equity*.02;}
  if(entry<=0||stop<=0||target<=0||direction*(entry-stop)<=0||direction*(target-entry)<=0){error="SL/TP must be positive and on the correct sides.";return false;}
  ENUM_ORDER_TYPE market_type=buy?ORDER_TYPE_BUY:ORDER_TYPE_SELL;
  if(risk_auto){double loss;if(!OrderCalcProfit(market_type,symbol,minimum,modeled,stop,loss)||loss>=0){error="Risk calculation unavailable.";return false;}volume=NormalizeDouble(MathFloor(MathMin(maximum,budget/MathAbs(loss)*minimum)/step+1e-9)*step,8);if(volume<minimum){error="Minimum lot exceeds risk budget.";return false;}}
  if(volume<minimum||volume>maximum||MathAbs(volume/step-MathRound(volume/step))>1e-6){error="Lot limits/step violated.";return false;}
  for(int k=0;k<3;k++){double price=k==0?stop:k==1?target:entry;if(k==2&&kind=="MARKET")continue;if(MathAbs(price/unit-MathRound(price/unit))>1e-6){error="Price does not align with tick size.";return false;}}
  double stop_distance=SymbolInfoInteger(symbol,SYMBOL_TRADE_STOPS_LEVEL)*point,reference=kind=="MARKET"?(buy?q.bid:q.ask):entry;
  if(direction*(reference-stop)<=stop_distance||direction*(target-reference)<=stop_distance){error="Protection violates broker stop distance.";return false;}
  if(kind!="MARKET"){double quote=buy?q.ask:q.bid;bool entry_below=(buy&&kind=="LIMIT")||(!buy&&kind=="STOP");double gap=entry_below?quote-entry:entry-quote;if(gap<=0||gap+unit*1e-6<stop_distance){error="Pending entry violates broker distance/side.";return false;}}
  if(!Quality(entry,modeled,stop,target,error))return false;
  double loss=0,reward=0;if(risk_auto&&(!OrderCalcProfit(market_type,symbol,volume,modeled,stop,loss)||loss>=0||MathAbs(loss)>budget+1e-8)){error="Modeled risk exceeds frozen budget.";return false;}
  if(auto_plan){if(!OrderCalcProfit(market_type,symbol,volume,modeled,target,reward)||reward<=0){error="Reward calculation unavailable.";return false;}automatic_plan="{\"entry\":"+JN(entry)+",\"modeled_entry\":"+JN(modeled)+",\"sl\":"+JN(stop)+",\"tp\":"+JN(target)+",\"volume\":"+JN(volume)+",\"risk_percent\":"+JN(json.Num(plan,"risk"))+",\"budget\":"+JN(budget)+",\"modeled_loss\":"+JN(MathAbs(loss))+",\"modeled_reward\":"+JN(reward)+",\"rr\":"+JN(multiple)+",\"stop_swing\":"+stop_json+",\"buffer_ticks\":"+JN(json.Num(plan,"buffer"))+",\"currency\":"+JQ(AccountInfoString(ACCOUNT_CURRENCY))+"}";}
  request.action=kind=="MARKET"?TRADE_ACTION_DEAL:TRADE_ACTION_PENDING;request.symbol=symbol;request.type=kind=="MARKET"?market_type:buy?(kind=="LIMIT"?ORDER_TYPE_BUY_LIMIT:ORDER_TYPE_BUY_STOP):(kind=="LIMIT"?ORDER_TYPE_SELL_LIMIT:ORDER_TYPE_SELL_STOP);request.volume=volume;request.price=entry;request.sl=stop;request.tp=target;request.magic=InpMagic;request.deviation=20;request.comment="TT:"+StringSubstr(id,3,24);
  long fill=SymbolInfoInteger(symbol,SYMBOL_FILLING_MODE);request.type_filling=kind!="MARKET"?ORDER_FILLING_RETURN:((fill&SYMBOL_FILLING_FOK)!=0)?ORDER_FILLING_FOK:((fill&SYMBOL_FILLING_IOC)!=0)?ORDER_FILLING_IOC:ORDER_FILLING_RETURN;
  return true;
 }
 void Execute(MqlTick &q){
  if(attempted)return;
  if(action=="ALERT"){attempted=true;Finish("All EA conditions passed. Alert only; no order sent.","finished");return;}
  if(!Identity()||!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders)){Finish("EA order permissions/account changed; no order sent.");return;}
  MqlTradeRequest request;string error;if(!Prepare(request,q,error)){Finish(error+" No order sent.","skipped");return;}
  MqlTradeCheckResult check;ZeroMemory(check);if(!OrderCheck(request,check)||(check.retcode!=0&&check.retcode!=TRADE_RETCODE_DONE&&check.retcode!=TRADE_RETCODE_PLACED)){Finish("Broker check rejected: "+check.comment+". No order sent.","skipped");return;}
  // Durable intent precedes send. A reload always stays disarmed, never retries.
  attempted=true;phase="finishing";Event("Order intent","One EA order attempt prepared. No automatic retry.");if(!Save()){phase="stopped";message="Cannot persist order intent. No order sent.";Print(message);return;}
  MqlTick fresh;if(StopRequested()){Finish("Stop processed before submission. No order sent.");return;}
  if(!Identity()||!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders)||!SymbolInfoTick(symbol,fresh)||TimeTradeServer()-fresh.time>30||fresh.time>TimeTradeServer()+5){Finish("Final account/quote/permission check failed. No order sent.");return;}
  if(Cancelled(fresh.bid))return;
  double current=side=="BUY"?fresh.ask:fresh.bid,point=SymbolInfoDouble(symbol,SYMBOL_POINT);
  if(request.action==TRADE_ACTION_DEAL&&MathAbs(current-request.price)>20*point){Finish("Quote moved beyond the calculated plan. No order sent.","skipped");return;}
  if(json.Bool(plan,"hold_breakout")&&json.Str(plan,"entry")=="MARKET"){int ref=-1;for(int i=0;i<ArraySize(rules);i++)if(signal_directions[i]==(side=="BUY"?1:-1))ref=i;if(ref<0||(side=="BUY"?fresh.bid<=signal_levels[ref]:fresh.ask>=signal_levels[ref])){Finish("Breakout no longer holding. No order sent.","skipped");return;}}
  // Refresh/validate the full request again; prices/sizing may only use this quote.
  if(!Prepare(request,fresh,error)){Finish(error+" No order sent.","skipped");return;}
  if(StopRequested()){Finish("Stop processed before submission. No order sent.");return;}
  MqlTradeCheckResult final_check;ZeroMemory(final_check);if(!OrderCheck(request,final_check)||(final_check.retcode!=0&&final_check.retcode!=TRADE_RETCODE_DONE&&final_check.retcode!=TRADE_RETCODE_PLACED)){Finish("Final broker check rejected. No order sent.","skipped");return;}
  if(!Identity()||!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders)||StopRequested()||StrategyExposure()){Finish("Final stop/permission/exposure check failed. No order sent.");return;}
  MqlTick final_quote;if(!SymbolInfoTick(symbol,final_quote)||TimeTradeServer()-final_quote.time>30||final_quote.time>TimeTradeServer()+5){Finish("Final quote unavailable. No order sent.");return;}
  if(Cancelled(final_quote.bid))return;
  if(request.action==TRADE_ACTION_DEAL&&MathAbs((side=="BUY"?final_quote.ask:final_quote.bid)-request.price)>20*point){Finish("Quote moved after broker check. No order sent.","skipped");return;}
  if(json.Bool(plan,"hold_breakout")&&json.Str(plan,"entry")=="MARKET"){int ref=-1;for(int i=0;i<ArraySize(rules);i++)if(signal_directions[i]==(side=="BUY"?1:-1))ref=i;if(ref<0||(side=="BUY"?final_quote.bid<=signal_levels[ref]:final_quote.ask>=signal_levels[ref])){Finish("Breakout no longer holding after broker check. No order sent.","skipped");return;}}
  sent=true;if(!Save()){sent=false;Finish("Cannot persist submission intent. No order sent.");return;}
  MqlTradeResult reply;ZeroMemory(reply);bool ok=OrderSend(request,reply);phase="finished";
  if(!ok||reply.retcode==TRADE_RETCODE_TIMEOUT||reply.retcode==TRADE_RETCODE_CONNECTION){Event("Outcome unconfirmed","EA submitted once; outcome unconfirmed. Check MT5; no automatic retry.");Save();return;}
  result="{\"retcode\":"+(string)reply.retcode+",\"comment\":"+JQ(reply.comment)+",\"order\":"+JQ((string)reply.order)+",\"deal\":"+JQ((string)reply.deal)+",\"price\":"+JN(reply.price)+",\"volume\":"+JN(reply.volume)+",\"operation\":"+JQ(request.action==TRADE_ACTION_PENDING?"pending":"open")+",\"requested_price\":"+JN(request.price)+",\"requested_sl\":"+JN(request.sl)+",\"requested_tp\":"+JN(request.tp)+",\"requested_volume\":"+JN(request.volume)+"}";
  Event("Execution reported","EA broker result "+(string)reply.retcode+" · order "+(string)reply.order+". No automatic retry.");Save();
 }
 void Tick(){
  if(!Active())return;long now=(long)TimeGMT();if(!Identity()){Finish("MT5 account/server changed. No automatic retry.");return;}
  if(last_poll>0&&now-last_poll>30){Finish("EA timer interruption over 30 seconds. Review and start explicitly.");return;}last_poll=now;
  if(!TerminalInfoInteger(TERMINAL_CONNECTED)){Finish("MT5 disconnected. Review and start explicitly.");return;}
  if(action=="AUTO"&&(!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders))){Finish("EA order permissions disabled; monitoring stopped.");return;}
  MqlTick q;if(!SymbolInfoTick(symbol,q)||q.bid<=0||q.ask<q.bid||q.time>TimeTradeServer()+5){Finish("Invalid broker quote; monitoring stopped.");return;}
  if(TimeTradeServer()-q.time>30){if(phase!="paused"){phase="paused";pause_start=now;Event("Quote pause","Stale quote; native evaluation and orders blocked for up to 120 seconds.");}else if(now-pause_start>=120){Finish("Quote recovery window expired. Review and start explicitly.");return;}Save();return;}
  if(Cancelled(q.bid))return;
  if(phase=="paused"){
   if(q.time_msc<=last_quote)return;
   if(index<ArraySize(rules)&&rules[index].mode=="CANDLE"){TBar bars[];if(!Closed(rules[index].frame,bars)||bars[ArraySize(bars)-1].time!=(tracker_ready?tracker.last_time:candle)){Finish("Required closed candle changed during quote pause; missed signals not replayed.");return;}}
   previous=q.bid;above=false;below=false;last_sequence=q.time_msc;last_quote=q.time_msc;phase="running";Event("Quote resumed","Fresh quote checks passed. Evaluation resumes on the next timer.");Save();return;
  }
  if(q.time_msc<=last_sequence)return;
  double gap=(q.time_msc-last_sequence)/1000.0;double timeout=json.Num(settings,"timeout")*60,reset_gap=json.Num(settings,"gap");
  if((reset_gap>0&&gap>reset_gap)||(timeout>0&&sequence_started>0&&q.time-sequence_started>timeout)){ResetSequence("Configured sequence gap/timeout reset.",q);last_sequence=q.time_msc;last_quote=q.time_msc;Save();return;}
  last_sequence=q.time_msc;last_quote=q.time_msc;
  if(index>=ArraySize(rules)){Execute(q);return;}TRule r=rules[index];bool pass=false;TBar observed;ZeroMemory(observed);string structure="null";
  if(IsStructure(r.rule)){
   TBar bars[];if(!Closed(r.frame,bars)){Finish("Required candle history unavailable.");return;}
   if(!tracker_ready){tracker.Reset(r.sensitivity);for(int i=0;i<ArraySize(bars);i++)tracker.Push(bars[i]);tracker_ready=true;previous=q.bid;Save();return;}
   int newer=0,signal=0;for(int i=0;i<ArraySize(bars);i++)if(bars[i].time>tracker.last_time){signal=tracker.Push(bars[i]);newer++;}
   if(newer==1&&signal==SignalCode(r.rule)){pass=true;TSignal s=tracker.signal;observed=s.candle;signal_levels[index]=s.level;signal_candles[index]=s.candle;signal_directions[index]=s.direction;structure="{\"type\":"+JQ(s.type)+",\"direction\":"+(string)s.direction+",\"level\":"+JN(s.level)+",\"swing_time\":"+(string)s.swing+",\"confirmed_time\":"+(string)s.confirmed+",\"bias_before\":"+(string)s.bias_before+",\"candle\":"+BarJSON(s.candle)+"}";}
  }else{
   TBar p,b;ZeroMemory(p);ZeroMemory(b);p.low=p.high=p.close=previous;b.low=b.high=b.close=q.bid;previous=q.bid;
   if(r.mode=="CANDLE"){TBar bars[];if(!Closed(r.frame,bars)){Finish("Required candle history unavailable.");return;}int n=ArraySize(bars);if(candle==0){candle=bars[n-1].time;Save();return;}if(bars[n-1].time<=candle)return;candle=bars[n-1].time;p=bars[n-2];b=bars[n-1];observed=b;}
   pass=Matches(r,p,b,above,below);
  }
  previous=q.bid;
  if(pass){if(index==0)sequence_started=(long)q.time;AppendJSON(observations,"{\"type\":\"passed\",\"index\":"+(string)index+",\"observed_at\":"+(string)(now*1000)+",\"quote_time\":"+(string)(q.time-(long)(TimeTradeServer()-TimeGMT()))+",\"bid\":"+JN(q.bid)+",\"candle\":"+(observed.time>0?BarJSON(observed):"null")+",\"structure\":"+structure+"}");index++;above=false;below=false;candle=0;tracker_ready=false;Event("Step passed","EA condition "+(string)index+"/"+(string)ArraySize(rules)+" passed.");if(index==ArraySize(rules)){Execute(q);return;}}
  Save();
 }
};
#endif
