#ifndef TT_CORE_MQH
#define TT_CORE_MQH
#include "TradeTraceJSON.mqh"
struct TBar {long time;double open,high,low,close;};
struct TPivot {string kind;double price;long time,confirmed;bool broken,valid;};
struct TSignal {int direction;string type;double level;long swing,confirmed;int bias_before;TBar candle;};
string BarJSON(const TBar &b){return "{\"time\":"+(string)b.time+",\"open\":"+JN(b.open)+",\"high\":"+JN(b.high)+",\"low\":"+JN(b.low)+",\"close\":"+JN(b.close)+"}";}
TBar FromRate(const MqlRates &r){TBar b;b.time=(long)r.time;b.open=r.open;b.high=r.high;b.low=r.low;b.close=r.close;return b;}
ENUM_TIMEFRAMES TTFrame(string f){if(f=="M1")return PERIOD_M1;if(f=="M5")return PERIOD_M5;if(f=="M15")return PERIOD_M15;if(f=="M30")return PERIOD_M30;if(f=="H1")return PERIOD_H1;if(f=="H4")return PERIOD_H4;if(f=="D1")return PERIOD_D1;return PERIOD_CURRENT;}
class TStructure {
public:
 int n,count,bias,nb,nh,nl;long last_time;TBar bars[21];TPivot highs[2],lows[2],ph,pl,last;TSignal signal;
 void Reset(int strength){n=strength;count=0;bias=0;nb=0;nh=0;nl=0;last_time=0;ZeroMemory(ph);ZeroMemory(pl);ZeroMemory(last);ZeroMemory(signal);}
 void AddPivot(TPivot &p){
  if(p.kind=="high") {if(nh<2)highs[nh++]=p;else{highs[0]=highs[1];highs[1]=p;}}
  else {if(nl<2)lows[nl++]=p;else{lows[0]=lows[1];lows[1]=p;}}
 }
 void Break(TPivot &p){p.broken=true;for(int i=0;i<nh;i++)if(highs[i].time==p.time&&p.kind=="high")highs[i].broken=true;for(int i=0;i<nl;i++)if(lows[i].time==p.time&&p.kind=="low")lows[i].broken=true;if(ph.valid&&ph.time==p.time&&p.kind=="high")ph.broken=true;if(pl.valid&&pl.time==p.time&&p.kind=="low")pl.broken=true;}
 int Push(const TBar &b){
  ZeroMemory(signal);if(b.time<=last_time||b.low<=0||b.high<MathMax(b.open,b.close)||b.low>MathMin(b.open,b.close))return 0;
  TBar previous;ZeroMemory(previous);bool had=nb>0;if(had)previous=bars[nb-1];last_time=b.time;count++;
  if(nb==2*n+1){for(int i=1;i<nb;i++)bars[i-1]=bars[i];nb--; }bars[nb++]=b;
  if(nb==2*n+1){TBar candidate=bars[n];bool hi=true,lo=true;for(int i=0;i<nb;i++)if(i!=n){hi=hi&&candidate.high>bars[i].high;lo=lo&&candidate.low<bars[i].low;}
   if(hi!=lo){TPivot p;p.valid=true;p.kind=hi?"high":"low";p.price=hi?candidate.high:candidate.low;p.time=candidate.time;p.confirmed=b.time;p.broken=false;
    if(!last.valid||last.kind!=p.kind){AddPivot(p);last=p;}
    else if(hi?p.price>last.price:p.price<last.price){if(hi)highs[nh-1]=p;else lows[nl-1]=p;last=p;}
   }
  }
  if(bias==0&&nh==2&&nl==2){double h=highs[1].price-highs[0].price,l=lows[1].price-lows[0].price;if(h>0&&l>0)bias=1;else if(h<0&&l<0)bias=-1;if(bias!=0){ph=highs[nh-1];pl=lows[nl-1];}}
  if(bias==1&&nl>0&&lows[nl-1].price>(pl.valid?pl.price:0))pl=lows[nl-1];
  if(bias==-1&&nh>0&&highs[nh-1].price<(ph.valid?ph.price:DBL_MAX))ph=highs[nh-1];
  for(int k=0;k<2;k++){
   TPivot p;ZeroMemory(p);int direction=k==0?1:-1;
   if(k==0){if(bias==-1)p=ph;else if(nh>0)p=highs[nh-1];}else{if(bias==1)p=pl;else if(nl>0)p=lows[nl-1];}
   if(!p.valid||p.broken||!had)continue;
   bool crossed=direction==1?previous.close<=p.price&&b.close>p.price:previous.close>=p.price&&b.close<p.price;
   if(!crossed)continue;Break(p);if(bias==0)continue;
   signal.bias_before=bias;signal.type=bias==direction?"BOS":"MS";signal.direction=direction;signal.level=p.price;signal.swing=p.time;signal.confirmed=p.confirmed;signal.candle=b;bias=direction;
   if(signal.type=="MS"){if(direction==1&&nl>0)pl=lows[nl-1];if(direction==-1&&nh>0)ph=highs[nh-1];}
   return direction*(signal.type=="MS"?2:1);
  }return 0;
 }
 TPivot Current(string rule){TPivot p;ZeroMemory(p);bool up=StringFind(rule,"_UP")>=0,ms=StringFind(rule,"MS_")==0;if(ms){if(up)p=ph;else p=pl;}else if(up&&nh>0)p=highs[nh-1];else if(!up&&nl>0)p=lows[nl-1];return p;}
 string Snapshot(string rule){TPivot p=Current(rule);string status=count<2*n+1?"Waiting for confirmed swings":bias==0?"Waiting for clear structure":"Tracking current confirmed structure";return "{\"bias\":"+(string)bias+",\"level\":"+(p.valid?JN(p.price):"null")+",\"swing_time\":"+(p.valid?(string)p.time:"null")+",\"confirmed_time\":"+(p.valid?(string)p.confirmed:"null")+",\"broken\":"+JB(p.broken)+",\"status\":"+JQ(status)+"}";}
};
struct TRule {string rule,mode,frame;double level,low,high;int sensitivity;};
bool IsStructure(string r){return r=="BOS_UP"||r=="BOS_DOWN"||r=="MS_UP"||r=="MS_DOWN";}
bool IsZone(string r){return r=="ZONE_ENTER"||r=="ZONE_TOUCH"||r=="CLOSE_IN_ZONE";}
int SignalCode(string r){return r=="BOS_UP"?1:r=="BOS_DOWN"?-1:r=="MS_UP"?2:r=="MS_DOWN"?-2:0;}
bool ValidRule(string r){return IsStructure(r)||IsZone(r)||r=="TRADED_ABOVE"||r=="TRADED_BELOW"||r=="SWEEP_ABOVE_REJECT"||r=="SWEEP_BELOW_RECLAIM"||r=="CLOSE_ABOVE"||r=="CLOSE_BELOW"||r=="CROSS_ABOVE"||r=="CROSS_BELOW";}
bool Matches(const TRule &r,const TBar &p,const TBar &b,bool &above,bool &below){
 if(r.mode=="LIVE"&&r.rule=="SWEEP_ABOVE_REJECT"){if(b.close>r.level)above=true;return above&&b.close<r.level;}
 if(r.mode=="LIVE"&&r.rule=="SWEEP_BELOW_RECLAIM"){if(b.close<r.level)below=true;return below&&b.close>r.level;}
 bool overlap=b.low<=r.high&&b.high>=r.low,oldoverlap=p.low<=r.high&&p.high>=r.low;
 if(r.rule=="ZONE_ENTER")return overlap&&!oldoverlap;if(r.rule=="ZONE_TOUCH")return overlap;
 if(r.rule=="TRADED_ABOVE")return b.high>r.level;if(r.rule=="TRADED_BELOW")return b.low<r.level;
 if(r.rule=="SWEEP_ABOVE_REJECT")return b.high>r.level&&b.close<r.level;if(r.rule=="SWEEP_BELOW_RECLAIM")return b.low<r.level&&b.close>r.level;
 if(r.rule=="CLOSE_ABOVE")return b.close>r.level;if(r.rule=="CLOSE_BELOW")return b.close<r.level;
 if(r.rule=="CROSS_ABOVE")return p.close<=r.level&&b.close>r.level;if(r.rule=="CROSS_BELOW")return p.close>=r.level&&b.close<r.level;
 if(r.rule=="CLOSE_IN_ZONE")return b.close>=r.low&&b.close<=r.high;return false;
}
#endif
