"""Locally registered MT5 accounts allowed in the private Telegram picker."""
from pathlib import Path
import re
import secrets

from ea_bridge import atomic, read_json


def terminal_key(path):
    return str(path).replace('\\','/').casefold().rstrip('/')


class TelegramAccounts:
    def __init__(self,path):
        self.path=Path(path)
        self.rows={}
        if not self.path.exists():
            return
        try:
            rows=read_json(self.path,65536)['accounts']
            for token,row in list(rows.items())[:20]:
                if (re.fullmatch(r'[A-Za-z0-9_-]{8,24}',token) and
                        isinstance(row,dict) and isinstance(row.get('account'),str) and
                        row['account'].isascii() and row['account'].isdigit() and
                        isinstance(row.get('server'),str) and isinstance(row.get('terminal_data_path'),str) and
                        type(row.get('mode')) is int and row['mode'] in (0,1,2)):
                    self.rows[token]=row
        except Exception:
            pass

    def save(self,context,mode):
        row={key:context[key] for key in ('account','server','terminal_data_path')}
        row['mode']=int(mode)
        token=next((key for key,value in self.matching(context).items()
                    if (value['account'],value['server'])==(row['account'],row['server'])),None)
        if token is None and len(self.rows)>=20:
            raise ValueError('Remove a registered MT5 account before adding another.')
        token=token or secrets.token_urlsafe(9)
        rows=dict(self.rows)
        rows[token]=row
        atomic(self.path,dict(accounts=rows))
        self.rows=rows

    def remove(self,token,context):
        if not isinstance(token,str) or token not in self.matching(context):
            raise ValueError('This account is not registered for the connected terminal.')
        rows=dict(self.rows)
        del rows[token]
        atomic(self.path,dict(accounts=rows))
        self.rows=rows

    def matching(self,context):
        return {key:row for key,row in self.rows.items()
                if terminal_key(row['terminal_data_path'])==terminal_key(context.get('terminal_data_path',''))}

    def public(self,context):
        return [dict(id=key,account=row['account'],server=row['server'],mode=row['mode'])
                for key,row in self.matching(context).items()]
