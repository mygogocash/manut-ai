from mk import *
SUB="The Code room is where things get built: an order form, a shop page, a small tool. A shop owner sees one lane with one button and plain words. A developer can switch to the full view: lanes, editor, diff, terminals, preview. Both are the same work underneath."
def code(main,**kw): return desk(main,on='code',**kw)
VIEW=lambda on,s='': '<div class="seg"><span class="'+('on' if on=='owner' else '')+(' s-h ptr' if s=='owner' else '')+'">Simple</span><span class="'+('on' if on=='dev' else '')+(' s-h ptr' if s=='dev' else '')+'">Developer</span></div>'
def lane(title,who,stat,k='',b='',sub='',s=''): return f'<div class="tile {st(s)}" style="gap:4px"><div style="display:flex;gap:5px;align-items:center">{face(who,"work" if k=="work" else "ask" if k=="wait" else "idle",18)}<b class="el" style="flex:1">{title}</b></div><span class="stt {k}"><i></i>{stat}</span>{f"<span class=mu>{sub}</span>" if sub else ""}{f"<div class=acts>{b}</div>" if b else ""}</div>'
PREV='<div style="border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--card);font-size:11px"><b>สั่งเค้ก บ้านขนมแดง</b><div class="fld" style="margin-top:4px"><em>ชื่อ</em></div><div class="fld" style="margin-top:4px"><em>เบอร์โทร</em></div><span class="b p" style="margin-top:5px">สั่งเลย</span></div>'
def dev(mid,right='',tabsr='Diff',**kw):
    files=lst(li('order-form','',lead=ic('folder')),li('  index.html','M'),li('  form.ts','M',s='on'),li('  style.css',''))
    return code('<div class="spl" style="grid-template-columns:86px minmax(0,1fr)"><div class="sl" style="padding:5px">'+files+'</div><div class="cv">'+cvh('form.ts',tag('Kit is editing','work'),right)+mid+'</div></div>',**kw)
