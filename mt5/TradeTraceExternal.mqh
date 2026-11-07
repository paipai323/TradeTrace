#ifndef TT_EXTERNAL_MQH
#define TT_EXTERNAL_MQH
// Controller only opens/closes charts it created. It never calls OrderSend.
bool g_external_identity_lost=false;
struct TExternal {string id,expert,symbol,frame,phase,message,instance,final_phase,reason;long chart,created;};
bool ExternalID(string id){if(StringLen(id)!=36||StringSubstr(id,0,4)!="ext-")return false;for(int i=4;i<36;i++)if(StringFind("0123456789abcdef",StringSubstr(id,i,1))<0)return false;return true;}
bool ExternalTerminal(string path){string current=TerminalInfoString(TERMINAL_DATA_PATH);StringReplace(path,"/","\\");StringToLower(path);StringToLower(current);return path==current;}
string ExternalName(long chart){string name=ChartGetString(chart,CHART_EXPERT_NAME);StringToLower(name);int slash=-1;for(int i=0;i<StringLen(name);i++)if(StringSubstr(name,i,1)=="\\"||StringSubstr(name,i,1)=="/")slash=i;if(slash>=0)name=StringSubstr(name,slash+1);if(StringLen(name)>4&&StringSubstr(name,StringLen(name)-4)==".ex5")name=StringSubstr(name,0,StringLen(name)-4);return name;}
string ExternalMarker(TExternal &job){return "TT_EXTERNAL_"+job.id;}
bool ExternalExists(long chart){return chart>0&&chart!=ChartID()&&ChartSymbol(chart)!="";}
bool ExternalOwned(TExternal &job){return ExternalExists(job.chart)&&ObjectFind(job.chart,ExternalMarker(job))>=0&&ObjectGetString(job.chart,ExternalMarker(job),OBJPROP_TEXT)==job.id;}
bool ExternalSave(TExternal &job){string value="{\"id\":"+JQ(job.id)+",\"account\":"+JQ(g_account)+",\"server\":"+JQ(g_server)+",\"instance\":"+JQ(job.instance)+",\"chart_id\":"+JQ((string)job.chart)+",\"expert\":"+JQ(job.expert)+",\"symbol\":"+JQ(job.symbol)+",\"timeframe\":"+JQ(job.frame)+",\"phase\":"+JQ(job.phase)+",\"message\":"+JQ(job.message)+",\"created\":"+(string)job.created+",\"updated\":"+(string)(long)TimeGMT()+",\"final_phase\":"+JQ(job.final_phase)+",\"reason\":"+JQ(job.reason)+"}";return CommonWrite(g_root+"\\"+job.id+".state.json",value);}
void ExternalStop(TExternal &job,string final_phase="stopped"){
 if(!ExternalExists(job.chart)){job.phase=final_phase;job.message=job.reason+" Managed chart is closed. TradeTrace did not send close/cancel trading requests. External EA cleanup is controlled by its code.";ExternalSave(job);return;}
 bool fresh=job.instance==g_instance&&(job.phase=="preparing"||job.phase=="attached"||job.phase=="unverified");
 string actual=ExternalName(job.chart);
 if(!ExternalOwned(job)&&!(fresh&&(actual==""||actual==job.expert))){job.phase="unverified";job.message="Chart ownership cannot be verified. Nothing closed; check MT5 manually.";ExternalSave(job);return;}
 if(actual!=""&&actual!=job.expert){job.phase="unverified";job.message="A different EA now occupies the chart. Nothing closed; check MT5.";ExternalSave(job);return;}
 if(ChartClose(job.chart)){job.phase="stopping";job.final_phase=final_phase;job.message="Close requested for the dedicated managed chart; awaiting disappearance. The EA may run its own cleanup code.";}else{job.phase="unverified";job.message="Managed chart close failed. EA may still run; check MT5.";}ExternalSave(job);
}
void ExternalManager(){
 if(!Identity()){g_external_identity_lost=true;return;}string filename;long find=FileFindFirst(g_root+"\\ext-*.cmd.json",filename,FILE_COMMON);if(find==INVALID_HANDLE)return;int count=0;
 do {if(++count>1000)break;string id=StringSubstr(filename,0,StringLen(filename)-9);if(!ExternalID(id))continue;
  string raw;CJSON command;if(!CommonRead(g_root+"\\"+filename,raw)||!command.Parse(raw)||command.Str(0,"id")!=id||command.Str(0,"account")!=g_account||command.Str(0,"server")!=g_server||!ExternalTerminal(command.Str(0,"terminal_data_path")))continue;
  TExternal job;ZeroMemory(job);job.id=id;job.expert=command.Str(0,"expert");StringToLower(job.expert);job.symbol=command.Str(0,"symbol");job.frame=command.Str(0,"timeframe");job.instance=g_instance;job.created=(long)TimeGMT();job.final_phase="stopped";
  bool stop=FileIsExist(g_root+"\\"+id+".stop.json",FILE_COMMON);
  string state_raw;CJSON state;bool receipt=FileIsExist(g_root+"\\"+id+".state.json",FILE_COMMON);
  if(receipt){
   if(!CommonRead(g_root+"\\"+id+".state.json",state_raw)||!state.Parse(state_raw)||state.Str(0,"id")!=id||state.Str(0,"account")!=g_account||state.Str(0,"server")!=g_server)continue;
   job.chart=StringToInteger(state.Str(0,"chart_id"));job.phase=state.Str(0,"phase");job.instance=state.Str(0,"instance");job.created=(long)state.Num(0,"created");job.message=state.Str(0,"message");job.final_phase=state.Str(0,"final_phase","stopped");job.reason=state.Str(0,"reason");
   if(job.phase=="stopped"||job.phase=="failed"){if(ExternalExists(job.chart)&&ExternalName(job.chart)==job.expert){job.phase=ExternalOwned(job)?"attached":"unverified";job.message="MT5 restored a previously managed EA chart; no Start was issued by TradeTrace.";ExternalSave(job);}else continue;}
   if(job.phase=="stopping"){if(!ExternalExists(job.chart)){job.phase=job.final_phase;job.message=job.reason+" Managed chart closed. Existing trades are governed by MT5 and the EA's own cleanup behavior.";}ExternalSave(job);continue;}
   if(stop){ExternalStop(job);continue;}
   if(!ExternalExists(job.chart)){job.phase="stopped";job.message="Managed chart no longer exists. No automatic restart.";ExternalSave(job);continue;}
   string actual=ExternalName(job.chart);
   if(actual==job.expert){
    if(ChartSymbol(job.chart)!=job.symbol||ChartPeriod(job.chart)!=TTFrame(job.frame)){job.phase="unverified";job.message="Expected EA attached but chart symbol/timeframe differs from the requested context. Check MT5; no restart attempted.";ExternalSave(job);continue;}
    if(!ExternalOwned(job)){
     if(job.instance!=g_instance){job.phase="unverified";job.message="Program found but chart ownership marker is missing. Check MT5; no automatic action.";ExternalSave(job);continue;}
     if(!ObjectCreate(job.chart,ExternalMarker(job),OBJ_LABEL,0,0,0)){ExternalStop(job,"failed");continue;}
     ObjectSetString(job.chart,ExternalMarker(job),OBJPROP_TEXT,job.id);ObjectSetInteger(job.chart,ExternalMarker(job),OBJPROP_HIDDEN,true);ObjectSetInteger(job.chart,ExternalMarker(job),OBJPROP_SELECTABLE,false);ObjectSetInteger(job.chart,ExternalMarker(job),OBJPROP_TIMEFRAMES,OBJ_NO_PERIODS);
     // Marker is best-effort for EAs that delete chart objects; this session still owns the recorded chart ID.
    }
    job.instance=g_instance;job.phase="attached";job.message="Expected EA is attached to its managed chart. Internal signal/health state is not observable.";ExternalSave(job);continue;
   }
   if(job.phase=="preparing"&&job.instance==g_instance&&TimeGMT()-job.created<=30){ExternalSave(job);continue;}
   if(actual==""&&job.phase=="preparing"&&job.instance==g_instance){job.reason="Expected EA did not attach within 30 seconds. Check MT5 Experts log for input, dependency or license errors.";ExternalStop(job,"failed");continue;}
   job.phase="unverified";job.message="Expected EA is not confirmed on this chart. Check MT5; no restart was attempted.";ExternalSave(job);continue;
  }
  job.phase="failed";
  if(stop){job.phase="stopped";job.message="Start cancelled before chart creation.";ExternalSave(job);continue;}
  if(command.Num(0,"version")!=1||command.Str(0,"instance")!=g_instance||command.Num(0,"expires")<=(double)TimeGMT()){job.message="Expired Start or changed controller instance. No delayed chart creation.";ExternalSave(job);continue;}
  if(g_external_identity_lost||!InpManageExternalEAs||!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders)||!TerminalInfoInteger(TERMINAL_CONNECTED)){job.message="Controller management/trading permissions unavailable. Nothing started.";ExternalSave(job);continue;}
  string profile=command.Str(0,"template");bool safe=StringFind(profile,"TradeTraceExternal\\lib-")==0&&StringFind(profile,"..")<0&&StringSubstr(profile,StringLen(profile)-4)==".tpl";
  for(int i=0;i<StringLen(profile);i++)if(StringFind("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.\\",StringSubstr(profile,i,1))<0)safe=false;
  if(!safe||TTFrame(job.frame)==PERIOD_CURRENT||job.expert==""||StringFind(job.expert,"\\")>=0||!FileIsExist(profile)){job.message="Invalid preset/program/frame, or template file missing. Nothing started.";ExternalSave(job);continue;}
  bool existing=false;for(long chart=ChartFirst();chart>=0;chart=ChartNext(chart))if(ExternalName(chart)==job.expert){existing=true;break;}if(existing){job.message="An EA with this program name is already attached in MT5. Nothing started; remove the manual instance or inspect MT5.";ExternalSave(job);continue;}
  job.phase="preparing";job.message="Start claimed; creating a dedicated chart once.";if(!ExternalSave(job))continue;
  if(!Identity()){g_external_identity_lost=true;job.phase="failed";job.message="Account changed before chart creation. Reattach controller; no retry.";ExternalSave(job);continue;}
  job.chart=ChartOpen(job.symbol,TTFrame(job.frame));if(job.chart==0){job.phase="failed";job.message="ChartOpen failed. No retry.";ExternalSave(job);continue;}
  if(!ExternalSave(job)){ChartClose(job.chart);continue;}
  if(FileIsExist(g_root+"\\"+id+".stop.json",FILE_COMMON)){ExternalStop(job);continue;}
  if(!Identity()||!NativeOrders()||(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO&&!InpEnableLiveOrders)){if(!Identity())g_external_identity_lost=true;job.reason="Account or permissions changed before template application. Nothing loaded.";ExternalStop(job,"failed");continue;}
  if(!ChartApplyTemplate(job.chart,"\\Files\\"+profile)){job.reason="ChartApplyTemplate failed with code "+(string)GetLastError()+".";ExternalStop(job,"failed");continue;}
  job.message="Template queued; waiting for the expected EA to appear. Internal trading behavior belongs to the imported EA.";ExternalSave(job);
 }while(FileFindNext(find,filename));FileFindClose(find);
}
#endif
