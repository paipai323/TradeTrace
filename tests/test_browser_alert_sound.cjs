const assert=require('node:assert/strict');
const {NoWickBrowserSound,noWickSpeechText}=require('../static/no-wick-alerts.js');
assert.equal(typeof NoWickBrowserSound,'function');
assert.match(noWickSpeechText([{symbol:'XAUUSDc',timeframe:'M15',direction:'BULL'},{symbol:'EURUSDc',timeframe:'H1',direction:'BEAR'}]),/XAUUSDc.*Bullish.*15 minute.*EURUSDc.*Bearish.*1 hour/);

class AudioContext{
 constructor(){this.state='suspended';this.currentTime=0;this.destination={};this.tones=[];this.resumes=0;this.peaks=[];}
 resume(){this.resumes++;this.state='running';return Promise.resolve();}
 createGain(){const peaks=this.peaks;return {gain:{setValueAtTime(){},linearRampToValueAtTime(value){peaks.push(value);}},connect(){},disconnect(){}};}
 createOscillator(){const tone={frequency:{setValueAtTime(){}},connect(){},disconnect(){},start:()=>this.tones.push(tone),stop(){}};return tone;}
}
(async()=>{
 let now=1000000;const context=new AudioContext(),messages=[];
 const sound=new NoWickBrowserSound({createContext:()=>context,now:()=>now,onStatus:text=>messages.push(text)});
 const event=(candle,at=now)=>({type:'detected',symbol:'EURUSD',timeframe:'M5',direction:'BULL',candle,at});
 sound.consume('account',[event(1)]);assert.equal(context.tones.length,0,'initial history stays silent');
 await sound.enable();assert.equal(context.resumes,1);assert.equal(sound.consume('account',[event(1),event(2)]),true);assert.equal(context.tones.length,2);
 sound.consume('account',[event(1),event(2)]);assert.equal(context.tones.length,2,'repeated polls never repeat sound');
 sound.disable();sound.consume('account',[event(3)]);await sound.enable();sound.consume('account',[event(3)]);assert.equal(context.tones.length,2,'enabling does not replay muted history');
 sound.consume('other-account',[event(4)]);assert.equal(context.tones.length,2,'account change establishes a silent baseline');
 now+=180000;sound.consume('other-account',[event(4),event(5,now-150000)]);assert.equal(context.tones.length,2,'old events do not burst on wake');
 context.state='suspended';sound.consume('other-account',[event(6)]);assert.equal(context.tones.length,2);assert.match(messages.at(-1),/Test sound/);
 await sound.test();assert.equal(context.tones.length,4,'Test sound plays directly after user activation');
 sound.consume('other-account',[{type:'notification_requested',at:now,message:'Windows notification requested'}]);assert.equal(context.tones.length,4,'Windows delivery log is not a new candle signal');
 sound.disable();now+=1000;const missed=event(7);now+=1000;await sound.enable();sound.consume('other-account',[missed]);assert.equal(context.tones.length,4,'reenabling after polling stopped does not replay muted events');
 assert.ok(Math.max(...context.peaks)>=.7,'default chime must use a substantially louder output level');
 const levels=new AudioContext(),adjustable=new NoWickBrowserSound({createContext:()=>levels,volume:.25});await adjustable.test();assert.equal(Math.max(...levels.peaks),.25);adjustable.setVolume(2);levels.peaks=[];await adjustable.test();assert.equal(Math.max(...levels.peaks),1,'volume is capped to avoid digital clipping');adjustable.setVolume(-1);const before=levels.tones.length;assert.equal(await adjustable.test(),false);assert.equal(levels.tones.length,before,'zero volume does not schedule a silent chime');
 const spoken=[];let cancels=0;const speech={getVoices:()=>[],speak:utterance=>spoken.push(utterance),cancel:()=>cancels++};const talking=new NoWickBrowserSound({createContext:()=>new AudioContext(),now:()=>now,announce:true,speech,createUtterance:text=>({text})});talking.consume('account',[event(1)]);await talking.enable();talking.consume('account',[event(2)]);assert.match(spoken[0].text,/5 minute timeframe/);assert.equal(spoken[0].volume,.8);talking.consume('account',[event(2)]);assert.equal(spoken.length,1);talking.consume('account',[{...event(3),timeframe:'H1'}]);assert.equal(spoken.length,1,'voice must not overlap');spoken[0].onend();assert.equal(spoken.length,2);assert.match(spoken[1].text,/1 hour timeframe/);talking.consume('account',[{...event(4),symbol:'XAUUSDc',timeframe:'M15'},{...event(5),symbol:'EURUSDc',timeframe:'M15'}]);assert.equal(talking.pendingSpeech.length,2,'same timeframe on different symbols must retain both alerts');spoken[1].onend();assert.match(spoken.at(-1).text,/XAUUSDc.*EURUSDc/);talking.disable();assert.ok(cancels>0,'mute cancels queued speech');assert.match(noWickSpeechText([{timeframe:'MN1',direction:'BEAR'}]),/1 month timeframe/);assert.match(noWickSpeechText([{timeframe:'M15',direction:'BULL'},{timeframe:'H4',direction:'BEAR'}]),/15 minute.*4 hour/);
 const bad=new NoWickBrowserSound({createContext:()=>{throw Error('Audio unavailable');},onStatus:text=>messages.push(text)});assert.equal(await bad.test(),false);assert.match(messages.at(-1),/Audio unavailable/);
 console.log('Browser sound passed: user activation, new signals only, deduplication, account baselines, old-event suppression, mute and test playback.');
})().catch(error=>{console.error(error);process.exitCode=1;});
