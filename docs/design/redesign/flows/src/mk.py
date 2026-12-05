# The mock kit: small drawn screens for the flow specs, built from the design system's pieces. Every helper returns
# HTML; a state argument draws that state for real (hover with a pointer, keyboard focus ring, pressed, disabled, busy).
def face(m,s='idle',w=18,cls=''): return f'<span class="fc {cls}" data-m="{m}" data-s="{s}" style="width:{w}px"></span>'
IC={'new':'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z"/>','srch':'<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>',
 'need':'<path d="M4 13h4l2 3h4l2-3h4M5 5h14l1 8v6H4v-6Z"/>','team':'<circle cx="9" cy="8" r="3"/><path d="M3 19c.5-3 3-5 6-5s5.5 2 6 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14c2.6 0 4.5 1.6 5 4"/>',
 'more':'<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
 'code':'<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>','plus':'<path d="M12 5v14M5 12h14"/>','up':'<path d="M12 19V5M6 11l6-6 6 6"/>','mic':'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
 'dots':'<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>','file':'<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4"/>','x':'<path d="M6 6l12 12M18 6 6 18"/>',
 'copy':'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>','redo':'<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
 'folder':'<path d="M3 6h6l2 2h10v11H3Z"/>','check':'<path d="m5 12 5 5 9-10"/>','wifi':'<path d="M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0M3 3l18 18"/>','bell':'<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4ZM10 20h4"/>',
 'lock':'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>','back':'<path d="m14 6-6 6 6 6"/>','menu':'<path d="M4 7h16M4 12h16M4 17h16"/>','gear':'<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
 'pause':'<path d="M8 5v14M16 5v14"/>','play':'<path d="M7 5v14l12-7Z"/>','link':'<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>','clock':'<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
 'warn':'<path d="M12 4 2.5 20h19ZM12 10v4M12 17v.5"/>','globe':'<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16"/>','img':'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="m4 16 4-4 4 4 3-3 5 5"/><circle cx="15" cy="9" r="1.5"/>',
 'term':'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 10 3 2-3 2M12 15h5"/>','branch':'<circle cx="7" cy="6" r="2"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="9" r="2"/><path d="M7 8v8M17 11c0 4-10 2-10 5"/>',
 'mac':'<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>','phone':'<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>','eye':'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
 'dl':'<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>','stop':'<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor"/>','spark':'<path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>','trash':'<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/>',
 'pin':'<path d="M9 4h6l-1 6 3 3H7l3-3ZM12 13v7"/>','edit':'<path d="M4 20h4L19 9l-4-4L4 16Z"/>','user':'<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.7-4 3.5-6 7-6s6.3 2 7 6"/>','key':'<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>','card':'<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>'}
def ic(n,cls=''): return f'<svg class="i {cls}" viewBox="0 0 24 24">{IC[n]}</svg>'
def st(s):  # state classes: h hover (draws the pointer), f keyboard focus, pr pressed, x disabled
    return ' '.join({'h':'s-h ptr','f':'s-f','pr':'s-p ptr','x':'s-x','on':'on','':''}[k] for k in s.split()) if s else ''
def btn(label,kind='',s='',busy=False,cls=''):
    return f'<span class="b {kind} {st(s)} {cls}">{"<i class=spin></i>" if busy else ""}{label}</span>'
def chip(t,kind='',s=''): return f'<span class="chip {kind} {st(s)}">{t}</span>'
def sb(on='',need=2,chats=None,live=0,hover=None,ws='บ้านขนมแดง',team=True,rowmenu=None):
    rows=[('new','new','New chat'),('man',None,'Manut'),('srch','srch','Search'),('need','need','Needs you'),('team','team','My team')]
    chats=chats if chats is not None else ['ตอบลูกค้าเรื่องเค้กวันเกิด','โพสต์คริสต์มาส','ตั้งราคาเค้ก 2 ปอนด์']
    h=f'<div class="ws"><i>ข</i><span class="el">{ws}</span></div>'
    for k,i,t in rows:
        icon=face('manut',w=13) if k=='man' else ic(i)
        extra=f'<span class="n">{need}</span>' if k=='need' and need else ''
        h+=f'<div class="r{" on" if on==k else ""}{" s-h ptr" if hover==k else ""}">{icon}<span class="el">{t}</span>{extra}</div>'
    if chats: h+='<div class="g">Today</div>'
    for n,c in enumerate(chats):
        k=f'c{n}'
        tail='<span class="d"></span>' if live==n+1 else ''
        if hover==k: tail=f'<span class="mo">{ic("dots")}</span>'
        h+=f'<div class="r{" on" if on==k else ""}{" s-h ptr" if hover==k else ""}"><span class="el">{c}</span>{tail}</div>'
    h+=f'<div class="ft"><div class="r{" on" if on=="more" else ""}{" s-h ptr" if hover=="more" else ""}">{ic("more")}More</div><div class="r{" on" if on=="code" else ""}">{ic("code")}Code</div><div class="r{" on" if on=="me" else ""}{" s-h ptr" if hover=="me" else ""}">{face("fronk",w=13)}Fronk</div></div>'
    return f'<div class="sb">{h}</div>'
