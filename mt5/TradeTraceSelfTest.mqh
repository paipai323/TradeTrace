#ifndef TT_SELFTEST_MQH
#define TT_SELFTEST_MQH
bool PivotCheck(TStructure &model,string rule,double expected,bool broken){TPivot p=model.Current(rule);return expected==0?!p.valid:p.valid&&MathAbs(p.price-expected)<1e-8&&p.broken==broken;}
bool RuleCheck(string rule,string mode,double pl,double ph,double pc,double bl,double bh,double bc,double level,double low,double high,bool above,bool below,bool expected,bool ea,bool eb){TRule r;r.rule=rule;r.mode=mode;r.level=level;r.low=low;r.high=high;TBar p,b;ZeroMemory(p);ZeroMemory(b);p.low=pl;p.high=ph;p.close=pc;b.low=bl;b.high=bh;b.close=bc;bool found=Matches(r,p,b,above,below);return found==expected&&above==ea&&below==eb;}
bool CoreSelfTest(){CJSON json;if(!json.Parse("{\"a\":[1,true,\"x\\n\"],\"b\":{\"c\":2}}"))return false;if(json.Num(json.Get(0,"b"),"c")!=2||json.Count(json.Get(0,"a"))!=3)return false;TStructure model;model.Reset(2);TBar bar;int code;
bar.time=1700000000;bar.open=100.057871;bar.high=101.873813;bar.low=98.250446;bar.close=100.171494;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 0 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 0 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 0 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 0 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 0 MS_DOWN failed");return false;}
bar.time=1700000300;bar.open=105.658160;bar.high=107.560957;bar.low=103.717437;bar.close=104.623179;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 1 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 1 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 1 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 1 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 1 MS_DOWN failed");return false;}
bar.time=1700000600;bar.open=108.509555;bar.high=109.581744;bar.low=107.692089;bar.close=108.086253;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 2 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 2 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 2 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 2 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 2 MS_DOWN failed");return false;}
bar.time=1700000900;bar.open=110.889926;bar.high=113.137754;bar.low=109.359869;bar.close=111.562637;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 3 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 3 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 3 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 3 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 3 MS_DOWN failed");return false;}
bar.time=1700001200;bar.open=111.117657;bar.high=111.702569;bar.low=109.918592;bar.close=111.067317;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 4 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 4 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 4 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 4 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 4 MS_DOWN failed");return false;}
bar.time=1700001500;bar.open=111.557183;bar.high=113.431308;bar.low=110.261721;bar.close=111.480426;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 5 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 5 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 5 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 5 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 5 MS_DOWN failed");return false;}
bar.time=1700001800;bar.open=108.996510;bar.high=109.692829;bar.low=107.815639;bar.close=108.307046;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 6 failed");return false;}
if(!PivotCheck(model,"BOS_UP",0.000000,false)){Print("Pivot case 6 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 6 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 6 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 6 MS_DOWN failed");return false;}
bar.time=1700002100;bar.open=106.378316;bar.high=107.711336;bar.low=105.533550;bar.close=106.522271;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 7 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,false)){Print("Pivot case 7 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 7 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 7 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 7 MS_DOWN failed");return false;}
bar.time=1700002400;bar.open=104.351772;bar.high=106.000630;bar.low=102.796883;bar.close=104.000866;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 8 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,false)){Print("Pivot case 8 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 8 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 8 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 8 MS_DOWN failed");return false;}
bar.time=1700002700;bar.open=104.493248;bar.high=105.252712;bar.low=104.170891;bar.close=104.619119;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 9 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,false)){Print("Pivot case 9 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",0.000000,false)){Print("Pivot case 9 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 9 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 9 MS_DOWN failed");return false;}
bar.time=1700003000;bar.open=104.669553;bar.high=107.522326;bar.low=103.799166;bar.close=105.918186;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 10 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,false)){Print("Pivot case 10 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 10 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 10 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 10 MS_DOWN failed");return false;}
bar.time=1700003300;bar.open=108.253377;bar.high=109.997641;bar.low=107.112657;bar.close=107.384161;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 11 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,false)){Print("Pivot case 11 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 11 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 11 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 11 MS_DOWN failed");return false;}
bar.time=1700003600;bar.open=111.722116;bar.high=113.099173;bar.low=110.744494;bar.close=112.201035;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 12 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,false)){Print("Pivot case 12 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 12 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 12 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 12 MS_DOWN failed");return false;}
bar.time=1700003900;bar.open=114.160388;bar.high=114.993457;bar.low=113.497655;bar.close=114.449136;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 13 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,true)){Print("Pivot case 13 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 13 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 13 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 13 MS_DOWN failed");return false;}
bar.time=1700004200;bar.open=116.915818;bar.high=117.675908;bar.low=115.819086;bar.close=117.377695;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 14 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,true)){Print("Pivot case 14 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 14 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 14 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 14 MS_DOWN failed");return false;}
bar.time=1700004500;bar.open=118.953851;bar.high=120.845967;bar.low=117.908024;bar.close=118.595965;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 15 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,true)){Print("Pivot case 15 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 15 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 15 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 15 MS_DOWN failed");return false;}
bar.time=1700004800;bar.open=118.653508;bar.high=120.920732;bar.low=116.718820;bar.close=119.379897;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 16 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,true)){Print("Pivot case 16 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 16 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 16 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 16 MS_DOWN failed");return false;}
bar.time=1700005100;bar.open=116.397850;bar.high=117.144326;bar.low=114.903061;bar.close=116.920636;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 17 failed");return false;}
if(!PivotCheck(model,"BOS_UP",113.431308,true)){Print("Pivot case 17 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 17 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 17 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 17 MS_DOWN failed");return false;}
bar.time=1700005400;bar.open=112.065197;bar.high=113.627490;bar.low=110.525352;bar.close=112.034665;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 18 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 18 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 18 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 18 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 18 MS_DOWN failed");return false;}
bar.time=1700005700;bar.open=107.715504;bar.high=108.387916;bar.low=105.840903;bar.close=107.758540;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 19 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 19 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 19 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 19 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 19 MS_DOWN failed");return false;}
bar.time=1700006000;bar.open=104.235879;bar.high=105.347237;bar.low=103.316565;bar.close=103.526301;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 20 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 20 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,false)){Print("Pivot case 20 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 20 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 20 MS_DOWN failed");return false;}
bar.time=1700006300;bar.open=100.650615;bar.high=103.062438;bar.low=98.920105;bar.close=101.114358;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 21 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 21 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,true)){Print("Pivot case 21 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 21 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 21 MS_DOWN failed");return false;}
bar.time=1700006600;bar.open=99.920494;bar.high=100.930216;bar.low=98.501488;bar.close=100.351641;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 22 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 22 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,true)){Print("Pivot case 22 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 22 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 22 MS_DOWN failed");return false;}
bar.time=1700006900;bar.open=101.185647;bar.high=103.057645;bar.low=97.529067;bar.close=99.501280;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 23 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 23 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,true)){Print("Pivot case 23 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 23 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 23 MS_DOWN failed");return false;}
bar.time=1700007200;bar.open=101.555182;bar.high=104.425511;bar.low=101.174383;bar.close=102.447123;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 24 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 24 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",102.796883,true)){Print("Pivot case 24 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 24 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 24 MS_DOWN failed");return false;}
bar.time=1700007500;bar.open=103.901245;bar.high=105.767569;bar.low=103.295846;bar.close=104.159257;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 25 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 25 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,false)){Print("Pivot case 25 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 25 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 25 MS_DOWN failed");return false;}
bar.time=1700007800;bar.open=106.278049;bar.high=108.007957;bar.low=104.686809;bar.close=106.182379;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 26 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 26 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,false)){Print("Pivot case 26 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 26 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 26 MS_DOWN failed");return false;}
bar.time=1700008100;bar.open=107.156349;bar.high=108.288481;bar.low=105.665295;bar.close=106.642570;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 27 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 27 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,false)){Print("Pivot case 27 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 27 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 27 MS_DOWN failed");return false;}
bar.time=1700008400;bar.open=105.262188;bar.high=106.411228;bar.low=104.417451;bar.close=105.373832;code=model.Push(bar);if(code!=0||model.bias!=0){Print("Core structure case 28 failed");return false;}
if(!PivotCheck(model,"BOS_UP",120.920732,false)){Print("Pivot case 28 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,false)){Print("Pivot case 28 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",0.000000,false)){Print("Pivot case 28 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",0.000000,false)){Print("Pivot case 28 MS_DOWN failed");return false;}
bar.time=1700008700;bar.open=102.026890;bar.high=104.427761;bar.low=101.345345;bar.close=102.532125;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 29 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 29 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,false)){Print("Pivot case 29 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 29 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,false)){Print("Pivot case 29 MS_DOWN failed");return false;}
bar.time=1700009000;bar.open=99.632415;bar.high=100.594006;bar.low=98.817801;bar.close=99.331830;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 30 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 30 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,false)){Print("Pivot case 30 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 30 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,false)){Print("Pivot case 30 MS_DOWN failed");return false;}
bar.time=1700009300;bar.open=94.724706;bar.high=95.567113;bar.low=93.353886;bar.close=94.876787;code=model.Push(bar);if(code!=-1||model.bias!=-1){Print("Core structure case 31 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 31 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,true)){Print("Pivot case 31 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 31 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 31 MS_DOWN failed");return false;}
bar.time=1700009600;bar.open=90.049420;bar.high=90.378090;bar.low=89.236157;bar.close=89.784159;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 32 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 32 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,true)){Print("Pivot case 32 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 32 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 32 MS_DOWN failed");return false;}
bar.time=1700009900;bar.open=86.695560;bar.high=88.071623;bar.low=85.888761;bar.close=86.522206;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 33 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 33 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,true)){Print("Pivot case 33 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 33 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 33 MS_DOWN failed");return false;}
bar.time=1700010200;bar.open=85.453171;bar.high=86.474612;bar.low=83.522645;bar.close=85.246816;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 34 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 34 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,true)){Print("Pivot case 34 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 34 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 34 MS_DOWN failed");return false;}
bar.time=1700010500;bar.open=84.656503;bar.high=86.207465;bar.low=82.716815;bar.close=85.118746;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 35 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 35 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,true)){Print("Pivot case 35 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 35 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 35 MS_DOWN failed");return false;}
bar.time=1700010800;bar.open=87.935155;bar.high=89.518001;bar.low=86.077204;bar.close=86.742400;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 36 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 36 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",97.529067,true)){Print("Pivot case 36 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 36 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 36 MS_DOWN failed");return false;}
bar.time=1700011100;bar.open=90.831787;bar.high=92.244115;bar.low=90.664751;bar.close=90.848924;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 37 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 37 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 37 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 37 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 37 MS_DOWN failed");return false;}
bar.time=1700011400;bar.open=92.810957;bar.high=93.869347;bar.low=92.373051;bar.close=92.542818;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 38 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 38 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 38 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 38 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 38 MS_DOWN failed");return false;}
bar.time=1700011700;bar.open=94.730187;bar.high=96.546750;bar.low=93.486951;bar.close=94.803579;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 39 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 39 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 39 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 39 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 39 MS_DOWN failed");return false;}
bar.time=1700012000;bar.open=97.377590;bar.high=98.711363;bar.low=95.668986;bar.close=97.531102;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 40 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 40 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 40 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 40 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 40 MS_DOWN failed");return false;}
bar.time=1700012300;bar.open=95.944702;bar.high=96.710697;bar.low=94.998254;bar.close=96.293123;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 41 failed");return false;}
if(!PivotCheck(model,"BOS_UP",108.288481,false)){Print("Pivot case 41 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 41 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",108.288481,false)){Print("Pivot case 41 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 41 MS_DOWN failed");return false;}
bar.time=1700012600;bar.open=93.294989;bar.high=95.955283;bar.low=91.310271;bar.close=94.026238;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 42 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 42 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 42 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 42 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 42 MS_DOWN failed");return false;}
bar.time=1700012900;bar.open=91.829905;bar.high=93.809566;bar.low=89.310083;bar.close=90.419203;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 43 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 43 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 43 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 43 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 43 MS_DOWN failed");return false;}
bar.time=1700013200;bar.open=88.954754;bar.high=90.527389;bar.low=87.721474;bar.close=88.418448;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 44 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 44 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 44 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 44 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 44 MS_DOWN failed");return false;}
bar.time=1700013500;bar.open=86.016751;bar.high=87.171265;bar.low=85.490582;bar.close=86.715366;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 45 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 45 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 45 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 45 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 45 MS_DOWN failed");return false;}
bar.time=1700013800;bar.open=85.976909;bar.high=88.380006;bar.low=85.456745;bar.close=86.985708;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 46 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 46 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 46 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 46 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 46 MS_DOWN failed");return false;}
bar.time=1700014100;bar.open=88.631392;bar.high=90.525992;bar.low=86.769161;bar.close=87.314008;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 47 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 47 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",82.716815,false)){Print("Pivot case 47 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 47 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 47 MS_DOWN failed");return false;}
bar.time=1700014400;bar.open=91.695945;bar.high=93.419357;bar.low=90.477558;bar.close=91.413039;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 48 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 48 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 48 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 48 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 48 MS_DOWN failed");return false;}
bar.time=1700014700;bar.open=95.591341;bar.high=98.183166;bar.low=94.985712;bar.close=96.976975;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 49 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,false)){Print("Pivot case 49 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 49 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,false)){Print("Pivot case 49 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",97.529067,true)){Print("Pivot case 49 MS_DOWN failed");return false;}
bar.time=1700015000;bar.open=101.586778;bar.high=103.465305;bar.low=99.980015;bar.close=101.951962;code=model.Push(bar);if(code!=2||model.bias!=1){Print("Core structure case 50 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,true)){Print("Pivot case 50 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 50 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 50 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 50 MS_DOWN failed");return false;}
bar.time=1700015300;bar.open=105.179386;bar.high=105.383601;bar.low=103.140576;bar.close=104.943799;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 51 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,true)){Print("Pivot case 51 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 51 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 51 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 51 MS_DOWN failed");return false;}
bar.time=1700015600;bar.open=107.909752;bar.high=109.807716;bar.low=107.596640;bar.close=108.181549;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 52 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,true)){Print("Pivot case 52 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 52 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 52 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 52 MS_DOWN failed");return false;}
bar.time=1700015900;bar.open=110.528315;bar.high=110.951917;bar.low=108.153489;bar.close=109.793750;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 53 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,true)){Print("Pivot case 53 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 53 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 53 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 53 MS_DOWN failed");return false;}
bar.time=1700016200;bar.open=109.536502;bar.high=110.562407;bar.low=106.874833;bar.close=108.324206;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 54 failed");return false;}
if(!PivotCheck(model,"BOS_UP",98.711363,true)){Print("Pivot case 54 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 54 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 54 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 54 MS_DOWN failed");return false;}
bar.time=1700016500;bar.open=107.040714;bar.high=108.893743;bar.low=106.672749;bar.close=107.166389;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 55 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,false)){Print("Pivot case 55 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 55 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 55 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 55 MS_DOWN failed");return false;}
bar.time=1700016800;bar.open=104.847657;bar.high=105.874688;bar.low=103.645872;bar.close=104.591421;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 56 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,false)){Print("Pivot case 56 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 56 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 56 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 56 MS_DOWN failed");return false;}
bar.time=1700017100;bar.open=103.170171;bar.high=103.506109;bar.low=101.273348;bar.close=102.808679;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 57 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,false)){Print("Pivot case 57 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 57 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 57 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 57 MS_DOWN failed");return false;}
bar.time=1700017400;bar.open=103.242110;bar.high=103.998535;bar.low=101.332680;bar.close=103.684961;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 58 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,false)){Print("Pivot case 58 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.456745,false)){Print("Pivot case 58 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 58 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",85.456745,false)){Print("Pivot case 58 MS_DOWN failed");return false;}
bar.time=1700017700;bar.open=104.528824;bar.high=106.201015;bar.low=104.064885;bar.close=104.304242;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 59 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,false)){Print("Pivot case 59 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 59 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 59 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 59 MS_DOWN failed");return false;}
bar.time=1700018000;bar.open=107.042670;bar.high=107.201838;bar.low=104.895390;bar.close=106.432118;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 60 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,false)){Print("Pivot case 60 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 60 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 60 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 60 MS_DOWN failed");return false;}
bar.time=1700018300;bar.open=109.720327;bar.high=111.752775;bar.low=108.013140;bar.close=111.128416;code=model.Push(bar);if(code!=1||model.bias!=1){Print("Core structure case 61 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,true)){Print("Pivot case 61 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 61 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 61 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 61 MS_DOWN failed");return false;}
bar.time=1700018600;bar.open=114.003454;bar.high=116.808629;bar.low=112.889969;bar.close=114.847039;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 62 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,true)){Print("Pivot case 62 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 62 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 62 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 62 MS_DOWN failed");return false;}
bar.time=1700018900;bar.open=118.831703;bar.high=120.055932;bar.low=117.766068;bar.close=118.623436;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 63 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,true)){Print("Pivot case 63 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 63 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 63 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 63 MS_DOWN failed");return false;}
bar.time=1700019200;bar.open=120.489981;bar.high=122.248968;bar.low=119.774569;bar.close=120.555619;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 64 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,true)){Print("Pivot case 64 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 64 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 64 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 64 MS_DOWN failed");return false;}
bar.time=1700019500;bar.open=121.886701;bar.high=124.230955;bar.low=120.176363;bar.close=122.365069;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 65 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,true)){Print("Pivot case 65 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 65 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 65 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 65 MS_DOWN failed");return false;}
bar.time=1700019800;bar.open=120.883766;bar.high=122.008496;bar.low=120.082621;bar.close=120.382943;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 66 failed");return false;}
if(!PivotCheck(model,"BOS_UP",110.951917,true)){Print("Pivot case 66 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 66 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 66 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 66 MS_DOWN failed");return false;}
bar.time=1700020100;bar.open=116.265430;bar.high=117.737163;bar.low=115.234629;bar.close=116.718036;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 67 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 67 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 67 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 67 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 67 MS_DOWN failed");return false;}
bar.time=1700020400;bar.open=112.334626;bar.high=114.247560;bar.low=111.486959;bar.close=113.474748;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 68 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 68 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 68 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 68 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 68 MS_DOWN failed");return false;}
bar.time=1700020700;bar.open=108.725586;bar.high=111.728394;bar.low=107.206216;bar.close=110.104231;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 69 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 69 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 69 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 69 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 69 MS_DOWN failed");return false;}
bar.time=1700021000;bar.open=105.913338;bar.high=107.828626;bar.low=104.454994;bar.close=105.728564;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 70 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 70 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 70 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 70 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 70 MS_DOWN failed");return false;}
bar.time=1700021300;bar.open=106.189730;bar.high=107.803151;bar.low=104.794328;bar.close=105.114785;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 71 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 71 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 71 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 71 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 71 MS_DOWN failed");return false;}
bar.time=1700021600;bar.open=104.711488;bar.high=107.292602;bar.low=103.933588;bar.close=105.917481;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 72 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 72 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 72 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 72 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 72 MS_DOWN failed");return false;}
bar.time=1700021900;bar.open=107.226968;bar.high=107.952596;bar.low=107.118524;bar.close=107.412411;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 73 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 73 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",101.273348,false)){Print("Pivot case 73 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 73 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",101.273348,false)){Print("Pivot case 73 MS_DOWN failed");return false;}
bar.time=1700022200;bar.open=109.394026;bar.high=111.320058;bar.low=108.550027;bar.close=109.003792;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 74 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 74 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,false)){Print("Pivot case 74 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 74 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,false)){Print("Pivot case 74 MS_DOWN failed");return false;}
bar.time=1700022500;bar.open=111.670102;bar.high=112.575829;bar.low=110.571532;bar.close=111.053718;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 75 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 75 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,false)){Print("Pivot case 75 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 75 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,false)){Print("Pivot case 75 MS_DOWN failed");return false;}
bar.time=1700022800;bar.open=112.199897;bar.high=114.753128;bar.low=110.842333;bar.close=113.236697;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 76 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 76 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,false)){Print("Pivot case 76 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 76 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,false)){Print("Pivot case 76 MS_DOWN failed");return false;}
bar.time=1700023100;bar.open=113.275865;bar.high=114.373333;bar.low=111.432471;bar.close=113.199958;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 77 failed");return false;}
if(!PivotCheck(model,"BOS_UP",124.230955,false)){Print("Pivot case 77 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,false)){Print("Pivot case 77 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 77 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,false)){Print("Pivot case 77 MS_DOWN failed");return false;}
bar.time=1700023400;bar.open=110.361866;bar.high=111.131708;bar.low=108.487335;bar.close=110.559959;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 78 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 78 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,false)){Print("Pivot case 78 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 78 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,false)){Print("Pivot case 78 MS_DOWN failed");return false;}
bar.time=1700023700;bar.open=106.547639;bar.high=106.649889;bar.low=104.610982;bar.close=105.405086;code=model.Push(bar);if(code!=0||model.bias!=1){Print("Core structure case 79 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 79 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,false)){Print("Pivot case 79 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",98.711363,true)){Print("Pivot case 79 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,false)){Print("Pivot case 79 MS_DOWN failed");return false;}
bar.time=1700024000;bar.open=101.701228;bar.high=102.516911;bar.low=99.522207;bar.close=101.053917;code=model.Push(bar);if(code!=-2||model.bias!=-1){Print("Core structure case 80 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 80 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,true)){Print("Pivot case 80 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 80 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 80 MS_DOWN failed");return false;}
bar.time=1700024300;bar.open=96.081300;bar.high=96.989775;bar.low=94.892959;bar.close=95.661536;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 81 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 81 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,true)){Print("Pivot case 81 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 81 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 81 MS_DOWN failed");return false;}
bar.time=1700024600;bar.open=92.930585;bar.high=94.648295;bar.low=89.865534;bar.close=91.835125;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 82 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 82 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,true)){Print("Pivot case 82 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 82 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 82 MS_DOWN failed");return false;}
bar.time=1700024900;bar.open=90.717675;bar.high=91.212839;bar.low=90.062518;bar.close=90.252479;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 83 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 83 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,true)){Print("Pivot case 83 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 83 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 83 MS_DOWN failed");return false;}
bar.time=1700025200;bar.open=90.033946;bar.high=91.254289;bar.low=88.370697;bar.close=90.567046;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 84 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 84 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,true)){Print("Pivot case 84 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 84 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 84 MS_DOWN failed");return false;}
bar.time=1700025500;bar.open=91.787976;bar.high=92.874515;bar.low=90.056936;bar.close=91.504896;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 85 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 85 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",103.933588,true)){Print("Pivot case 85 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 85 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 85 MS_DOWN failed");return false;}
bar.time=1700025800;bar.open=92.873121;bar.high=93.713194;bar.low=91.266092;bar.close=93.206953;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 86 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 86 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 86 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 86 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 86 MS_DOWN failed");return false;}
bar.time=1700026100;bar.open=95.438074;bar.high=98.091081;bar.low=94.915331;bar.close=96.605080;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 87 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 87 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 87 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 87 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 87 MS_DOWN failed");return false;}
bar.time=1700026400;bar.open=97.301323;bar.high=99.229342;bar.low=96.033403;bar.close=98.471456;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 88 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 88 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 88 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 88 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 88 MS_DOWN failed");return false;}
bar.time=1700026700;bar.open=99.801691;bar.high=100.182194;bar.low=97.438439;bar.close=98.635281;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 89 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 89 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 89 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 89 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 89 MS_DOWN failed");return false;}
bar.time=1700027000;bar.open=98.808842;bar.high=98.951272;bar.low=97.546584;bar.close=98.517492;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 90 failed");return false;}
if(!PivotCheck(model,"BOS_UP",114.753128,false)){Print("Pivot case 90 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 90 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",114.753128,false)){Print("Pivot case 90 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 90 MS_DOWN failed");return false;}
bar.time=1700027300;bar.open=96.512936;bar.high=97.715943;bar.low=95.775929;bar.close=97.092664;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 91 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 91 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 91 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 91 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 91 MS_DOWN failed");return false;}
bar.time=1700027600;bar.open=92.840679;bar.high=94.202085;bar.low=91.264825;bar.close=93.551504;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 92 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 92 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 92 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 92 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 92 MS_DOWN failed");return false;}
bar.time=1700027900;bar.open=89.869723;bar.high=90.300024;bar.low=88.116197;bar.close=90.006773;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 93 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 93 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,false)){Print("Pivot case 93 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 93 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 93 MS_DOWN failed");return false;}
bar.time=1700028200;bar.open=87.086839;bar.high=87.928456;bar.low=85.174766;bar.close=87.039564;code=model.Push(bar);if(code!=-1||model.bias!=-1){Print("Core structure case 94 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 94 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,true)){Print("Pivot case 94 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 94 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 94 MS_DOWN failed");return false;}
bar.time=1700028500;bar.open=86.844251;bar.high=88.796269;bar.low=85.758678;bar.close=86.545521;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 95 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 95 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",88.370697,true)){Print("Pivot case 95 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 95 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 95 MS_DOWN failed");return false;}
bar.time=1700028800;bar.open=87.665806;bar.high=89.231619;bar.low=85.417080;bar.close=87.194136;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 96 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 96 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.174766,false)){Print("Pivot case 96 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 96 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 96 MS_DOWN failed");return false;}
bar.time=1700029100;bar.open=88.652861;bar.high=89.018468;bar.low=86.455674;bar.close=88.347313;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 97 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 97 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.174766,false)){Print("Pivot case 97 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 97 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 97 MS_DOWN failed");return false;}
bar.time=1700029400;bar.open=93.297816;bar.high=94.646436;bar.low=90.665510;bar.close=92.290572;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 98 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 98 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.174766,false)){Print("Pivot case 98 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 98 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 98 MS_DOWN failed");return false;}
bar.time=1700029700;bar.open=97.376403;bar.high=98.486273;bar.low=96.298756;bar.close=97.911347;code=model.Push(bar);if(code!=0||model.bias!=-1){Print("Core structure case 99 failed");return false;}
if(!PivotCheck(model,"BOS_UP",100.182194,false)){Print("Pivot case 99 BOS_UP failed");return false;}
if(!PivotCheck(model,"BOS_DOWN",85.174766,false)){Print("Pivot case 99 BOS_DOWN failed");return false;}
if(!PivotCheck(model,"MS_UP",100.182194,false)){Print("Pivot case 99 MS_UP failed");return false;}
if(!PivotCheck(model,"MS_DOWN",103.933588,true)){Print("Pivot case 99 MS_DOWN failed");return false;}
if(!RuleCheck("ZONE_ENTER","LIVE",99,99,99,101,101,101,100,99,101,false,false,false,false,false)){Print("Rule ZONE_ENTER LIVE failed");return false;}
if(!RuleCheck("ZONE_ENTER","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule ZONE_ENTER LIVE failed");return false;}
if(!RuleCheck("ZONE_ENTER","LIVE",101,101,101,99,99,99,100,99,101,false,true,false,false,true)){Print("Rule ZONE_ENTER LIVE failed");return false;}
if(!RuleCheck("ZONE_ENTER","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule ZONE_ENTER LIVE failed");return false;}
if(!RuleCheck("ZONE_ENTER","CANDLE",98,100,99,99,102,101,100,99,101,false,false,false,false,false)){Print("Rule ZONE_ENTER CANDLE failed");return false;}
if(!RuleCheck("ZONE_ENTER","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule ZONE_ENTER CANDLE failed");return false;}
if(!RuleCheck("ZONE_ENTER","CANDLE",100,102,101,97,100,99,100,99,101,false,true,false,false,true)){Print("Rule ZONE_ENTER CANDLE failed");return false;}
if(!RuleCheck("ZONE_ENTER","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule ZONE_ENTER CANDLE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","LIVE",99,99,99,101,101,101,100,99,101,false,false,true,false,false)){Print("Rule ZONE_TOUCH LIVE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","LIVE",100,100,100,100,100,100,100,99,101,true,false,true,true,false)){Print("Rule ZONE_TOUCH LIVE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","LIVE",101,101,101,99,99,99,100,99,101,false,true,true,false,true)){Print("Rule ZONE_TOUCH LIVE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule ZONE_TOUCH LIVE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule ZONE_TOUCH CANDLE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","CANDLE",99,101,100,98,101,100,100,99,101,true,false,true,true,false)){Print("Rule ZONE_TOUCH CANDLE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","CANDLE",100,102,101,97,100,99,100,99,101,false,true,true,false,true)){Print("Rule ZONE_TOUCH CANDLE failed");return false;}
if(!RuleCheck("ZONE_TOUCH","CANDLE",101,103,102,96,99,98,100,99,101,false,false,true,false,false)){Print("Rule ZONE_TOUCH CANDLE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","LIVE",99,99,99,101,101,101,100,99,101,false,false,true,false,false)){Print("Rule CLOSE_IN_ZONE LIVE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","LIVE",100,100,100,100,100,100,100,99,101,true,false,true,true,false)){Print("Rule CLOSE_IN_ZONE LIVE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","LIVE",101,101,101,99,99,99,100,99,101,false,true,true,false,true)){Print("Rule CLOSE_IN_ZONE LIVE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule CLOSE_IN_ZONE LIVE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule CLOSE_IN_ZONE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","CANDLE",99,101,100,98,101,100,100,99,101,true,false,true,true,false)){Print("Rule CLOSE_IN_ZONE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","CANDLE",100,102,101,97,100,99,100,99,101,false,true,true,false,true)){Print("Rule CLOSE_IN_ZONE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_IN_ZONE","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule CLOSE_IN_ZONE CANDLE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","LIVE",99,99,99,101,101,101,100,99,101,false,false,true,false,false)){Print("Rule TRADED_ABOVE LIVE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule TRADED_ABOVE LIVE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","LIVE",101,101,101,99,99,99,100,99,101,false,true,false,false,true)){Print("Rule TRADED_ABOVE LIVE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule TRADED_ABOVE LIVE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule TRADED_ABOVE CANDLE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","CANDLE",99,101,100,98,101,100,100,99,101,true,false,true,true,false)){Print("Rule TRADED_ABOVE CANDLE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","CANDLE",100,102,101,97,100,99,100,99,101,false,true,false,false,true)){Print("Rule TRADED_ABOVE CANDLE failed");return false;}
if(!RuleCheck("TRADED_ABOVE","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule TRADED_ABOVE CANDLE failed");return false;}
if(!RuleCheck("TRADED_BELOW","LIVE",99,99,99,101,101,101,100,99,101,false,false,false,false,false)){Print("Rule TRADED_BELOW LIVE failed");return false;}
if(!RuleCheck("TRADED_BELOW","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule TRADED_BELOW LIVE failed");return false;}
if(!RuleCheck("TRADED_BELOW","LIVE",101,101,101,99,99,99,100,99,101,false,true,true,false,true)){Print("Rule TRADED_BELOW LIVE failed");return false;}
if(!RuleCheck("TRADED_BELOW","LIVE",102,102,102,98,98,98,100,99,101,false,false,true,false,false)){Print("Rule TRADED_BELOW LIVE failed");return false;}
if(!RuleCheck("TRADED_BELOW","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule TRADED_BELOW CANDLE failed");return false;}
if(!RuleCheck("TRADED_BELOW","CANDLE",99,101,100,98,101,100,100,99,101,true,false,true,true,false)){Print("Rule TRADED_BELOW CANDLE failed");return false;}
if(!RuleCheck("TRADED_BELOW","CANDLE",100,102,101,97,100,99,100,99,101,false,true,true,false,true)){Print("Rule TRADED_BELOW CANDLE failed");return false;}
if(!RuleCheck("TRADED_BELOW","CANDLE",101,103,102,96,99,98,100,99,101,false,false,true,false,false)){Print("Rule TRADED_BELOW CANDLE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","LIVE",99,99,99,101,101,101,100,99,101,false,false,false,true,false)){Print("Rule SWEEP_ABOVE_REJECT LIVE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule SWEEP_ABOVE_REJECT LIVE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","LIVE",101,101,101,99,99,99,100,99,101,false,true,false,false,true)){Print("Rule SWEEP_ABOVE_REJECT LIVE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule SWEEP_ABOVE_REJECT LIVE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","CANDLE",98,100,99,99,102,101,100,99,101,false,false,false,false,false)){Print("Rule SWEEP_ABOVE_REJECT CANDLE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule SWEEP_ABOVE_REJECT CANDLE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","CANDLE",100,102,101,97,100,99,100,99,101,false,true,false,false,true)){Print("Rule SWEEP_ABOVE_REJECT CANDLE failed");return false;}
if(!RuleCheck("SWEEP_ABOVE_REJECT","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule SWEEP_ABOVE_REJECT CANDLE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","LIVE",99,99,99,101,101,101,100,99,101,false,false,false,false,false)){Print("Rule SWEEP_BELOW_RECLAIM LIVE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule SWEEP_BELOW_RECLAIM LIVE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","LIVE",101,101,101,99,99,99,100,99,101,false,true,false,false,true)){Print("Rule SWEEP_BELOW_RECLAIM LIVE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,true)){Print("Rule SWEEP_BELOW_RECLAIM LIVE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule SWEEP_BELOW_RECLAIM CANDLE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule SWEEP_BELOW_RECLAIM CANDLE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","CANDLE",100,102,101,97,100,99,100,99,101,false,true,false,false,true)){Print("Rule SWEEP_BELOW_RECLAIM CANDLE failed");return false;}
if(!RuleCheck("SWEEP_BELOW_RECLAIM","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule SWEEP_BELOW_RECLAIM CANDLE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","LIVE",99,99,99,101,101,101,100,99,101,false,false,true,false,false)){Print("Rule CLOSE_ABOVE LIVE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule CLOSE_ABOVE LIVE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","LIVE",101,101,101,99,99,99,100,99,101,false,true,false,false,true)){Print("Rule CLOSE_ABOVE LIVE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule CLOSE_ABOVE LIVE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule CLOSE_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule CLOSE_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","CANDLE",100,102,101,97,100,99,100,99,101,false,true,false,false,true)){Print("Rule CLOSE_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_ABOVE","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule CLOSE_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","LIVE",99,99,99,101,101,101,100,99,101,false,false,false,false,false)){Print("Rule CLOSE_BELOW LIVE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule CLOSE_BELOW LIVE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","LIVE",101,101,101,99,99,99,100,99,101,false,true,true,false,true)){Print("Rule CLOSE_BELOW LIVE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","LIVE",102,102,102,98,98,98,100,99,101,false,false,true,false,false)){Print("Rule CLOSE_BELOW LIVE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","CANDLE",98,100,99,99,102,101,100,99,101,false,false,false,false,false)){Print("Rule CLOSE_BELOW CANDLE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule CLOSE_BELOW CANDLE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","CANDLE",100,102,101,97,100,99,100,99,101,false,true,true,false,true)){Print("Rule CLOSE_BELOW CANDLE failed");return false;}
if(!RuleCheck("CLOSE_BELOW","CANDLE",101,103,102,96,99,98,100,99,101,false,false,true,false,false)){Print("Rule CLOSE_BELOW CANDLE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","LIVE",99,99,99,101,101,101,100,99,101,false,false,true,false,false)){Print("Rule CROSS_ABOVE LIVE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule CROSS_ABOVE LIVE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","LIVE",101,101,101,99,99,99,100,99,101,false,true,false,false,true)){Print("Rule CROSS_ABOVE LIVE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","LIVE",102,102,102,98,98,98,100,99,101,false,false,false,false,false)){Print("Rule CROSS_ABOVE LIVE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","CANDLE",98,100,99,99,102,101,100,99,101,false,false,true,false,false)){Print("Rule CROSS_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule CROSS_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","CANDLE",100,102,101,97,100,99,100,99,101,false,true,false,false,true)){Print("Rule CROSS_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CROSS_ABOVE","CANDLE",101,103,102,96,99,98,100,99,101,false,false,false,false,false)){Print("Rule CROSS_ABOVE CANDLE failed");return false;}
if(!RuleCheck("CROSS_BELOW","LIVE",99,99,99,101,101,101,100,99,101,false,false,false,false,false)){Print("Rule CROSS_BELOW LIVE failed");return false;}
if(!RuleCheck("CROSS_BELOW","LIVE",100,100,100,100,100,100,100,99,101,true,false,false,true,false)){Print("Rule CROSS_BELOW LIVE failed");return false;}
if(!RuleCheck("CROSS_BELOW","LIVE",101,101,101,99,99,99,100,99,101,false,true,true,false,true)){Print("Rule CROSS_BELOW LIVE failed");return false;}
if(!RuleCheck("CROSS_BELOW","LIVE",102,102,102,98,98,98,100,99,101,false,false,true,false,false)){Print("Rule CROSS_BELOW LIVE failed");return false;}
if(!RuleCheck("CROSS_BELOW","CANDLE",98,100,99,99,102,101,100,99,101,false,false,false,false,false)){Print("Rule CROSS_BELOW CANDLE failed");return false;}
if(!RuleCheck("CROSS_BELOW","CANDLE",99,101,100,98,101,100,100,99,101,true,false,false,true,false)){Print("Rule CROSS_BELOW CANDLE failed");return false;}
if(!RuleCheck("CROSS_BELOW","CANDLE",100,102,101,97,100,99,100,99,101,false,true,true,false,true)){Print("Rule CROSS_BELOW CANDLE failed");return false;}
if(!RuleCheck("CROSS_BELOW","CANDLE",101,103,102,96,99,98,100,99,101,false,false,true,false,false)){Print("Rule CROSS_BELOW CANDLE failed");return false;}
return true;}
#endif