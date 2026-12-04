# Generates the flow-spec pages from the area data files. Each feature is a dict; see F() for the fields.
import html, json, os, re, importlib.util, sys
HERE=os.path.dirname(os.path.abspath(__file__))
# Pages are written beside this folder (docs/design/redesign/flows), or to FLOWS_OUT when it is set.
OUT=os.path.join(os.environ.get("FLOWS_OUT",os.path.dirname(HERE)),"")
os.makedirs(OUT,exist_ok=True)
sys.path.insert(0,HERE)
URLS=json.load(open(os.path.join(HERE,'urls.json'))) if os.path.exists(os.path.join(HERE,'urls.json')) else {}
P='https://claude.ai/artifact/CkF2JdHUnSVbtMm17txgGr'; C='https://claude.ai/artifact/PJTTnvjCs8UyQq9AApE2qr'
FIRST='https://claude.ai/artifact/7vt5b57FwrvwPsgfNEEZnv'; DS='https://claude.ai/artifact/HhsqzZB5VLyzJpXABa2jD4'
PAGES=[('index','Flow specs','All features, end to end'),('states','States and controls','Every control and every state pattern'),
 ('chat','Chat and the box','Start, send, answer, stop, search'),('approvals','Approvals','Ask, answer, settle once, everywhere'),
 ('team','Team, people and jobs','Members, helpers, jobs, pause'),('more','More pages','Artifacts, Customize, Activity, Automations'),
 ('code','Code room','Owner view, developer view, lanes'),('machines','Machines and phone','Machines, pairing, remote files'),
 ('account','Account and Settings','Sign-up, workspace, Settings, budget'),('weblinks','Web links and console','Links from email or LINE, operator console'),
 ('words','Thai word list','The words every screen uses')]
def url(k): return URLS.get(k,'#'+k)
def e(s): return html.escape(s,quote=False)
def md(s):
    s=e(s)
    s=re.sub(r'\*\*(.+?)\*\*',r'<b>\1</b>',s)
    s=re.sub(r'`(.+?)`',r'<code>\1</code>',s)
    s=re.sub(r'\b(P\d+[a-c]?)\b',lambda m:f'<a href="{P}">{m.group(1)}</a>',s)
    s=re.sub(r'\b(C\d+)\b',lambda m:f'<a href="{C}#{m.group(1)}">{m.group(1)}</a>',s)
    return s
CSS=open(os.path.join(HERE,'style.css')).read()
JS=open(os.path.join(HERE,'faces.js')).read()
def page(key,title,sub,body,toc=''):
    nav=''.join(f'<a href="{url(k)}"{" class=on" if k==key else ""}>{t}</a>' for k,t,_ in PAGES)
    tt={'index':'Manut flow specs'}.get(key,{'states':'Manut states and controls','words':'Manut Thai word list'}.get(key,[x for x in PAGES if x[0]==key][0][1]+' flows'))
    return f'''<title>{e(tt)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=IBM+Plex+Sans+Thai:wght@400;500;600&display=swap" rel="stylesheet">
<style>{CSS}</style>
<header class="band hd0"><div class="wrap"><p class="meta">Manut AI redesign · flow specs · 4 Dec 2026 · design only, for approval · <a href="{FIRST}">chat-first page</a> · <a href="{P}">platform screens</a> · <a href="{C}">every feature, every state</a> · <a href="{DS}">design system</a></p>
<nav class="pages">{nav}</nav><h1>{e(title)}</h1><p class="lede">{md(sub)}</p>{toc}</div></header>
<main class="band"><div class="wrap">{body}</div></main>
<script>{JS}</script>'''
SL=['empty','loading','error','offline','denied','partial','success']
SLN={'empty':'Empty','loading':'Loading','error':'Error','offline':'Offline','denied':'No permission','partial':'Partial','success':'Success'}
def feature(f):
    h=[f'<article class="ft" id="{f["id"]}"><div class="fh"><h2>{e(f["title"])}</h2><div class="tags"><span class="tg2">{e(f["area"])}</span>'+(''.join(f'<span class="tg2 mu">{e(r)}</span>' for r in f.get('refs','').split()) )+'</div></div>']
    if f.get('why'): h.append(f'<p class="why">{md(f["why"])}</p>')
    if f.get('screens'): h.append(f'<p class="meta">Drawn on: {md(f["screens"])}</p>')
    h.append('<div class="two"><div><h4>Ways in</h4><ul>'+''.join(f'<li>{md(x)}</li>' for x in f['entry'])+'</ul></div>')
    h.append('<div><h4>Done when</h4><p>'+md(f.get('done',''))+'</p></div></div>')
    h.append('<h4>Step by step</h4><ol class="steps">')
    for s in f['steps']:
        name,see,do,then=s[:4]; copy=s[4] if len(s)>4 else ''; mock=s[5] if len(s)>5 else ''
        txt=f'<div class="sg"><div><span>You see</span>{md(see)}</div><div><span>You do</span>{md(do)}</div><div><span>Then</span>{md(then)}</div>'+(f'<div class="copy"><span>Words</span>{md(copy)}</div>' if copy and mock else '')+'</div>'
        if mock: h.append(f'<li class="wm"><b>{md(name)}</b><div>{mock}</div>{txt}</li>')
        else: h.append(f'<li><b>{md(name)}</b>{txt}'+(f'<div class="copy"><span>Words</span>{md(copy)}</div>' if copy else '')+'</li>')
    h.append('</ol><h4>States</h4><div class="stg">')
    for k in SL:
        v=f['states'].get(k,'—')
        h.append(f'<div class="st-{k}{" na" if v=="—" else ""}"><span>{SLN[k]}</span>{md(v)}</div>')
    h.append('</div>')
    if f.get('shots'): h.append('<h4>More states, drawn</h4><div class="shots">'+''.join(f'<figure>{m}<figcaption><b>{md(t)}</b>{md(c)}</figcaption></figure>' for t,c,m in f['shots'])+'</div>')
    h.append('<div class="two"><div><h4>Edge cases</h4><ul>'+''.join(f'<li>{md(x)}</li>' for x in f['edges'])+'</ul></div>')
    h.append(f'<div><h4>Keyboard and screen reader</h4><p>{md(f["kb"])}</p><h4>Desktop and phone</h4><p>{md(f["resp"])}</p></div></div></article>')
    return ''.join(h)
def load(name):
    spec=importlib.util.spec_from_file_location(name,os.path.join(HERE,f'{name}.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def area(key):
    m=load(key); fs=m.FEATURES
    toc='<nav class="toc">'+''.join(f'<a href="#{f["id"]}">{e(f["title"])}</a>' for f in fs)+'</nav>'
    body=(getattr(m,'INTRO','') )+''.join(feature(f) for f in fs)+getattr(m,'EXTRA','')
    t=[x for x in PAGES if x[0]==key][0]
    open(OUT+key+'.html','w').write(page(key,t[1],getattr(m,'SUB',t[2]),body,toc))
    return fs
if __name__=='__main__':
    for k in sys.argv[1:]: print(k,len(area(k)),'features')