def desk(main,on='',overlay='',h=None,**kw):
    return f'<div class="mk dk"{f" style=height:{h}px" if h else ""}>{sb(on,**kw)}<div class="mn">{main}</div>{overlay}</div>'
def solo(inner,h=None,cls=''): return f'<div class="mk so {cls}"{f" style=height:{h}px" if h else ""}>{inner}</div>'
def hd(t,right='',sub=''): return f'<div class="hd"><span class="el">{t}</span>{f"<small>{sub}</small>" if sub else ""}{f"<span class=sp>{right}</span>" if right else ""}</div>'
def col(*a,w=None): return f'<div class="cl"{f" style=max-width:{w}px" if w else ""}>'+''.join(a)+'</div>'
def you(t,note=''): return f'<div class="you">{t}</div>'+(f'<div class="ynote">{note}</div>' if note else '')
def arow(hover=None,cost='฿0.42',extra=''):
    return f'<div class="arow"><span class="{"s-h ptr" if hover=="copy" else ""}">{ic("copy")}Copy</span><span class="{"s-h ptr" if hover=="redo" else ""}">{ic("redo")}Regenerate</span><span>{cost}</span>{extra}</div>'
def ans(m,html,s='idle',row='',name=None):
    return f'<div class="ans">{face(m,s)}<div><b>{name or m.capitalize()}</b><div>{html}</div>{row}</div></div>'
def working(m,t,meta=''): return f'<div class="ans">{face(m,"work")}<div><b>{m.capitalize()}</b><div class="shim">{t}</div>{f"<div class=mt2>{meta}</div>" if meta else ""}</div></div>'
def filechip(t,bad=False,ring=False): return f'<div class="file{" bad" if bad else ""}">{"<i class=spin></i>" if ring else ic("file")}<span class="el">{t}</span>{"" if bad else ic("x","xs")}</div>'
def box(text='',ph='ถาม Manut ได้เลย',chips=(),files='',queued='',send='off',focus=False,note='',plus='',mic=True,dash=False,strip=''):
    snd={'off':f'<span class="snd s-x">{ic("up")}</span>','on':f'<span class="snd">{ic("up")}</span>','hover':f'<span class="snd ptr">{ic("up")}</span>','stop':f'<span class="snd">{ic("stop")}</span>','stophover':f'<span class="snd ptr">{ic("stop")}</span>','ring':'<span class="snd"><i class="spin"></i></span>','press':f'<span class="snd s-p ptr">{ic("up")}</span>'}[send]
    body=f'<div class="q">{text}{"<i class=caret></i>" if focus else ""}</div>' if text else f'<div class="q ph">{"<i class=caret></i>" if focus else ""}{ph}</div>'
    return (strip+f'<div class="bx{" foc" if focus else ""}{" dash" if dash else ""}">{files}{f"<div class=queued>{queued}</div>" if queued else ""}{body}<div class="bar"><span class="pl {st(plus)}">{ic("plus")}</span>{"".join(chips)}<span class="rt">{ic("mic","mc") if mic else ""}{snd}</span></div></div>'+(f'<div class="bnote">{note}</div>' if note else ''))
def strip(on='chat',s=''): return f'<div class="seg"><span class="{"on" if on=="chat" else ""}{" s-h ptr" if s=="chat" else ""}">Chat</span><span class="{"on" if on=="kit" else ""}{" s-h ptr" if s=="kit" else ""}">Make with Kit</span></div>'
def card(label,what,btns='',to='',tone='ask',sub='',cls=''):
    lab={'ask':'lab','done':'lab ok','quiet':'lab mu','plain':'lab mu','bad':'lab bd','info':'lab inf'}[tone]
    h='<div class="cd '+tone+' '+cls+'">'
    if label: h+='<span class="'+lab+'">'+label+'</span>'
    h+='<div class="wh">'+what+'</div>'
    if sub: h+='<div class="sub">'+sub+'</div>'
    if btns or to: h+='<div class="acts">'+btns+('<span class="to">'+to+'</span>' if to else '')+'</div>'
    return h+'</div>'
def menu(items,hover=None,style='',w=None):
    h=''
    for n,it in enumerate(items):
        if it=='-': h+='<hr>';continue
        red=it.startswith('!'); it=it.lstrip('!'); kb=''
        if '|' in it: it,kb=it.split('|'); kb=f'<kbd>{kb}</kbd>'
        h+=f'<div class="mi{" red" if red else ""}{" s-h ptr" if hover==n else ""}">{it}{kb}</div>'
    return f'<div class="mnu" style="{style}{f";width:{w}px" if w else ""}">{h}</div>'
