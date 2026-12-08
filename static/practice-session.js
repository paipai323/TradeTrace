'use strict';

class PracticeSession {
  constructor(data) {
    this.data = data;
    this.index = 0;
    this.pending = null;
    this.position = null;
    this.trades = [];
    this.message = '';
    this.history = [];
  }

  get last() {
    return this.index>0 ? this.data.candles[this.index - 1] : this.data.context.at(this.index-1);
  }

  get canPrevious(){return this.history.length>0||this.data.context.length+this.index>1;}

  get finished() {
    return this.index >= this.data.candles.length;
  }

  queue(side, stop, target) {
    if (this.finished || this.pending || this.position) throw Error('Finish the current trade first.');
    if (!['Long', 'Short'].includes(side)) throw Error('Choose a trade direction.');
    const direction = side === 'Long' ? 1 : -1;
    const reference = this.last.close;
    if (stop !== null && (!Number.isFinite(stop) || direction * (reference - stop) <= 0))
      throw Error('Place the stop on the loss side of the last close.');
    if (target !== null && (!Number.isFinite(target) || direction * (target - reference) <= 0))
      throw Error('Place the target on the profit side of the last close.');
    this.pending = {side, direction, stop, target};
    this.message = side + ' queued for the next candle open.';
  }

  step() {
    if (this.finished) return;
    this.history.push({index:this.index,pending:this.pending&&{...this.pending},position:this.position&&{...this.position},trades:this.trades.length,message:this.message});
    const bar = this.index<0?this.data.context.at(this.index++):this.data.candles[this.index++];
    this.message = '';
    if (this.pending) {
      const {direction, stop, target} = this.pending;
      if ((stop !== null && (bar.open - stop) * direction <= 0) ||
          (target !== null && (target - bar.open) * direction <= 0)) {
        this.message = 'Entry cancelled. The opening price crossed a planned level.';
      } else {
        this.position = {...this.pending, entry: bar.open, entered: bar.time};
      }
      this.pending = null;
    }
    if (!this.position) return bar;
    const {direction, stop, target} = this.position;
    const adverse = direction === 1 ? bar.low : bar.high;
    const favorable = direction === 1 ? bar.high : bar.low;
    if (stop !== null && (bar.open - stop) * direction <= 0) this.exit(bar.open, 'Stop at open');
    else if (target !== null && (bar.open - target) * direction >= 0) this.exit(bar.open, 'Target at open');
    else if (stop !== null && (adverse - stop) * direction <= 0) this.exit(stop, 'Stop');
    else if (target !== null && (favorable - target) * direction >= 0) this.exit(target, 'Target');
    return bar;
  }

  previous() {
    const snapshot=this.history.pop();
    if(!snapshot){
      if(!this.canPrevious)return;
      this.index--;this.pending=null;this.position=null;this.trades=[];this.message='';
      return this.last;
    }
    this.index=snapshot.index;
    this.pending=snapshot.pending;
    this.position=snapshot.position;
    this.trades.length=snapshot.trades;
    this.message=snapshot.message;
    return this.last;
  }

  exit(price = this.last.close, reason = 'Manual close') {
    if (!this.position) return;
    const trade = this.position;
    const change = (price - trade.entry) * trade.direction;
    const r = trade.stop === null ? null : change / Math.abs(trade.entry - trade.stop);
    this.trades.push({...trade, exit: price, exited: this.last.time, reason, change, r});
    this.position = null;
    this.message = reason + '. Trade recorded.';
  }
}

if (typeof module !== 'undefined') module.exports = PracticeSession;
