(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const token = document.querySelector('meta[name=replay-token]').content;
  const params = new URLSearchParams(location.search);
  const frames = ['M1','M2','M3','M4','M5','M6','M10','M12','M15','M20','M30','H1','H2','H3','H4','H6','H8','H12','D1','W1','MN1'];
  let session, chart, series, markers, timer, loading = false;
  let lines = [];
  const stamp = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const price = value => value.toFixed(session.data.digits);

  async function api(path, body) {
    const response = await fetch(path, {method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Replay-Token': token
    }, body: JSON.stringify(body)});
    const data = await response.json();
    if (!response.ok || data.error) throw Error(data.error || 'History request failed.');
    return data;
  }

  function pause() {
    clearInterval(timer);
    timer = null;
    el('play').textContent = 'Play';
  }

  function updateTrades() {
    lines.forEach(line => series.removePriceLine(line));
    lines = [];
    const pos = session.position;
    const active = pos || session.pending;
    if (active) {
      for (const [title, value, color] of [['Entry', pos?.entry, '#c6d8f0'], ['Stop', active.stop, '#eb887f'], ['Target', active.target, '#83d9c5']]) {
        if (value != null) lines.push(series.createPriceLine({price:value, title, color, lineWidth:1}));
      }
    }
    const points = [];
    const tbody = el('ledger').tBodies[0];
    tbody.replaceChildren();
    for (const trade of session.trades) {
      const row = tbody.insertRow();
      for (const text of [trade.side, stamp(trade.entered), price(trade.entry), price(trade.exit),
        price(trade.change), trade.r === null ? '—' : trade.r.toFixed(2), trade.reason]) row.insertCell().textContent = text;
      points.push(entryMarker(trade), {time:trade.exited, position:'aboveBar', color:'#e9b967', shape:'circle', text:'Exit'});
    }
    if (pos) points.push(entryMarker(pos));
    markers.setMarkers(points);
    el('empty').hidden = session.trades.length > 0;
    el('ledger').hidden = !el('empty').hidden;
  }

  function entryMarker(trade) {
    const long = trade.direction === 1;
    return {time:trade.entered, position:long ? 'belowBar' : 'aboveBar', color:long ? '#83d9c5' : '#eb887f',
      shape:long ? 'arrowUp' : 'arrowDown', text:trade.side};
  }

  function render() {
    const busy = loading || session.finished;
    const occupied = !!(session.pending || session.position);
    for (const id of ['long','short','stop','target']) el(id).disabled = busy || occupied;
    el('cancel').hidden = !session.pending;
    el('close').hidden = !session.position;
    el('close').disabled = el('cancel').disabled = el('restart').disabled = loading;
    el('play').disabled = el('step').disabled = busy;
    const position = session.position;
    el('position').textContent = (session.message ? session.message + ' ' : '') +
      (position ? position.side + ' from ' + price(position.entry) + ' · Open result ' +
        price((session.last.close - position.entry) * position.direction) : session.pending ? '' : 'Flat.');
    el('progress').textContent = (session.finished ? 'End of replay · ' : '') + session.index + ' / ' + session.data.candles.length + ' candles';
    el('clock').textContent = 'Last candle · ' + stamp(session.last.time) + ' UTC';
  }

  function begin(data) {
    pause();
    session = new PracticeSession(data);
    el('workspace').hidden = false;
    el('instrument').textContent = data.symbol + ' · ' + data.timeframe;
    if (chart) chart.remove();
    lines = [];
    const L = window.LightweightCharts;
    chart = L.createChart(el('chart'), {autoSize:true, layout:{background:{color:'#121d27'}, textColor:'#bfd0da'},
      grid:{vertLines:{color:'#20303b'},horzLines:{color:'#20303b'}},timeScale:{timeVisible:true,rightOffset:4}});
    series = chart.addSeries(L.CandlestickSeries, {upColor:'#71cdb4',downColor:'#eb887f',borderVisible:false,
      wickUpColor:'#71cdb4',wickDownColor:'#eb887f',priceFormat:{type:'price',precision:data.digits,minMove:10 ** -data.digits}});
    markers = L.createSeriesMarkers(series, []);
    series.setData(data.context);
    chart.timeScale().setVisibleLogicalRange({from:Math.max(-1,data.context.length-85),to:data.context.length+4});
    el('stop').value = el('target').value = '';
    el('notice').textContent = 'First practice candle opens ' + stamp(data.candles[0].time) + ' UTC.';
    updateTrades();
    render();
  }

  function advance() {
    if (loading || session.finished) return;
    const previous = session.position;
    const hadPending = !!session.pending;
    const bar = session.step();
    series.update(bar);
    chart.timeScale().scrollToPosition(4, false);
    if (previous !== session.position || hadPending) updateTrades();
    if (session.finished) pause();
    render();
  }

  function play() {
    pause();
    timer = setInterval(advance, Number(el('speed').value));
    el('play').textContent = 'Pause';
  }

  function mayReset() {
    pause();
    return !session || !(session.index || session.pending) || window.confirm('Reset this replay and clear its practice trades?');
  }

  el('setup').onsubmit = async event => {
    event.preventDefault();
    if (loading || !mayReset()) return;
    const start = Math.floor(new Date(el('start').value).getTime()/1000);
    if (!Number.isFinite(start) || start >= Date.now()/1000) {
      el('notice').textContent = 'Choose a start time in the past.';
      return;
    }
    loading = true;
    for (const id of ['load','symbol','frame','start']) el(id).disabled = true;
    if (session) render();
    el('notice').textContent = 'Loading MT5 history…';
    try {
      const data = await api('/api/practice/history', {symbol:el('symbol').value, timeframe:el('frame').value, start});
      begin(data);
    } catch (e) { el('notice').textContent = e.message; }
    finally {
      loading = false;
      for (const id of ['load','symbol','frame','start']) el(id).disabled = false;
      if (session) render();
    }
  };

  el('restart').onclick = () => { if (mayReset()) begin(session.data); };
  el('step').onclick = () => { pause(); advance(); };
  el('play').onclick = () => timer ? pause() : play();
  el('speed').onchange = () => { if (timer) play(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  for (const side of ['Long','Short']) el(side.toLowerCase()).onclick = () => {
    pause();
    try {
      const level = id => el(id).value === '' && !el(id).validity.badInput ? null : el(id).valueAsNumber;
      session.queue(side,level('stop'),level('target'));
    } catch (error) { session.message = error.message; }
    updateTrades();
    render();
  };
  el('cancel').onclick = () => { pause(); session.pending = null; session.message = 'Entry cancelled.'; updateTrades(); render(); };
  el('close').onclick = () => { pause(); session.exit(); updateTrades(); render(); };

  frames.forEach(frame => el('frame').add(new Option(frame,frame)));
  el('frame').value = frames.includes(params.get('timeframe')) ? params.get('timeframe') : 'M5';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate()-1);
  el('start').value = new Date(yesterday.getTime()-yesterday.getTimezoneOffset()*60000).toISOString().slice(0,16);
  el('zone').textContent = '(' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')';
  async function loadSymbols() {
    try {
      const {symbols, visible} = await api('/api/terminal/symbols', {});
      if (!symbols.length) throw Error('No broker symbols available.');
      symbols.forEach(symbol => el('symbol').add(new Option(symbol,symbol)));
      el('symbol').value = symbols.includes(params.get('symbol')) ? params.get('symbol') : visible[0] || symbols[0];
      el('load').disabled = false;
      el('notice').textContent = 'Choose a past session. The chart opens with earlier candles for context.';
    } catch (e) { el('notice').textContent = e.message + ' Connect MT5 in Terminal, then refresh this page.'; }
  }
  loadSymbols();
})();