def toast(t,act=''): return f'<div class="tst">{t}{f"<u>{act}</u>" if act else ""}</div>'
def bnr(kind,t,b=''): return '<div class="bn '+kind+'">'+t+('<span class="b sm">'+b+'</span>' if b else '')+'</div>'
def sk(*ws): return ''.join(f'<div class="sk" style="width:{w}%"></div>' for w in ws)
def empty(m,s,title,text,b='',w=44): return f'<div class="em">{face(m,s,w) if m else ""}<b>{title}</b><span>{text}</span>{b}</div>'
def li(left,right='',sub='',s='',lead=''): return f'<div class="li {st(s)}">{lead}<div class="lm"><span class="el">{left}</span>{f"<small>{sub}</small>" if sub else ""}</div>{f"<span class=lx>{right}</span>" if right else ""}</div>'
def lst(*a): return '<div class="lst">'+''.join(a)+'</div>'
def tile(m,s,name,role,status,kind='',hov=False): return f'<div class="tile{" s-h ptr" if hov else ""}">{face(m,s,34)}<b>{name}</b><span class="mu">{role}</span><span class="stt {kind}"><i></i>{status}</span></div>'
def tiles(*a,n=3): return f'<div class="tiles" style="grid-template-columns:repeat({n},minmax(0,1fr))">'+''.join(a)+'</div>'
def sw(on=True,s=''): return f'<span class="sw{" on" if on else ""} {st(s)}"></span>'
def setrow(name,val,sub='',s=''): return f'<div class="set {st(s)}"><span>{name}{f"<small>{sub}</small>" if sub else ""}</span><span class="v">{val}</span></div>'
def fld(label,val='',ph='',s='',help='',err=''):
    return f'<label class="fd">{f"<span>{label}</span>" if label else ""}<span class="fld {st(s)}{" s-e" if err else ""}">{val or f"<em>{ph}</em>"}{"<i class=caret></i>" if "f" in s.split() else ""}</span>{f"<small class=er>{err}</small>" if err else (f"<small>{help}</small>" if help else "")}</label>'
def scrim(inner): return f'<div class="scr">{inner}</div>'
def win(nav,on,body,title=''):
    n=''.join(f'<div class="g">{x[1:]}</div>' if x.startswith('#') else f'<div class="r{" on" if x==on else ""}">{x}</div>' for x in nav)
    return scrim(f'<div class="win"><div class="wn">{n}</div><div class="wb">{f"<b class=wt>{title or on}</b>" if title is not None else ""}{body}</div></div>')
def ask(inner,w=74): return scrim(f'<div class="dlg" style="width:{w}%">{inner}</div>')
def split(left,right): return f'<div class="spl"><div class="sl">{left}</div><div class="cv">{right}</div></div>'
def cvh(t,tag='',right=''): return f'<div class="cvh"><b class="el">{t}</b>{tag}{f"<span class=sp>{right}</span>" if right else ""}</div>'
def tag(t,k=''): return f'<span class="tg {k}">{"<i></i>" if k else ""}{t}</span>'
def bar(pct,k=''): return f'<div class="pb"><i class="{k}" style="width:{pct}%"></i></div>'
def phone(body,top='',sheet='',drawer='',pbox=None,dark=False,h=None,dim=False):
    pb=f'<div class="pbx">{pbox}<span class="rt">{ic("mic","mc")}<span class="snd">{ic("up")}</span></span></div>' if pbox is not None else ''
    return f'<div class="mk ph{" dk2" if dark else ""}"{f" style=height:{h}px" if h else ""}><div class="psc"><div class="pst"><span>14:20</span><span>●●●</span></div>{f"<div class=ptp>{top}</div>" if top else ""}<div class="pbd">{body}</div>{pb}{"<div class=pdim></div>" if (sheet or drawer or dim) else ""}{f"<div class=pdr>{drawer}</div>" if drawer else ""}{f"<div class=psh><div class=grab></div>{sheet}</div>" if sheet else ""}</div></div>'
def brw(u,inner,h=None): return f'<div class="mk bw"{f" style=height:{h}px" if h else ""}><div class="url"><i></i><i></i><i></i><span>{ic("lock","xs")}{u}</span></div><div class="pg">{inner}</div></div>'
def one(*a,w=260): return f'<div class="one" style="width:min({w}px,92%)"><div class="brd">{face("manut",w=16)}Manut AI</div>'+''.join(a)+'</div>'
def pair(*a): return '<div class="pr2">'+''.join(a)+'</div>'
def note(t): return f'<div class="nt2">{t}</div>'
def kbd(t): return f'<kbd class="kk">{t}</kbd>'
def tip(t,style=''): return f'<span class="tip" style="{style}">{t}</span>'
def srch(q,body,style=''): return f'<div class="srch" style="{style}"><div class="sq">{ic("srch")}{q}<i class="caret"></i></div>{body}</div>'
def sgroup(t): return f'<div class="sgp">{t}</div>'
def sit(t,right='',hov=False,lead=''): return f'<div class="sit{" s-h" if hov else ""}">{lead}<span class="el">{t}</span>{f"<small>{right}</small>" if right else ""}</div>'
def diff(*lines): return '<div class="df">'+''.join(f'<div class="{"a" if l.startswith("+") else "dl" if l.startswith("-") else ""}">{l}</div>' for l in lines)+'</div>'
def term(*lines): return '<div class="tm">'+'<br>'.join(lines)+'</div>'
def steps(*a): return '<div class="stp">'+''.join(f'<div class="{k}">{t}</div>' for k,t in a)+'</div>'
