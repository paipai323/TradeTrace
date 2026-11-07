#ifndef TT_JSON_MQH
#define TT_JSON_MQH
struct JT { int a,b,parent,next; string name,text,kind; };
class CJSON {
private:
 string src;int pos,used;JT t[];
 void Space(){while(pos<StringLen(src)&&StringGetCharacter(src,pos)<=32)pos++;}
 bool StringValue(string &value){
  value="";if(StringSubstr(src,pos,1)!="\"")return false;pos++;
  while(pos<StringLen(src)){
   ushort c=StringGetCharacter(src,pos++);if(c==34)return true;
   if(c==92){if(pos>=StringLen(src))return false;ushort e=StringGetCharacter(src,pos++);
    if(e==34||e==92||e==47)c=e;else if(e==110)c=10;else if(e==114)c=13;else if(e==116)c=9;else if(e==98)c=8;else if(e==102)c=12;
    else if(e==117){int n=0;for(int k=0;k<4;k++){if(pos>=StringLen(src))return false;ushort h=StringGetCharacter(src,pos++);int d=h>=48&&h<=57?h-48:h>=65&&h<=70?h-55:h>=97&&h<=102?h-87:-1;if(d<0)return false;n=n*16+d;}c=(ushort)n;}else return false;
   }else if(c<32)return false;
   value+=ShortToString(c);
  }return false;
 }
 int Value(int parent,string name,int depth){
  Space();if(depth>64||used>=32768||pos>=StringLen(src))return -1;
  int i=used++;ArrayResize(t,used);t[i].a=pos;t[i].parent=parent;t[i].name=name;t[i].text="";
  string c=StringSubstr(src,pos,1);
  if(c=="{"||c=="["){
   bool object=(c=="{");t[i].kind=object?"o":"a";pos++;Space();string end=object?"}":"]";
   if(StringSubstr(src,pos,1)!=end){while(true){string key="";if(object){Space();if(!StringValue(key))return -1;Space();if(StringSubstr(src,pos++,1)!=":")return -1;}if(Value(i,key,depth+1)<0)return -1;Space();string sep=StringSubstr(src,pos++,1);if(sep==end)break;if(sep!=",")return -1;}}else pos++;
  }else if(c=="\""){t[i].kind="s";string v;if(!StringValue(v))return -1;t[i].text=v;}
  else {int a=pos;while(pos<StringLen(src)&&StringFind(",]} \t\r\n",StringSubstr(src,pos,1))<0)pos++;string v=StringSubstr(src,a,pos-a);if(v=="true"||v=="false")t[i].kind="b";else if(v=="null")t[i].kind="z";else{if(StringLen(v)==0)return -1;for(int k=0;k<StringLen(v);k++)if(StringFind("0123456789.eE+-",StringSubstr(v,k,1))<0)return -1;t[i].kind="n";}t[i].text=v;}
  t[i].b=pos;t[i].next=used;return i;
 }
public:
 bool Parse(string value){src=value;pos=0;used=0;ArrayResize(t,0);if(Value(-1,"",0)!=0)return false;Space();return pos==StringLen(src);}
 int Get(int obj,string name){if(obj<0||obj>=used)return -1;for(int i=obj+1;i<t[obj].next;i=t[i].next)if(t[i].parent==obj&&t[i].name==name)return i;return -1;}
 int At(int obj,int n){if(obj<0||obj>=used)return -1;int k=0;for(int i=obj+1;i<t[obj].next;i=t[i].next){if(k++==n)return i;}return -1;}
 int Count(int obj){if(obj<0||obj>=used)return 0;int n=0;for(int i=obj+1;i<t[obj].next;i=t[i].next)n++;return n;}
 string Text(int i,string fallback=""){return i>=0&&i<used?t[i].text:fallback;}
 string Str(int o,string key,string fallback=""){return Text(Get(o,key),fallback);}
 double Num(int o,string key,double fallback=0){int i=Get(o,key);if(i<0)return fallback;double v=StringToDouble(t[i].text);return MathIsValidNumber(v)?v:fallback;}
 bool Bool(int o,string key,bool fallback=false){int i=Get(o,key);return i<0?fallback:t[i].kind=="b"&&t[i].text=="true";}
 string Raw(int i,string fallback="null"){return i>=0&&i<used?StringSubstr(src,t[i].a,t[i].b-t[i].a):fallback;}
};
string JQ(string value){string s="\"";for(int i=0;i<StringLen(value);i++){ushort c=StringGetCharacter(value,i);if(c==34)s+="\\\"";else if(c==92)s+="\\\\";else if(c==10)s+="\\n";else if(c==13)s+="\\r";else if(c==9)s+="\\t";else if(c<32)s+=StringFormat("\\u%04X",c);else s+=ShortToString(c);}return s+"\"";}
string JN(double v){return MathIsValidNumber(v)?DoubleToString(v,10):"null";}
string JB(bool v){return v?"true":"false";}
#endif
