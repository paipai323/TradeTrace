/* Global watchlist groups and flags. The flat symbol list stays compatible. */
((root)=>{
  'use strict';
  const MAX_SYMBOLS=200,MAX_GROUPS=200;
  const currencies=new Set(['AUD','CAD','CHF','EUR','GBP','JPY','NZD','USD','XAU','XAG','SGD','HKD','NOK','SEK','DKK','ZAR','MXN','TRY','CNH','CNY','PLN','CZK','HUF','THB']);
  function symbolKey(symbol){
    if(typeof symbol!=='string')return symbol;
    const match=/^([A-Z]{3})([A-Z]{3})(?:[._-]?(?:c|cent))?$/i.exec(symbol);
    return match&&currencies.has(match[1].toUpperCase())&&currencies.has(match[2].toUpperCase())?(match[1]+match[2]).toUpperCase():symbol;
  }
  function resolveSymbol(symbol,symbols,tradable=symbols){
    if(symbols.includes(symbol)&&tradable.includes(symbol))return symbol;
    const key=symbolKey(symbol);if(symbols.includes(key)&&tradable.includes(key))return key;
    const allowed=new Set(tradable),matches=symbols.filter(name=>allowed.has(name)&&symbolKey(name)===key);return matches.length===1?matches[0]:null;
  }
  const colors={red:'#ed6a79',orange:'#efa85e',yellow:'#e6ca66',green:'#70cda8',blue:'#78a7ff',purple:'#b596ed'};
  function recentAlerts(events,connection,now=Date.now()){
    if(!connection?.account||!connection?.server)return [];
    const seen=new Set();
    return (Array.isArray(events)?events:[]).filter(e=>e&&e.type==='detected'&&typeof e.symbol==='string'&&e.symbol&&/^(MN|M|H|D|W|S)[1-9][0-9]*$/.test(e.timeframe)&&['BULL','BEAR'].includes(e.direction)&&Number.isFinite(e.at)&&now-e.at>=-5000&&now-e.at<=86400000&&String(e.account)===String(connection.account)&&e.server===connection.server&&e.terminal_data_path===connection.terminal_data_path)
      .sort((a,b)=>b.at-a.at).filter(e=>{const key=JSON.stringify([e.symbol,e.timeframe,e.direction]);if(seen.has(key))return false;seen.add(key);return true;});
  }
  function alertAge(at,now=Date.now()){const minutes=Math.max(0,Math.floor((now-at)/60000));return minutes<1?'just now':minutes<60?minutes+'m ago':Math.floor(minutes/60)+'h ago';}
  const record=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  function normalize(state){
    state.watch=[...new Set((Array.isArray(state.watch)?state.watch:[]).filter(s=>typeof s==='string'&&s.length>0&&s.length<=128))].slice(0,MAX_SYMBOLS);
    const ids=new Set(),names=new Set();
    state.watchGroups=(Array.isArray(state.watchGroups)?state.watchGroups:[]).flatMap(value=>{
      const g=record(value),name=typeof g.name==='string'?g.name.trim().slice(0,40):'';
      if(typeof g.id!=='string'||!g.id||g.id.length>80||ids.has(g.id)||!name||names.has(name.toLowerCase()))return [];
      ids.add(g.id);names.add(name.toLowerCase());return [{id:g.id,name,collapsed:g.collapsed===true}];
    }).slice(0,MAX_GROUPS);
    const valid=new Set(state.watchGroups.map(g=>g.id)),membership=record(state.watchGroupBySymbol),flags=record(state.watchFlags);
    state.watchGroupBySymbol=Object.assign(Object.create(null),Object.fromEntries(state.watch.filter(s=>Object.hasOwn(membership,s)&&valid.has(membership[s])).map(s=>[s,membership[s]])));
    state.watchFlags=Object.assign(Object.create(null),Object.fromEntries(state.watch.filter(s=>Object.hasOwn(flags,s)&&Object.hasOwn(colors,flags[s])).map(s=>[s,flags[s]])));
    state.watchUngroupedCollapsed=state.watchUngroupedCollapsed===true;return state;
  }
  const group=(state,id)=>state.watchGroups.find(g=>g.id===id);
  function snapshot(source){
    const state=normalize(structuredClone(source));
    return Object.fromEntries(['watch','watchGroups','watchGroupBySymbol','watchFlags','watchUngroupedCollapsed'].map(key=>[key,state[key]]));
  }
  function shareAccounts(workspaces,shared){
    if(shared&&typeof shared==='object'&&!Array.isArray(shared))return snapshot(shared);
    const result=normalize({watch:[]}),names=new Map(),ids=new Set();
    for(const workspace of Object.values(workspaces||{})){
      const source=snapshot(workspace||{}),membership=new Map();
      for(const g of source.watchGroups){
        let target=names.get(g.name.toLowerCase());
        if(!target){let id=g.id,suffix=1;while(ids.has(id))id='shared-'+suffix++;target={...g,id};ids.add(id);names.set(g.name.toLowerCase(),target);result.watchGroups.push(target);}
        membership.set(g.id,target.id);
      }
      for(const symbol of source.watch){
        if(!result.watch.includes(symbol))result.watch.push(symbol);
        if(!Object.hasOwn(result.watchGroupBySymbol,symbol)&&Object.hasOwn(source.watchGroupBySymbol,symbol))result.watchGroupBySymbol[symbol]=membership.get(source.watchGroupBySymbol[symbol]);
        if(!Object.hasOwn(result.watchFlags,symbol)&&source.watchFlags[symbol])result.watchFlags[symbol]=source.watchFlags[symbol];
      }
    }
    return snapshot(result);
  }
  function exportWatchlist(source,id=null){
    const state=normalize(structuredClone(source));
    if(id!==null&&!group(state,id))throw Error('Group is unavailable.');
    const symbols=membership=>state.watch.filter(symbol=>(state.watchGroupBySymbol[symbol]||'')===membership).map(symbol=>({symbol,flag:state.watchFlags[symbol]||null}));
    return {format:'tradetrace-watchlist',version:1,groups:state.watchGroups.filter(g=>id===null||g.id===id).map(g=>({name:g.name,symbols:symbols(g.id)})),ungrouped:id===null?symbols(''):[]};
  }
  function groupName(state,name,id=''){
    const value=typeof name==='string'?name.trim():'';
    if(!value||value.length>40)throw Error('Use a group name between 1 and 40 characters.');
    if(state.watchGroups.some(g=>g.id!==id&&g.name.toLowerCase()===value.toLowerCase()))throw Error('A group with that name already exists.');
    return value;
  }
  function addGroup(state,name,id=root.crypto.randomUUID()){
    const value=groupName(state,name);
    if(state.watchGroups.length>=MAX_GROUPS)throw Error('Watchlist supports up to '+MAX_GROUPS+' groups.');
    if(!id||group(state,id))throw Error('Choose a unique group.');
    state.watchGroups.push({id,name:value,collapsed:false});return id;
  }
  function renameGroup(state,id,name){const g=group(state,id);if(!g)throw Error('Group is unavailable.');g.name=groupName(state,name,id);}
  function deleteGroup(state,id){state.watchGroups=state.watchGroups.filter(g=>g.id!==id);for(const symbol of state.watch)if(state.watchGroupBySymbol[symbol]===id)delete state.watchGroupBySymbol[symbol];}
  function moveGroup(state,id,before=''){
    const g=group(state,id);if(!g||id===before)return;
    state.watchGroups=state.watchGroups.filter(g=>g.id!==id);
    const index=state.watchGroups.findIndex(g=>g.id===before);state.watchGroups.splice(index<0?state.watchGroups.length:index,0,g);
  }
  function toggleGroup(state,id){if(id){const g=group(state,id);if(g)g.collapsed=!g.collapsed;}else state.watchUngroupedCollapsed=!state.watchUngroupedCollapsed;}
  function moveSymbol(state,symbol,id='',before=''){
    if(!state.watch.includes(symbol))return;
    if(id&&!group(state,id))throw Error('Group is unavailable.');
    if(before===symbol)return;
    if(id)Object.defineProperty(state.watchGroupBySymbol,symbol,{value:id,writable:true,enumerable:true,configurable:true});else delete state.watchGroupBySymbol[symbol];
    const list=state.watch.filter(s=>s!==symbol),target=before&&list.includes(before)&&(state.watchGroupBySymbol[before]||'')===id?list.indexOf(before):-1;
    let index=target;
    if(index<0){index=list.length;for(let i=list.length-1;i>=0;i--)if((state.watchGroupBySymbol[list[i]]||'')===id){index=i+1;break;}}
    list.splice(index,0,symbol);state.watch=list;
  }
  function shiftSymbol(state,symbol,delta){
    const id=state.watchGroupBySymbol[symbol]||'',list=state.watch.filter(s=>(state.watchGroupBySymbol[s]||'')===id),i=list.indexOf(symbol),to=i+delta;
    if(i<0||to<0||to>=list.length)return;
    moveSymbol(state,symbol,id,delta<0?list[to]:list[to+1]||'');
  }
  function setFlag(state,symbol,color){
    if(!state.watch.includes(symbol))return;
    if(!color){delete state.watchFlags[symbol];return;}
    if(!Object.hasOwn(colors,color))throw Error('Choose an available flag color.');
    Object.defineProperty(state.watchFlags,symbol,{value:color,writable:true,enumerable:true,configurable:true});
  }
  function removeSymbol(state,symbol){state.watch=state.watch.filter(s=>s!==symbol);delete state.watchGroupBySymbol[symbol];delete state.watchFlags[symbol];}

  const node=(tag,text='',className='')=>{const n=document.createElement(tag);n.textContent=text;if(className)n.className=className;return n;};
  const button=(text,label,action,className='')=>{const n=node('button',text,className);n.type='button';if(label)n.setAttribute('aria-label',label);n.onclick=action;return n;};
  class Watchlist{
    constructor(host,{getState,onChange,onSelect}){
      this.host=host;this.getState=getState;this.onChange=onChange;this.onSelect=onSelect;this.rows=new Map();this.groups=new Map();this.signature='';this.context=null;this.dragging=null;
      this.add=button('＋ Group','Add watchlist group',()=>this.editGroup(null),'terminal-watch-add-group');this.add.dataset.watchAddGroup='';this.add.disabled=true;
      this.exportButton=button('Export','Export watchlist groups',()=>this.download(),'terminal-watch-export');this.exportButton.disabled=true;
      const tools=node('div','','terminal-watch-tools');tools.append(this.exportButton,this.add);
      this.editor=node('form','','terminal-watch-editor');this.editor.hidden=true;
      this.input=node('input');this.input.maxLength=40;this.input.required=true;this.input.setAttribute('aria-label','Group name');this.input.placeholder='Group name';
      const save=node('button','Save group');save.type='submit';
      const cancel=button('Cancel','Cancel group edit',()=>{this.editor.hidden=true;this.add.focus();});
      this.editor.append(this.input,save,cancel);this.editor.onsubmit=event=>{event.preventDefault();if(this.commit(s=>this.editing===null?addGroup(s,this.input.value):renameGroup(s,this.editing,this.input.value))){this.editor.hidden=true;this.add.focus();}};
      this.message=node('p','','terminal-watch-message');this.message.setAttribute('role','status');this.message.hidden=true;
      this.list=node('div','','terminal-watch-groups');host.replaceChildren(tools,this.editor,this.message,this.list);
      this.menu=node('div','','terminal-watch-menu');this.menu.dataset.watchMenu='';this.menu.setAttribute('role','menu');this.menu.setAttribute('aria-label','Watchlist actions');this.menu.hidden=true;document.body.append(this.menu);
      document.addEventListener('pointerdown',event=>{if(!this.menu.hidden&&!this.menu.contains(event.target)&&!this.opener?.contains(event.target))this.closeMenu();});
      document.addEventListener('keydown',event=>{
        if(this.menu.hidden)return;
        if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();this.closeMenu(true);return;}
        if(!this.menu.contains(document.activeElement)||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        event.preventDefault();const items=[...this.menu.querySelectorAll('button:not(:disabled)')],index=items.indexOf(document.activeElement);
        items[event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
      },true);
      window.addEventListener('resize',()=>this.closeMenu());
      host.addEventListener('scroll',()=>this.closeMenu(),{passive:true});
    }
    state(){return normalize(this.getState());}
    download(id=null){
      try{
        const state=this.state(),data=exportWatchlist(state,id),name=id===null?'watchlist':group(state,id).name;
        const blob=new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
        link.href=url;link.download='tradetrace-'+name.replace(/[^a-z0-9_-]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,60)+'.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        this.message.textContent=id===null?'Watchlist groups exported.':'Group exported.';this.message.hidden=false;
      }catch(error){this.message.textContent=error.message;this.message.hidden=false;}
    }
    commit(action){
      try{action(this.state());this.message.hidden=true;this.onChange();this.render(this.context);return true;}
      catch(error){this.message.textContent=error.message;this.message.hidden=false;return false;}
    }
    editGroup(id){
      this.closeMenu();this.editing=id;this.input.value=id?group(this.state(),id)?.name||'':'';this.editor.hidden=false;this.message.hidden=true;this.input.focus();this.input.select();
    }
    closeMenu(focus=false){this.menu.hidden=true;if(focus&&this.opener?.isConnected)this.opener.focus();this.menuKey='';}
    focusSymbol(symbol,control='more'){
      const item=this.rows.get(symbol);if(!item)return;
      const target=item.row.closest('[hidden]')?this.groups.get(this.state().watchGroupBySymbol[symbol]||'')?.toggle:item[control];
      target?.focus({preventScroll:true});
    }
    openMenu(opener,key){
      if(!this.menu.hidden&&this.menuKey===key){this.closeMenu(true);return false;}
      this.opener=opener;this.menuKey=key;this.menu.replaceChildren();this.menu.hidden=false;return true;
    }
    item(label,action,disabled=false){
      const item=button(label,label,()=>{this.closeMenu();action();});item.disabled=disabled;item.setAttribute('role','menuitem');this.menu.append(item);return item;
    }
    positionMenu(){
      const box=this.opener.getBoundingClientRect();this.menu.style.left=Math.max(8,Math.min(innerWidth-this.menu.offsetWidth-8,box.left))+'px';
      this.menu.style.top=Math.max(8,Math.min(innerHeight-this.menu.offsetHeight-8,box.bottom+5))+'px';
      this.menu.querySelector('button:not(:disabled)')?.focus();
    }
    flagMenu(symbol,opener){
      if(!this.openMenu(opener,'flag:'+symbol))return;
      this.menu.append(node('strong',symbol+' flag'));
      for(const [color,value] of Object.entries(colors)){
        const name=color[0].toUpperCase()+color.slice(1),item=this.item(name+' flag',()=>{this.commit(s=>setFlag(s,symbol,color));this.focusSymbol(symbol,'flag');});
        const swatch=node('span','','terminal-watch-swatch');swatch.style.background=value;swatch.setAttribute('aria-hidden','true');item.prepend(swatch);
      }
      this.item('Clear flag',()=>{this.commit(s=>setFlag(s,symbol,''));this.focusSymbol(symbol,'flag');});this.positionMenu();
    }
    symbolMenu(symbol,opener){
      if(!this.openMenu(opener,'symbol:'+symbol))return;
      const s=this.state(),id=s.watchGroupBySymbol[symbol]||'',members=s.watch.filter(x=>(s.watchGroupBySymbol[x]||'')===id),index=members.indexOf(symbol);
      this.menu.append(node('strong',symbol));
      for(const g of [...s.watchGroups,{id:'',name:'Ungrouped'}])this.item('Move to '+g.name,()=>{this.commit(s=>moveSymbol(s,symbol,g.id));this.focusSymbol(symbol);},g.id===id);
      this.item('Move up',()=>{this.commit(s=>shiftSymbol(s,symbol,-1));this.focusSymbol(symbol);},index===0);
      this.item('Move down',()=>{this.commit(s=>shiftSymbol(s,symbol,1));this.focusSymbol(symbol);},index===members.length-1);
      this.item('Remove from watchlist',()=>{this.commit(s=>removeSymbol(s,symbol));this.add.focus();});this.positionMenu();
    }
    groupMenu(id,opener){
      if(!this.openMenu(opener,'group:'+id))return;
      const s=this.state(),index=s.watchGroups.findIndex(g=>g.id===id);this.menu.append(node('strong',group(s,id).name));
      this.item('Rename group',()=>this.editGroup(id));
      this.item('Export group',()=>this.download(id));
      this.item('Clear flags',()=>{
        this.commit(s=>{for(const symbol of s.watch)if(s.watchGroupBySymbol[symbol]===id)setFlag(s,symbol,'');});
        this.groups.get(id)?.menu?.focus({preventScroll:true});
      },!s.watch.some(symbol=>s.watchGroupBySymbol[symbol]===id&&s.watchFlags[symbol]));
      this.item('Move group up',()=>{this.commit(s=>moveGroup(s,id,s.watchGroups[index-1].id));this.groups.get(id)?.menu?.focus();},index===0);
      this.item('Move group down',()=>{this.commit(s=>moveGroup(s,id,s.watchGroups[index+2]?.id||''));this.groups.get(id)?.menu?.focus();},index===s.watchGroups.length-1);
      const next=s.watchGroups[index+1]?.id||s.watchGroups[index-1]?.id||'';
      this.item('Delete group',()=>{this.commit(s=>deleteGroup(s,id));this.groups.get(next)?.toggle.focus();});this.positionMenu();
    }
    startDrag(event,data){
      this.closeMenu();this.dragging={...data,scope:this.context.scope};event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',JSON.stringify(this.dragging));event.stopPropagation();
    }
    dragAllowed(type){return this.dragging?.scope===this.context.scope&&this.dragging.type===type;}
    finishDrag(){this.dragging=null;this.host.querySelectorAll('.watch-drop-target').forEach(n=>n.classList.remove('watch-drop-target'));}
    dropTarget(target,id,before=''){
      target.ondragover=event=>{if(!this.dragAllowed('symbol')&&!this.dragAllowed('group'))return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';target.classList.add('watch-drop-target');};
      target.ondragleave=event=>{if(!target.contains(event.relatedTarget))target.classList.remove('watch-drop-target');};
      target.ondrop=event=>{
        if(!this.dragging||this.dragging.scope!==this.context.scope)return;
        event.preventDefault();event.stopPropagation();const drag=this.dragging;this.finishDrag();
        this.commit(s=>drag.type==='symbol'?moveSymbol(s,drag.symbol,id,before):moveGroup(s,drag.id,id));
      };
    }
    render(context){
      if(!context)return;const s=this.state();
      if(this.context?.scope!==context.scope){this.closeMenu();this.editor.hidden=true;this.message.hidden=true;this.signature='';this.finishDrag();}
      this.context=context;this.add.disabled=context.scope==='offline';this.exportButton.disabled=context.scope==='offline';
      const signature=JSON.stringify([context.scope,s.watch,s.watchGroups,s.watchGroupBySymbol,s.watchUngroupedCollapsed]);
      if(signature!==this.signature){
        this.signature=signature;const scroll=this.host.scrollTop,active=document.activeElement;
        const focus=active?.dataset?{flag:active.dataset.watchFlag,more:active.dataset.watchMore,select:active.dataset.watchSelect,toggle:active.dataset.watchGroupToggle,group:active.dataset.watchGroupMenu}:{};
        this.rows.clear();this.groups.clear();const sections=[];
        for(const g of [...s.watchGroups,{id:'',name:'Ungrouped',collapsed:s.watchUngroupedCollapsed}]){
          const members=s.watch.filter(symbol=>(s.watchGroupBySymbol[symbol]||'')===g.id),section=node('section','','terminal-watch-group');section.dataset.watchGroup=g.id;
          const header=node('div','','terminal-watch-group-header'),toggle=button('','','','terminal-watch-group-toggle');
          toggle.dataset.watchGroupToggle=g.id;toggle.onclick=()=>this.commit(s=>toggleGroup(s,g.id));toggle.setAttribute('aria-label',(g.collapsed?'Expand':'Collapse')+' group '+g.name);toggle.setAttribute('aria-expanded',String(!g.collapsed));
          toggle.append(node('span',g.collapsed?'▸':'▾','terminal-watch-chevron'),node('span',g.name,'terminal-watch-group-name'),node('small',String(members.length)));
          header.append(toggle);let menu;
          if(g.id){menu=button('⋯','Actions for group '+g.name,()=>this.groupMenu(g.id,menu),'terminal-watch-group-more');menu.dataset.watchGroupMenu=g.id;menu.setAttribute('aria-haspopup','menu');header.append(menu);header.draggable=true;header.title='Drag to reorder group';header.ondragstart=event=>this.startDrag(event,{type:'group',id:g.id});header.ondragend=()=>this.finishDrag();}
          this.dropTarget(header,g.id);section.append(header);
          const body=node('div','','terminal-watch-group-body');body.hidden=g.collapsed;
          if(!members.length)body.append(node('p','Drag symbols here','terminal-watch-empty-group'));
          for(const symbol of members){
            const row=node('div','','terminal-watch-row');row.dataset.watchSymbol=symbol;row.draggable=true;row.title='Drag to reorder or move to another group';
            const flag=button('⚐','Flag '+symbol,()=>this.flagMenu(symbol,flag),'terminal-watch-flag');flag.dataset.watchFlag=symbol;flag.setAttribute('aria-haspopup','menu');
            const select=button('','Select '+symbol,()=>this.onSelect(symbol),'terminal-watch-symbol');select.dataset.watchSelect=symbol;const price=node('small','—'),alert=node('span','','terminal-watch-alert');alert.hidden=true;alert.dataset.watchAlert=symbol;price.dataset.watchPrice='';select.append(node('strong',symbol),price,alert);
            const more=button('⋯','Actions for '+symbol,()=>this.symbolMenu(symbol,more),'terminal-watch-more');more.dataset.watchMore=symbol;more.setAttribute('aria-haspopup','menu');
            row.append(flag,select,more);row.ondragstart=event=>this.startDrag(event,{type:'symbol',symbol});row.ondragend=()=>this.finishDrag();this.dropTarget(row,g.id,symbol);body.append(row);this.rows.set(symbol,{row,flag,select,more,price,alert});
          }
          this.dropTarget(body,g.id);section.append(body);sections.push(section);this.groups.set(g.id,{toggle,menu});
        }
        this.list.replaceChildren(...sections);this.host.scrollTop=scroll;
        if(focus.flag)this.rows.get(focus.flag)?.flag.focus({preventScroll:true});else if(focus.more)this.rows.get(focus.more)?.more.focus({preventScroll:true});else if(focus.select)this.rows.get(focus.select)?.select.focus({preventScroll:true});else if(focus.toggle!==undefined)this.groups.get(focus.toggle)?.toggle.focus({preventScroll:true});else if(focus.group)this.groups.get(focus.group)?.menu?.focus({preventScroll:true});
      }
      for(const [symbol,item] of this.rows){
        const actual=Array.isArray(context.symbols)?resolveSymbol(symbol,context.symbols,context.tradableSymbols||context.symbols):symbol,flag=s.watchFlags[symbol]||'',quote=context.quotes[actual];
        item.row.classList.toggle('active',actual===context.selected);item.select.setAttribute('aria-current',String(actual===context.selected));
        item.select.firstChild.textContent=actual||symbol;item.select.disabled=!actual;item.select.title=!actual?'Unavailable or ambiguous on this account’s broker; kept in your global watchlist.':actual===symbol?'Open '+symbol:'Open '+actual+' on this account (saved as '+symbol+').';
        item.flag.dataset.flag=flag;item.flag.textContent=flag?'⚑':'⚐';item.flag.style.color=colors[flag]||'';item.flag.title=flag?symbol+' · '+flag+' flag':'Flag '+symbol;item.flag.setAttribute('aria-label','Flag '+symbol+': '+(flag||'no flag'));
        item.price.textContent=!context.replay&&Number.isFinite(quote?.bid)?Number(quote.bid).toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:8}):'—';
        const recent=!context.replay&&context.recentAlerts?.find(e=>e.symbol===actual);
        item.alert.hidden=!recent;
        if(recent){item.alert.dataset.direction=recent.direction;item.alert.textContent=(recent.direction==='BULL'?'↑ ':'↓ ')+recent.timeframe+' · '+alertAge(recent.at);item.alert.title='No Wick · '+(recent.direction==='BULL'?'Bullish':'Bearish')+' · '+new Date(recent.at).toLocaleString();}
      }
    }
  }
  const api={MAX_SYMBOLS,MAX_GROUPS,symbolKey,resolveSymbol,colors,recentAlerts,alertAge,normalize,snapshot,shareAccounts,exportWatchlist,addGroup,renameGroup,deleteGroup,moveGroup,toggleGroup,moveSymbol,shiftSymbol,setFlag,removeSymbol,mount:(host,options)=>new Watchlist(host,options)};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TerminalWatchlist=api;
})(globalThis);
