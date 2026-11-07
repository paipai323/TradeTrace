#property strict
#property version "1.20"
#property description "TradeTrace companion: explicit file commands, one native order attempt. No automatic re-arm after reload."
#include "TradeTraceCore.mqh"
input bool InpEnableOrders=false; // Enable EA automatic order sending
input bool InpEnableLiveOrders=false; // Also permit LIVE-account orders
input bool InpManageExternalEAs=false; // Permit explicit external EA Start commands on managed charts
input ulong InpMagic=2026110701;
string g_root,g_instance,g_account,g_server;int g_lock=INVALID_HANDLE;
#include "TradeTraceJob.mqh"
#include "TradeTraceSelfTest.mqh"
#include "TradeTraceStrategy.mqh"
#include "TradeTraceExternal.mqh"
TJob *jobs[100];int used=0;
string ServerHash(string value){uchar bytes[];int n=StringToCharArray(value,bytes,0,WHOLE_ARRAY,CP_UTF8)-1;uint hash=2166136261;for(int i=0;i<n;i++)hash=(hash^bytes[i])*16777619;return StringFormat("%08X",hash);}
bool SafeID(string id){if(StringLen(id)!=35||StringSubstr(id,0,3)!="ea-")return false;for(int i=3;i<35;i++)if(StringFind("0123456789abcdef",StringSubstr(id,i,1))<0)return false;return true;}
void Heartbeat(){
 string message=Identity()&&!g_external_identity_lost?"TradeTrace EA connected. Waiting setups run inside MT5.":"Account changed; reattach the EA.";
 string value="{\"version\":1,\"engine\":\"tt-ea-1\",\"strategy_version\":1,\"external_version\":1,\"terminal_data_path\":"+JQ(TerminalInfoString(TERMINAL_DATA_PATH))+",\"external_enabled\":"+JB(InpManageExternalEAs&&!g_external_identity_lost)+",\"account\":"+JQ(g_account)+",\"server\":"+JQ(g_server)+",\"instance\":"+JQ(g_instance)+",\"utc\":"+(string)(long)TimeGMT()+",\"orders_enabled\":"+JB(Identity()&&NativeOrders())+",\"live_enabled\":"+JB(InpEnableLiveOrders)+",\"message\":"+JQ(message)+"}";
 if(!CommonWrite(g_root+"\\heartbeat.json",value))Print("TradeTrace heartbeat write failed ",GetLastError());
}
void Reject(string id,string reason){string value="{\"id\":"+JQ(id)+",\"instance\":"+JQ(g_instance)+",\"phase\":\"stopped\",\"message\":"+JQ(reason)+",\"index\":0,\"started\":"+(string)((long)TimeGMT()*1000)+",\"updated\":"+(string)(long)TimeGMT()+",\"sent\":false,\"attempted\":false}";CommonWrite(g_root+"\\"+id+".state.json",value);}
void Stops(){
 string name;long find=FileFindFirst(g_root+"\\ea-*.stop.json",name,FILE_COMMON);if(find==INVALID_HANDLE)return;
 do {string id=StringSubstr(name,0,StringLen(name)-10);if(!SafeID(id))continue;string raw;CJSON command;if(!CommonRead(g_root+"\\"+name,raw)||!command.Parse(raw)||command.Str(0,"id")!=id||command.Str(0,"account")!=g_account||command.Str(0,"server")!=g_server)continue;
  bool found=false;for(int i=0;i<used;i++)if(jobs[i].id==id){found=true;if(jobs[i].Active())jobs[i].Finish("Stopped by user. Already submitted orders remain in MT5.");}
  if(!found){CJSON old;string state;if(CommonRead(g_root+"\\"+id+".state.json",state)&&old.Parse(state)){string value="{\"id\":"+JQ(id)+",\"instance\":"+JQ(g_instance)+",\"phase\":\"stopped\",\"message\":\"Old setup disarmed; existing orders remain in MT5.\",\"index\":"+JN(old.Num(0,"index"))+",\"started\":"+JN(old.Num(0,"started"))+",\"updated\":"+(string)(long)TimeGMT()+",\"sent\":"+JB(old.Bool(0,"sent"))+",\"attempted\":"+JB(old.Bool(0,"attempted"))+",\"result\":"+old.Raw(old.Get(0,"result"))+"}";CommonWrite(g_root+"\\"+id+".state.json",value);}}
 }while(FileFindNext(find,name));FileFindClose(find);
}
void Commands(){
 string name;long find=FileFindFirst(g_root+"\\ea-*.cmd.json",name,FILE_COMMON);if(find==INVALID_HANDLE)return;
 do {
  string id=StringSubstr(name,0,StringLen(name)-9);if(!SafeID(id)||FileIsExist(g_root+"\\"+id+".state.json",FILE_COMMON))continue;
  if(FileIsExist(g_root+"\\"+id+".stop.json",FILE_COMMON)){Reject(id,"Start cancelled before native acceptance.");continue;}
  string raw;if(!CommonRead(g_root+"\\"+name,raw))continue;
  CJSON generated;if(generated.Parse(raw)&&generated.Str(generated.Get(0,"body"),"strategy_id")!=""){Reject(id,"Strategy-generated receipt cannot arm as a standalone setup.");continue;}
  int active=0;for(int i=0;i<used;i++)if(jobs[i].Active())active++;
  if(active>=20||used>=100){Reject(id,"Native setup/history capacity reached. No setup armed.");continue;}
  TJob *job=new TJob;string error;
  if(!job.Load(raw,error)||job.id!=id||!job.Ready(error)){Reject(id,error==""?"Command ID mismatch.":error);delete job;continue;}
  // Persist acceptance before this setup is ever eligible for Tick/OrderSend.
  if(!job.Save()){Print("Cannot persist EA setup acceptance; no setup armed.");delete job;continue;}
  jobs[used++]=job;
 }while(FileFindNext(find,name));FileFindClose(find);
}
int OnInit(){
 if(MQLInfoInteger(MQL_TESTER)){Print("EA file bridge is disabled in Strategy Tester. Use TradeTrace Backtest.");return INIT_FAILED;}
 if(!CoreSelfTest()){Print("TradeTrace native/Python parity self-test failed. No setups armed.");return INIT_FAILED;}
 g_account=(string)AccountInfoInteger(ACCOUNT_LOGIN);g_server=AccountInfoString(ACCOUNT_SERVER);if(g_account=="0"||g_server==""){Print("Log into MT5 before attaching TradeTrace EA.");return INIT_FAILED;}
 g_root="TradeTraceEA\\"+g_account+"_"+ServerHash(g_server);FolderCreate("TradeTraceEA",FILE_COMMON);FolderCreate(g_root,FILE_COMMON);
 g_lock=FileOpen(g_root+"\\owner.lock",FILE_READ|FILE_WRITE|FILE_BIN|FILE_COMMON);if(g_lock==INVALID_HANDLE){Print("Another TradeTrace EA owns this account, or the common folder is unavailable.");return INIT_FAILED;}
 g_instance=(string)(long)TimeLocal()+"-"+(string)GetMicrosecondCount();Heartbeat();EventSetTimer(2);Print("TradeTrace EA ready. Orders enabled: ",InpEnableOrders,". Reloads never auto-rearm saved setups.");return INIT_SUCCEEDED;
}
void OnTimer(){ExternalManager();Stops();if(Identity()){Commands();StrategyCommands();}StrategyTick();for(int i=0;i<used;i++)jobs[i].Tick();Heartbeat();Comment("TradeTrace EA · ",g_account," / ",g_server,"\nOrders: ",NativeOrders()?"enabled":"OFF"," · LIVE: ",InpEnableLiveOrders?"enabled":"OFF","\n",used," native setup records. TradeTrace app may close; MT5 and the computer must remain running.");}
void OnTradeTransaction(const MqlTradeTransaction &trans,const MqlTradeRequest &request,const MqlTradeResult &reply){
 if(trans.order==0)return;
 for(int i=0;i<used;i++){CJSON result;if(jobs[i].result=="null"||!result.Parse(jobs[i].result))continue;if(result.Str(0,"order")==((string)trans.order)){jobs[i].Event("Broker transaction","Broker transaction for order "+(string)trans.order+", deal "+(string)trans.deal+". Check trade outcome for current state.");jobs[i].Save();}}
}
void OnDeinit(const int reason){EventKillTimer();StrategyClose();for(int i=0;i<used;i++){if(jobs[i].Active())jobs[i].Finish("EA removed/reloaded. Waiting setup disarmed; review and explicitly Start again.","saved");delete jobs[i];}used=0;if(g_lock!=INVALID_HANDLE)FileClose(g_lock);Comment("");}
