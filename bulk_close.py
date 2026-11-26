"""Single-use bulk close reviews; every close names an exact position ticket."""
import math
import secrets
import time

MAX_POSITIONS=50
# Only explicit broker rejections permit continuing. Busy, timeout, connection,
# generic processing errors and unknown future codes require manual verification.
KNOWN_REJECTIONS={10004,10006,10007,10013,10014,10015,10016,10017,10018,10019,10020,10021,10022,10024,10025,10026,10027,10029,10030,10032,10033,10034,10035,10036,10038,10040,10041,10042,10043,10044,10045,10046}

def identity(terminal):
    mt,account=terminal.connection(trading=True)
    info=mt.terminal_info()
    path=str(getattr(info,'data_path','')).replace('\\','/').casefold().rstrip('/')
    return mt,account,(str(account.login),account.server,account.trade_mode,path)

def snapshot(position):
    return dict(ticket=str(position.ticket),symbol=position.symbol,type=position.type,volume=float(position.volume),price_open=float(position.price_open))

def current_position(mt,ticket):
    rows=mt.positions_get(ticket=int(ticket))
    if rows is None:raise ValueError('Cannot read the position. Check MT5.')
    return next((p for p in rows if str(p.ticket)==str(ticket)),None)

def assert_identity(terminal,expected):
    mt,account,actual=identity(terminal)
    if actual!=expected:raise ValueError('Account or terminal changed. Review positions again.')
    return mt,account

def checked_request(terminal,expected,saved):
    mt,_=assert_identity(terminal,expected)
    position=current_position(mt,saved['ticket'])
    if position is None or snapshot(position)!=saved:raise ValueError('A reviewed position changed or is no longer open. Review again.')
    request,_=terminal.close_request(dict(position=saved['ticket']))
    if request.get('position')!=int(saved['ticket']) or request['symbol']!=saved['symbol'] or request['volume']!=saved['volume'] or request['type']!=(1 if saved['type']==0 else 0):raise ValueError('A reviewed position changed. Review again.')
    assert_identity(terminal,expected)
    return request

def preview(terminal,body):
    if not isinstance(body,dict) or body.get('scope') not in ('ALL','SYMBOL'):raise ValueError('Choose all positions or one symbol.')
    mt,account,key=identity(terminal)
    if (str(account.login),account.server)!=(str(body.get('expected_account')),body.get('expected_server')):raise ValueError('Account changed. Refresh and review again.')
    if body['scope']=='SYMBOL' and (not isinstance(body.get('symbol'),str) or not body['symbol']):raise ValueError('Choose a symbol.')
    positions=mt.positions_get()
    if positions is None:raise ValueError('Cannot read open positions. Check MT5.')
    positions=[p for p in positions if body['scope']=='ALL' or p.symbol==body['symbol']]
    if not positions:raise ValueError('No open positions in this selection.')
    if len(positions)>MAX_POSITIONS:raise ValueError('Review up to 50 positions at a time. Use Close this symbol for smaller groups.')
    saved=[];public=[]
    for position in sorted(positions,key=lambda p:(p.symbol,int(p.ticket))):
        item=snapshot(position)
        if item['type'] not in (0,1) or not all(math.isfinite(item[k]) and item[k]>0 for k in ('volume','price_open')) or not math.isfinite(position.profit):raise ValueError('Position details are unavailable. Refresh MT5.')
        request=checked_request(terminal,key,item)
        saved.append(item);public.append(dict(item,side='BUY' if item['type']==0 else 'SELL',profit=float(position.profit),closing_quote=request['price']))
    assert_identity(terminal,key)
    now=time.monotonic();terminal.bulk_close_previews={k:v for k,v in terminal.bulk_close_previews.items() if v['expires']>now}
    if len(terminal.bulk_close_previews)>=10:raise ValueError('Too many bulk reviews. Wait a minute.')
    token=secrets.token_urlsafe(24)
    terminal.bulk_close_previews[token]=dict(identity=key,positions=saved,expires=now+60)
    return dict(preview=token,expires_in=60,account=str(account.login),server=account.server,demo=account.trade_mode==mt.ACCOUNT_TRADE_MODE_DEMO,currency=account.currency,positions=public,lots=sum(p['volume'] for p in public),profit=sum(p['profit'] for p in public),scope=body['scope'],symbol=body.get('symbol') if body['scope']=='SYMBOL' else None)

def submit(terminal,body):
    if not isinstance(body,dict):raise ValueError('Invalid bulk close confirmation.')
    review=terminal.bulk_close_previews.pop(str(body.get('preview','')),None)
    if not review or review['expires']<=time.monotonic():raise ValueError('Bulk review expired or already used. Review positions again.')
    key=review['identity'];positions=review['positions']
    # All positions must still match before the first close is attempted.
    for saved in positions:checked_request(terminal,key,saved)
    results=[];halt=''
    for saved in positions:
        row=dict(ticket=saved['ticket'],symbol=saved['symbol'],status='not_sent',message='')
        if halt:row['message']=halt;results.append(row);continue
        try:mt,_=assert_identity(terminal,key)
        except Exception as error:
            halt='Connection or account changed; remaining closes were not sent.';row['message']=halt;results.append(row);continue
        try:
            current=current_position(mt,saved['ticket'])
            if current is None:row.update(status='already_closed',message='Position is no longer open; no close sent.');results.append(row);continue
            request=checked_request(terminal,key,saved)
        except Exception as error:row['message']=str(error);results.append(row);continue
        try:result=mt.order_send(request)
        except Exception:result=None
        if result is None:
            row.update(status='unknown',message='Execution outcome unknown. Check MT5; no retry.');halt='Previous close outcome is unknown; remaining closes were not sent.';results.append(row);continue
        row.update(retcode=result.retcode,message=str(result.comment))
        if result.retcode in KNOWN_REJECTIONS:row['status']='rejected';results.append(row);continue
        if result.retcode not in (10008,10009,10010):
            row.update(status='unknown',message=str(result.comment)+' Broker outcome requires verification in MT5; no retry.');halt='Previous broker status requires verification; remaining closes were not sent.';results.append(row);continue
        row['status']='submitted';row['remaining_volume']=None
        try:
            assert_identity(terminal,key)
            remaining=current_position(mt,saved['ticket'])
            row['remaining_volume']=float(remaining.volume) if remaining else 0
            row['status']='closed' if remaining is None else 'partial'
        except Exception:
            halt='Could not verify the account or remaining position; remaining closes were not sent.'
            row['message']+=' Accepted by broker; remaining volume could not be verified. Check MT5.'
        results.append(row)
    return dict(results=results,account=key[0],server=key[1],message='Each reviewed ticket was attempted at most once. No automatic retries. Pending orders and monitoring were not changed.')