def tabs_(on): return "<span class=seg>"+"".join(f"<span class={chr(39)}{'on' if n==on else ''}{chr(39)}>{n}</span>" for n in ("Diff","Editor","Commit","Terminal","Preview"))+"</span>"
FEATURES=[
dict(id="code-view",title="Choose your view",area="Code",refs="#342 #350",screens="P19, C24",
 why="The same room for two kinds of people. Simple is the default; Developer is one click and is remembered per person.",
 entry=["Sidebar Code","“Make with Kit” above the box","A build card in a chat"],
 done="You are looking at the lanes in the view that suits you.",
 steps=[
  ("Open Code","The Simple view: what is being built, as cards in plain words, with one button each.","Look.","—","กำลังทำ / Building · รอคุณดู / Ready for you · ออนไลน์แล้ว / Live",code(hd('Code',right=VIEW('owner'))+col(tiles(lane('Order form','kit','Building · 3 of 5','work',sub='Adding the phone field'),lane('Shop page','kit','Ready for you','wait',btn('Look at it','p')),n=2)))),
  ("Switch to Developer","The switch is top right. Hover fills it.","Click Developer, or ⌘⇧D.","The lanes gain branch names, checks and file counts; the editor and terminals appear when you open a lane.","มุมมองง่าย / Simple · นักพัฒนา / Developer",code(hd('Code',right=VIEW('dev','dev'))+col(lst(li('order-form','<span class="stt work"><i></i>running</span>',sub=ic('branch','xs')+' kit/order-form · 4 files · checks 5/6',lead=face('kit','work',15)),li('shop-page','<span class="stt wait"><i></i>needs review</span>',sub=ic('branch','xs')+' kit/shop-page · 9 files · checks 6/6',lead=face('kit','ask',15)))))),
 ],
 states=dict(empty="“Nothing is being built. Ask Kit for an order form, a shop page or a price list.” with three starters.",loading="Two skeleton cards.",error="“Couldn't load the Code room. Kit keeps working.”",offline="Cards as of the last sync; buttons that need the server are disabled.",denied="Helpers don't see Code unless you allow it.",success="Lanes shown."),
 shots=[("Empty","Three starters.",code(hd('Code',right=VIEW('owner'))+empty('kit','idle','Nothing is being built','Ask Kit for something.',btn('An order form')+btn('A shop page')))),
  ("Loading","Card-shaped skeletons.",code(hd('Code')+col(tiles('<div class="tile">'+sk(60,40,30)+'</div>','<div class="tile">'+sk(50,45,30)+'</div>',n=2)))),
  ("No machine","Building needs a machine; says which and why.",code(hd('Code')+col(bnr('warn','Kit builds on your Mac, and it’s asleep. Work will start when it wakes.','Use the cloud instead'))))],
 edges=["The view choice is per person, not per shop.","In Simple view nothing ever shows a file path, a branch or a log.","A developer's helper account can be given Developer view only."],
 kb="The switch is a two-option radio group. Each lane card reads “Order form, building, 3 of 5”.",
 resp="Phone: Simple view only; Developer view says “Open on a computer”."),

dict(id="owner-lane",title="The owner's lane: one button",area="Code",refs="#350 #369",screens="P19, C24",
 why="A shop owner should never need to understand a build. The card always has exactly one next thing to press.",
 entry=["A lane card in Simple view","The build card in the chat that asked for it"],
 done="The thing is live, and the card says where.",
 steps=[
  ("Building","Progress in words and a thin bar. The face is working.","Nothing. You can leave.","A notification when it's ready.","กำลังทำ · 3 จาก 5 / Building · 3 of 5",code(hd('Order form',right=VIEW('owner'))+col('<div style="display:flex;gap:6px;align-items:center">'+face('kit','work',26)+'<div><b>Kit is building your order form</b><div class="mu">Adding the phone field · 3 of 5</div></div></div>',bar(60),'<span class="mu">You can close this. Kit will tell you when it’s ready.</span>'))),
  ("Ready for you","A preview you can click through, and one button: Looks good.","Try the preview. Looks good, or tell Kit what to change.","—","ดูแล้วโอเค / Looks good · อยากแก้ตรงนี้ / Change something",code(split(ans('kit','เสร็จแล้ว ลองกดดูได้เลย','ask')+box(ph='บอก Kit ว่าอยากแก้อะไร'),cvh('Order form',tag('Preview'),btn('Looks good','p','h'))+PREV))),
  ("Put it online","Looks good opens an approval: it names the address the page will be on.","Put it online.","Published; the card turns to Live with the link.","เอาขึ้นออนไลน์ที่ baandang.co/order",code(hd('Order form')+col(card('Publish · from Kit','Put the order form online at <b>baandang.co/order</b>',btn('Put it online','p')+btn('Not now','g'),sub='Anyone with the link can open it.')),need=3)),
  ("Live","The address, Copy link, and Change something.","Copy the link.","—","ออนไลน์แล้ว · คัดลอกลิงก์ / Live · Copy link",code(hd('Order form')+col(card('Live · 15:02','<u>baandang.co/order</u>',btn('Copy link')+btn('Change something','g'),tone='done')),overlay='<div class="tst abs">Link copied</div>')),
 ],
 states=dict(empty="—",loading="The bar moves only with real steps; it never fakes progress.",error="“Kit hit a problem and is fixing it.” If Kit can't: “Kit needs you: the address baandang.co isn't connected.” with one button.",offline="“Offline. Kit keeps building.”",denied="Helpers can look at previews but not publish.",partial="Published but the address isn't pointing yet: “Live in about 10 minutes” with the temporary link.",success="Live card."),
 shots=[("Kit is fixing it","A failed check is Kit's problem first.",code(hd('Order form')+col('<div style="display:flex;gap:6px;align-items:center">'+face('kit','work',26)+'<div><b>Kit hit a problem and is fixing it</b><div class="mu">The form didn’t pass its own test. Try 2 of 3.</div></div></div>',bar(70,'warn')))),
  ("Kit needs you","Only when it truly can't go on.",solo(card('Kit needs you','The address baandang.co isn’t connected yet.',btn('Connect the address','p')+btn('Use a free address'),tone='bad'),cls='top')),
  ("Not pointing yet","Honest about the wait.",solo(card('Live in about 10 minutes','Until then: <u>order-baandang.manut.app</u>',btn('Copy link'),tone='info'),cls='top')),
  ("Phone","The same card; the preview opens full screen.",phone(card('Ready for you','Order form',btn('Look at it','p'),tone='ask'),top=ic('menu')+'<span class="el">Code</span>'))],
 edges=["There is never more than one primary button on a lane card.","Change something after Live makes a new draft; the live page stays as is until you publish again.","Taking a page offline is in the card's ⋯ menu and is a removal ask.","Publishing to a paid address asks for the spend first, separately."],
 kb="The lane's state changes are announced: “Order form is ready for you”. The preview is a frame with a title.",
 resp="Phone: full flow works, one card at a time."),

dict(id="checks-fail",title="When checks fail",area="Code",refs="#369 #381",screens="C24",
 why="Checks are how the room knows something works. A failure is shown at the level you asked for: a sentence for owners, the failing lines for developers.",
 entry=["A lane turns “Needs a look”","A notification"],
 done="Checks pass, or you decided to stop.",
 steps=[
  ("Owner view","One sentence and what Kit is doing about it.","Wait, or Stop.","After 3 tries Kit asks you.","Kit เจอปัญหา กำลังแก้อยู่ ครั้งที่ 2 จาก 3",code(hd('Order form',right=VIEW('owner'))+col(card('Kit is fixing a problem','The phone field accepted letters. Try 2 of 3.',btn('Stop','g'),tone='info')))),
  ("Developer view","The check list: passed ones folded, the failed one open with its lines.","Open the file, or tell Kit.","—","",dev(lst(li('typecheck','<span style="color:var(--ok)">passed</span>'),li('unit · form.test.ts','<span style="color:var(--bad)">1 failed</span>',s='on'))+term('✕ rejects letters in phone','  expected false, got true','  form.ts:42'),right=btn('Ask Kit to fix','p'))),
  ("After three tries","Kit stops and says what it tried.","Pick: try another way, or leave it.","—","ลองแล้ว 3 รอบยังไม่ผ่าน / Tried 3 times",code(hd('Order form')+col(card('Kit needs you','Tried 3 times. The phone check still fails on numbers that start with +66.',btn('Allow +66 numbers','p')+btn('Thai numbers only')+btn('Stop','g'),tone='bad')),need=3)),
 ],
 states=dict(loading="Checks running: a ring per check, in order.",error="The check runner itself failed: “Couldn't run the checks” (different from a check failing).",offline="Results from the last run, with its time.",partial="Some passed, some failed: counts, failed first.",success="All green, folded to one line: “6 checks passed”."),
 shots=[("All passed","One line.",solo(lst(li('6 checks passed','<span style="color:var(--ok)">✓</span>')),cls='top')),
  ("Running","In order, a ring on the current one.",solo(lst(li('typecheck','<span style="color:var(--ok)">passed</span>'),li('unit','<i class="spin"></i>'),li('browser','waiting')),cls='top')),
  ("Couldn't run","The runner's own failure.",solo(bnr('bad','Couldn’t run the checks: the machine ran out of disk.','Free space'),cls='top'))],
 edges=["A check is never skipped or switched off to get to green; the design has no button for it.","Publishing is disabled while any check fails, with the reason on the button's tooltip.","Flaky check: a pass on retry is marked “passed on retry”."],
 kb="The check list is a list with pass or fail read first. Failing lines are a code region with a label.",
 resp="Phone: owner sentence only."),

dict(id="editor-diff",title="Editor, diff and the commit suggestion",area="Code",refs="#345 #386 #394",screens="P20, P21",
 why="A developer can read exactly what changed, edit it, and commit with a message already written.",
 entry=["A lane in Developer view","A file link in Kit's answer"],
 done="The change is committed to the lane's branch.",
 steps=[
  ("Read the diff","Files on the left with M, A, D marks; the diff on the right, added lines green, removed red, with + and − as well as colour.","Click a file; hover a line to comment.","—","",dev(diff(' const phone = input.value','-if (phone.length > 8) ok()','+if (/^0\\d{8,9}$/.test(phone)) ok()',' else warn()'),right=tabs_('Diff'))),
  ("Edit","The editor tab: the same file, editable, with Kit's in-progress lines marked.","Type. ⌘S saves.","If Kit is editing the same lines, yours win and Kit is told.","",dev(diff(' const phone = input.value','+if (/^(0|\\+66)\\d{8,9}$/.test(phone)) ok()<i class="caret"></i>',' else warn()'),right=tabs_('Editor'))),
  ("Commit","A message is suggested from the diff; the file list has checkboxes.","Edit the message, Commit.","Committed to the lane's branch; checks start.","ข้อความ commit ที่แนะนำ / Suggested message",dev(fld('Message','Accept +66 phone numbers in the order form',s='f')+lst(li('☑ form.ts','+1 −1'),li('☑ form.test.ts','+6'))+'<div class="acts">'+btn('Commit','p','h')+btn('Discard…','g')+'</div>',right=tabs_('Commit'))),
 ],
 states=dict(empty="“No changes yet.”",loading="The diff loads file by file; big files show “Large file. Show it?”.",error="“Couldn't save form.ts: it changed on the machine.” with Compare.",offline="Read-only with the last synced diff.",denied="Simple-view people never see this.",partial="Some files staged: the commit names the count.",success="“Committed · a1b2c3d” toast."),
 shots=[("Line hover","A comment button appears on the hovered line.",solo(diff(' const phone = input.value','+if (/^0\\d{8,9}$/.test(phone)) ok()  <u>Comment</u>',' else warn()'),cls='top')),
  ("Changed on the machine","A conflict offers Compare, never a silent overwrite.",solo(bnr('bad','Couldn’t save form.ts: it changed on the machine.','Compare'),cls='top')),
  ("Large file","Asked, not dumped.",solo(card('','bundle.js is 1.8 MB.',btn('Show it anyway'),tone='plain'),cls='top'))],
 edges=["Commit is disabled with an empty message.","Discard is a removal ask naming the number of files.","Binary files show “Binary file changed” and sizes.","The suggested message never mentions a model or a tool."],
 kb="The file tree is a tree; the diff is read line by line with “added” or “removed” spoken. ⌘Enter commits.",
 resp="Desktop only; a phone shows the diff read-only."),

dict(id="terminals-preview",title="Terminals and preview",area="Code",refs="#345 #408",screens="P21, P22",
 why="Developers get a real terminal on the lane's machine and a live preview of what's being built.",
 entry=["Developer view › a lane › Terminal or Preview tab","⌃` for the terminal"],
 done="You ran what you needed and saw the result.",
 steps=[
  ("Open a terminal","A tab per terminal, named by what runs in it. Kit's own terminals are marked.","Type. ⌘T opens another.","—","",dev(term('$ pnpm test form','  ✓ accepts 0812345678','  ✓ accepts +66812345678','  2 passed','$ <i class="caret"></i>'),right=tabs_('Terminal'))),
  ("Kit asks in the terminal","When Kit's command needs an answer, it becomes an approval card over the terminal, not a prompt you could miss.","Answer the card.","The command continues.","",dev(term('$ pnpm add zod')+card('Question · from Kit','Add the package “zod” (free, MIT)?',btn('Add it','p')+btn('No','g'),tone='info'),right=tabs_('Terminal'))),
  ("Preview","The page running, with a width switch and Open in browser.","Click through it.","It reloads on save.","",dev(PREV,right=tabs_('Preview'))),
 ],
 states=dict(empty="“No terminal open.” with New terminal.",loading="“Starting the preview…” with a ring, up to 20s.",error="“The preview stopped: port 3000 is in use.” with Use another port.",offline="The terminal shows “Disconnected. Reconnecting…” and keeps its scrollback.",denied="Terminals are owner and developer only.",partial="—",success="Running."),
 shots=[("Disconnected","Scrollback kept; it reconnects by itself.",solo(term('$ pnpm dev','  ready on :3000','— Disconnected. Reconnecting… —'),cls='top')),
  ("Preview stopped","Reason and one fix.",solo(bnr('bad','The preview stopped: port 3000 is in use.','Use another port'),cls='top'))],
 edges=["Secrets typed in a terminal are never stored in the scrollback sync.","Closing a terminal with a running command asks once.","Over 5,000 lines the top is trimmed and says so."],
 kb="The terminal is a single focus stop; ⌃⇧` leaves it. Preview is a titled frame.",
 resp="Desktop only."),

dict(id="sessions",title="Sessions, kept folders and other Macs",area="Code",refs="#412 #423 #439",screens="P22, C25",
 why="Work continues where it was left: on this Mac tomorrow, or on another Mac today.",
 entry=["Developer view › Sessions","A lane's ⋯ menu","The Machines page"],
 done="The session is running where you want it.",
 steps=[
  ("See sessions","Each with its lane, machine, agent and state.","Click to open; ⋯ for more.","—","",code(hd('Sessions',right=VIEW('dev'))+col(lst(li('order-form','<span class="stt work"><i></i>running</span>',sub='MacBook Air · Kit',lead=ic('mac')),li('shop-page','<span class="stt"><i></i>kept</span>',sub='Mac mini · folder kept 2 days',lead=ic('folder'),s='h'))))),
  ("Open on another Mac","The menu lists your other machines.","Pick one.","The session's branch is pushed and opened there; this Mac's copy becomes “kept”.","เปิดบน Mac mini / Open on Mac mini",code(hd('Sessions')+col(lst(li('order-form','',sub='MacBook Air · Kit',lead=ic('mac')))),overlay=menu(['Open here',ic('mac')+'Open on Mac mini',ic('folder')+'Keep the folder','-','!'+ic('trash')+'End session…'],hover=1,style='right:16px;top:70px',w=150))),
  ("Agent sign-ins","If the agent on that Mac isn't signed in, a card says so with one button.","Sign in on that Mac.","—","Kit ยังไม่ได้เข้าสู่ระบบบน Mac mini",code(hd('Sessions')+col(card('Kit isn’t signed in on Mac mini','Sign in there once. The sign-in stays on that Mac.',btn('Show how','p')+btn('Use this Mac instead'),tone='info')))),
 ],
 states=dict(empty="“No sessions. Start one from a lane.”",loading="“Moving to Mac mini…” with the steps: push, open, start.",error="“Couldn't move: Mac mini is offline. Still running here.”",offline="This Mac's sessions keep running locally.",denied="Owner and developers only.",partial="Moved, but uncommitted files stayed here: says which, with Bring them too.",success="Running on the chosen machine."),
 shots=[("Moving","Three steps, in words.",solo(steps(('dn','✓ Saved your changes'),('cur','● Opening on Mac mini'),('','○ Starting Kit')),cls='top')),
  ("Couldn't move","And where it still is.",solo(bnr('bad','Couldn’t move: Mac mini is offline. Still running here.'),cls='top')),
  ("Kept folders","A list with sizes and Delete….",solo(lst(li('shop-page','420 MB · <u>Delete…</u>',sub='Mac mini · kept 2 days',lead=ic('folder'))),cls='top'))],
 edges=["Ending a session with uncommitted work asks, naming the files.","Kept folders are never deleted automatically.","Agent sign-ins live on each machine; the app shows only signed in or not."],
 kb="Session rows read lane, machine, state. The menu is a standard menu.",
 resp="Phone: read-only list."),
]
