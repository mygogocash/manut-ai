# Builds the three pages that are not per-feature flows: the states and controls matrix, the Thai word list, and the index.
import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from gen import *
from mk import *
def tbl(head,rows,cls=''):
    return '<div class="tw"><table class="t '+cls+'"><thead><tr>'+''.join(f'<th>{h}</th>' for h in head)+'</tr></thead><tbody>'+''.join('<tr>'+''.join(f'<td>{c}</td>' for c in r)+'</tr>' for r in rows)+'</tbody></table></div>'
def sec(i,t,lede,body): return f'<section class="ft" id="{i}"><div class="fh"><h2>{t}</h2></div><p class="why">{lede}</p>{body}</section>'
B=lambda l,k='',s='',busy=False: f'<span class="b {k} {st(s)}">{"<i class=spin></i>" if busy else ""}{l}</span>'
def sixb(l,k,loading): return [B(l,k),B(l,k,'h'),B(l,k,'f'),B(l,k,'pr'),B(l,k,'x'),B(loading,k,busy=True)]
F=lambda v,s='': f'<span class="fld {st(s)}" style="min-width:0">{v}</span>'
SW=lambda on,s='': f'<span class="sw{" on" if on else ""} {st(s)}"></span>'
CK=lambda on,s='': f'<span class="ck{" on" if on else ""} {st(s)}">{"✓" if on else ""}</span>'
CH=lambda t,k='',s='': f'<span class="chip {k} {st(s)}">{t}</span>'
RW=lambda t,s='',cur=False: f'<span class="row{" cur" if cur else ""} {st(s)}">{t}</span>'
MI=lambda t,s='': f'<span class="mi {st(s)}">{t}</span>'
TB=lambda t,on=False,s='': f'<span class="tab{" on" if on else ""} {st(s)}">{t}</span>'
SG=lambda s='': f'<span class="seg {st(s) if s in ("x","f") else ""}" style="margin:0"><span class="on">Short</span><span class="{st(s) if s in ("h","pr") else ""}">Normal</span></span>'
SND=lambda s='',spin=False: f'<span class="b snd {st(s)}">{"<i class=spin></i>" if spin else ic("up")}</span>'
LK=lambda s='': f'<a style="color:var(--info);text-decoration:underline;{"text-decoration-thickness:2px;" if s=="h" else ""}{"opacity:.45;" if s=="x" else ""}" class="{st(s) if s=="f" else ""}">Open chat</a>'
NA='<span class="mu" style="font-size:12px">n/a</span>'
ROWS=[('Primary button',sixb('Send it','p','Sending…')),('Secondary button',sixb('Change','','Saving…')),('Quiet button',sixb('Not now','g','Closing…')),('Danger button',sixb('Delete','d','Deleting…')),
 ('Send button',[SND(),SND('h'),SND('f'),SND('pr'),SND('x'),SND(spin=True)]),
 ('Text field',[F('<em>Name</em>'),F('<em>Name</em>','h'),F('Nok<i class="caret"></i>','f'),NA,F('Nok','x'),F('Nok <i class="spin" style="margin-left:auto"></i>')]),
 ('Field with an error',[F('fai@','') .replace('fld ','fld s-e '),NA,F('fai@<i class="caret"></i>','f').replace('fld ','fld s-e '),NA,NA,NA]),
 ('Switch',[SW(True),SW(True,'h'),SW(True,'f'),SW(True,'pr'),SW(False,'x'),'<span style="display:inline-flex;gap:6px;align-items:center"><i class="spin"></i>'+SW(True)+'</span>']),
 ('Checkbox',[CK(True),CK(True,'h'),CK(True,'f'),CK(True,'pr'),CK(False,'x'),NA]),
 ('Chip',[CH('Asks first'),CH('Asks first','','h'),CH('Asks first','','f'),CH('Asks first','','pr'),CH('Asks first','','x'),NA]),
 ('Chip, selected',[CH('All','on'),CH('All','on','h'),CH('All','on','f'),CH('All','on','pr'),CH('All','on','x'),NA]),
 ('Segmented control',[SG(),SG('h'),SG('f'),SG('pr'),SG('x'),NA]),
 ('Sidebar row',[RW('My team'),RW('My team','h'),RW('My team','f'),RW('My team','pr'),RW('My team','x'),NA]),
 ('Sidebar row, current',[RW('My team',cur=True),RW('My team','h',True),RW('My team','f',True),NA,NA,NA]),
 ('Menu item',[MI('Rename'),MI('Rename','h'),MI('Rename','f'),MI('Rename','pr'),MI('Rename','x'),NA]),
 ('Tab',[TB('Memory',True),TB('Skills',False,'h'),TB('Memory',True,'f'),NA,TB('Skills',False,'x'),NA]),
 ('Link',[LK(),LK('h'),LK('f'),NA,LK('x'),NA])]
def matrix():
    h='<div class="tw"><div class="mx"><span class="h">Control</span>'+''.join(f'<span class="h">{x}</span>' for x in ['Default','Hover','Focus','Pressed','Disabled','Loading'])
    for n,cells in ROWS: h+=f'<span class="n">{n}</span>'+''.join(f'<span>{c}</span>' for c in cells)
    return h+'</div></div>'
def states_page():
    T1='ตอบลูกค้าเรื่องเค้กวันเกิด'
    rules=tbl(['State','What changes','How fast','Never'],[
     ['Default','Nothing. Text is ink on the surface; borders are the quiet line colour.','',''],
     ['Hover','A fill one step darker (--hov) on buttons, rows, chips and menu items. Primary dims to 88%. Fields darken their border. The pointer becomes a hand only on things that navigate or act.','0.12s ease-out','Never moves, grows or lifts the control. No hover on touch.'],
     ['Focus','A 2px ring in the focus blue, 2px away from the control, on keyboard focus only. Fields also turn their border blue.','At once','Never removed; never the only sign of selection.'],
     ['Pressed','The control shrinks to 97% (send: 94%).','0.08s down, 0.12s back','Approvals, money and errors don’t bounce.'],
     ['Disabled','45% opacity and no pointer. Where it isn’t obvious why, a tooltip or a line under it says why (“Type a name first”).','At once','Never hidden instead of disabled, if the user would look for it.'],
     ['Loading','A 12px ring before the label, and the label becomes the ongoing verb (“Sending…”). Width is kept so nothing jumps. Other buttons in the group are disabled.','Ring turns once in 0.8s','Never a spinner alone with no words for over 1s.'],
     ['Selected / on','Filled with the primary colour (chips), a raised white pill (segmented), bold with a fill (sidebar), an underline (tabs).','0.15s','Never shown by colour alone: weight, fill or a tick changes too.'],
     ['Error','A red border, and a red sentence under the field saying what to do. Shown when you leave the field, not while typing.','At once','Never only a red border. Never a shake.']])
    P=lambda title,rule,copy,mock: f'<figure>{mock}<figcaption><b>{title}</b>{rule}<br><span class="mu">{copy}</span></figcaption></figure>'
    pats='<div class="shots">'+''.join([
     P('Empty','A face (still), one line of what this is, one way to start. Never a blank area, never “No data”.','ยังไม่มี… + what will show here + one button',desk(hd('Artifacts')+empty('ploy','idle','Nothing made yet','Ask for a post, a page or a price list and it lands here.',btn('Try “ทำโพสต์ปีใหม่”')),on='more')),
     P('Loading','A skeleton in the shape of what’s coming, after 0.2s (so fast loads show nothing). Over 10s, add a sentence. Numbers never show 0 while loading.','Over 10s: “Still loading. You can leave this page.”',desk(hd('Needs you')+col('<div class="cd plain">'+sk(40,90,30)+'</div>','<div class="cd plain">'+sk(35,75,30)+'</div>'),on='need')),
     P('Error','What failed, whether anything went out, and one thing to do. In place, where the thing would be. Red words, plus an icon or label, never colour alone.','“Couldn’t [verb]. [What is safe]. [Button]”',desk(hd('My team')+col(bnr('bad','Couldn’t load the team. Your members are still working.','Try again')),on='team')),
     P('Offline','One thin banner under the header. Typing still works; chat sends queue with a clock; approvals, deletes and payments wait for a connection and are never queued.','ออฟไลน์อยู่ ข้อความจะส่งเมื่อกลับมา',desk(hd(T1)+col(bnr('warn',ic('wifi','xs')+' Offline. Messages will send when you’re back.'),you('ช่วยตอบคุณฝนให้หน่อย',note=ic('clock','xs')+' Waiting to send'))+box(),on='c0')),
     P('No permission','The thing is shown read-only with a lock and who can do it. Whole pages a person can’t use are left out of their menus, not greyed.','เฉพาะ Fronk ที่อนุมัติได้',desk(hd('Needs you')+col(card('Spend · from Kit','Pay <b>฿349.00</b> for baandang.co for one year',sub=ic('lock','xs')+' Only Fronk can approve this.')),on='need',need=1)),
     P('Partial','Counts first (“2 of 3 sent”), then each line with its own result. What worked stays worked.','“2 of 3 sent” + per-line result',solo(card('2 of 3 reminders sent','',tone='plain')+lst(li('คุณฝน · ฿850.00','<span style="color:var(--ok)">Sent</span>'),li('คุณเอก · ฿1,200.00','<span style="color:var(--ok)">Sent</span>'),li('คุณมด · ฿450.00','<span style="color:var(--bad)">No LINE account</span>')),cls='top')),
     P('Success','A quiet settled card or a toast for 4s (8s with Undo). The member’s face cheers once, 0.6s. No confetti, no sound.','ส่งแล้ว · 14:02 / Saved / Removed · Undo',desk(hd(T1)+col(ans('mali','ส่งให้คุณฝนแล้วนะ','done'),card('Sent · 14:02','LINE reply to คุณฝน',tone='done'))+box(),on='c0',need=1)),
     P('Waiting for you','Amber, still. The card in the chat, the count on Needs you, a dot on the chat. Nothing pulses.','รอคุณอยู่ / Waiting for you',desk(hd(T1)+col(ans('mali','ร่างเสร็จแล้ว','ask'),card('Send a LINE reply · from Mali','“ได้เลย เค้ก 2 ปอนด์…”',btn('Send it','p')+btn('Not now','g')))+box(),on='c0',need=3,live=1)),
     P('Paused','A banner that can’t be dismissed, faces with closed eyes, and Resume as the first focus stop.','หยุดไว้อยู่ · ทำต่อ',desk(hd('My team')+col(bnr('warn','Everyone is paused. Nothing will be sent until you resume.','Resume'),tiles(tile('mali','paused','Mali','Replies','Paused'),tile('arm','paused','Arm','Orders','Paused'),n=2)),on='team')),
    ])+'</div>'
    time_=tbl(['What','Duration','Easing','Notes'],[
     ['Hover fill','0.12s','ease-out',''],['Press','0.08s in, 0.12s out','ease-out','97% scale'],['Switch slide','0.15s','ease-out',''],['Menu, tooltip open','0.12s','ease-out','Fade and 4px rise. Close is instant.'],
     ['Window, dialog, sheet','0.2s','ease-out','Sheet follows the finger on phones.'],['Canvas opens beside chat','0.2s','ease-out',''],['Toast','in 0.15s, stays 4s (8s with Undo), out 0.15s','','Pauses while hovered or focused.'],
     ['Skeleton shimmer','1.6s loop','linear','Starts after 0.2s of waiting.'],['Working face','loops while working','','The only looping motion besides skeleton and spinner.'],['Done cheer, join wave','0.6s, once','ease-out','Then still.'],
     ['Tooltip delay','0.5s after hover, at once on focus','',''],['Search results','after 0.15s without typing','',''],['“Still sending” line','after 10s','',''],['“Taking longer than usual”','after 30s on one step','',''],
     ['Reduced motion','everything above becomes instant; faces hold a still pose','','Spinner and progress bar stay, since they carry meaning.']])
    bp=tbl(['Width','Layout','What moves'],[
     ['Phone, under 600px','One column. Drawer instead of sidebar. Sheets instead of dialogs and menus. The box sits above the keyboard.','Chips fold into +. Canvas opens full screen. Tiles 2 a row. Targets 44pt.'],
     ['Tablet, 600 to 1023px','Sidebar stays open at 220px. Canvas overlays the chat rather than splitting.','Settings is still a window.'],
     ['Desktop, 1024 to 1439px','Sidebar 260px, chat column up to 720px, canvas splits beside the chat (min 320px each).','Tiles 3 a row.'],
     ['Wide, 1440px and up','The chat column stays 720px and centres; the canvas takes the extra.','Tiles 4 a row.'],
     ['Text size Largest (125%)','Everything reflows; sidebar rows wrap to two lines; no text is cut.','Tables become lists under 800px of room.']])
    sr=tbl(['When','What is announced','How'],[
     ['An answer finishes','“Mali answered.” then the answer is reachable; not read word by word while streaming.','Polite'],
     ['An approval appears','“Mali asks to send a LINE reply to คุณฝน.”','Polite, so typing isn’t interrupted'],
     ['An approval settles','“Sent to คุณฝน.” or “Not sent.”','Polite'],
     ['An error','The error sentence, once.','Assertive only for errors that block what you’re doing'],
     ['Offline / back online','“Offline.” “Back online.” once each.','Polite'],
     ['Everyone paused','“Everyone is paused.”','Assertive, once'],
     ['A toast','Its text and its action (“Removed. Undo available.”)','Polite; the toast stays reachable for 8s'],
     ['A count changes','The link’s name updates (“Needs you, 3 waiting”); not announced by itself.','Name change'],
     ['Loading over 1s','“Loading the team.” and, when done, nothing more (the content speaks).','Polite'],
     ['A dialog opens','Its title, then focus on the safest button (Keep, Cancel, Stay).','Focus move']])
    txt=tbl(['Case','Rule'],[
     ['Long Thai text','Thai has no spaces between words, so lines break with the browser’s Thai line-breaker (lang="th") and never mid-cluster. Titles cut at the end with “…”; names cut in the middle keeping start and end.'],
     ['Mixed Thai and English','One font stack: Geist for Latin, IBM Plex Sans Thai for Thai, same weight. Line height 1.6 for Thai body so tone marks don’t collide.'],
     ['Brand and names','“Manut AI”, “Manut”, member names and service names stay in Latin inside Thai sentences.'],
     ['Politeness','No ค่ะ or ครับ. Warm, short, like a clever friend. “นะ” is fine.'],
     ['Money','฿ before the number, a comma per thousand, always two decimals: ฿1,200.00. Stored as whole satang. Negative as −฿349.00.'],
     ['Dates and times','24-hour clock. Today shows the time (14:02); this year shows 4 Dec; older shows 4 Dec 2025. Thai uses 4 ธ.ค. and the Gregorian year in the app, Buddhist year only if the system asks.'],
     ['Numbers','Western digits. 1,204 with a comma. Counts over 99 on a badge show 99+.'],
     ['Many items','Lists load 50 at a time. Over 20 waiting approvals group by member. Over 12 job steps fold finished ones into a count.'],
     ['Nothing typed','Buttons that need input are disabled, with why.'],
     ['Very long input','Counted near the limit (“12 left”), then refused with the limit in words. Never silently cut.'],
     ['Phone numbers and secrets','Shown masked (081-xxx-4567) outside the place they’re needed. Keys, tokens and passwords are never shown, logged or put in a link.']])
    body=(sec('controls','Every control, every state','Seventeen controls across six states. This is the reference the flow pages draw from; if a control looks different somewhere, this page wins. “n/a” means the state can’t happen for that control.',matrix()+'<h4 style="margin-top:22px">What each state means</h4>'+rules)
      +sec('patterns','The nine state patterns','Every screen is in one of these at any moment. Each has one look and one sentence shape, so a shop owner learns them once.',pats)
      +sec('timing','Timing','Short, and only when something actually changed. Only work in progress loops. Approvals, money and errors appear and stay still.',time_)
      +sec('breakpoints','Desktop, tablet and phone','One design, four widths.',bp)
      +sec('announce','What a screen reader hears','Polite unless it blocks you. Each thing is said once.',sr)
      +sec('text','Text, money, dates and long content','The rules behind every label.',txt))
    toc='<nav class="toc">'+''.join(f'<a href="#{i}">{t}</a>' for i,t in [('controls','Controls'),('patterns','State patterns'),('timing','Timing'),('breakpoints','Breakpoints'),('announce','Screen reader'),('text','Text and money')])+'</nav>'
    open(OUT+'states.html','w').write(page('states','States and controls','The rules every flow follows: what each control looks like at rest, under the pointer, under the keyboard, pressed, disabled and busy; what every screen shows when it is empty, loading, broken, offline, locked, half-done or done; and how fast anything moves.',body,toc))

W=[('The app',[('Manut AI','Manut AI','Brand. Always Latin.',''),('workspace','พื้นที่ทำงาน','Sidebar header, switcher',''),('New chat','แชตใหม่','Sidebar',''),('Search','ค้นหา','Sidebar, ⌘K',''),('Needs you','รอคุณอยู่','Sidebar, page title','Not “อนุมัติ”: it is about the owner, not the system.'),
  ('My team','ทีมของฉัน','Sidebar',''),('More','เพิ่มเติม','Sidebar',''),('Code','โค้ด','Sidebar','Simple view calls the work “งานที่กำลังทำ”.'),('Settings','ตั้งค่า','Account menu',''),('Sign out','ออกจากระบบ','Account menu',''),('Help','ช่วยเหลือ','Account menu','')]),
 ('The box',[('Ask Manut anything','ถาม Manut ได้เลย','Placeholder','Never “มนุษย์”.'),('Send','ส่ง','Send button label',''),('Stop','หยุด','Send button while working',''),('Asks first','ถามก่อน','Chip',''),('Can go ahead in this job','ทำได้เลยในงานนี้','Chip menu',''),('Payments always ask','เรื่องเงินถามทุกครั้ง','Chip menu note',''),
  ('Files','ไฟล์','+ menu',''),('Folder','โฟลเดอร์','+ menu',''),('Teammate','เพื่อนร่วมทีม','+ menu, @',''),('Skills','ทักษะ','+ menu, $',''),('Actions','คำสั่ง','+ menu, /',''),('Waiting to send','รอส่ง','Queued message',''),('Didn’t send · Try again','ส่งไม่ได้ · ลองอีกครั้ง','Failed message','')]),
 ('Approvals',[('Send it','ส่งเลย','Primary on a send',''),('Post','โพสต์เลย','Primary on a post',''),('Pay ฿349.00','จ่าย ฿349.00','Primary on a spend','The amount is always in the button.'),('Change','แก้ก่อน','Secondary',''),('Not now','ไว้ก่อน','Quiet','Softer than “ปฏิเสธ”.'),('Sending…','กำลังส่ง…','Busy',''),('Sent · 14:02','ส่งแล้ว · 14:02','Settled',''),('Not sent','ยังไม่ได้ส่ง','Settled after Not now',''),
  ('Didn’t send. Nothing was sent.','ส่งไม่ได้ ยังไม่มีอะไรถูกส่งออกไป','Error',''),('Connect to answer this','เชื่อมต่อเพื่อตอบคำขอนี้','Offline approval','Answers are refused offline; nothing is queued.'),('Expired at 18:00 · Ask again','หมดเวลาเมื่อ 18:00 · ขอใหม่','Ended',''),('Answered on your phone','ตอบแล้วบนมือถือ','Ended',''),('No longer needed','ไม่ต้องใช้แล้ว','Ended',''),('Only Fronk can approve this','เฉพาะ Fronk ที่อนุมัติได้','Read-only',''),
  ('Nothing needs you','ไม่มีอะไรรอคุณ','Empty Needs you',''),('Allow for this routine','ให้ทำได้เลยสำหรับงานนี้','Allowance',''),('Revoke','ยกเลิกสิทธิ์','Allowance',''),('Delete','ลบ','Danger',''),('Keep','เก็บไว้','Opposite of delete',''),('Undo','เลิกทำ','Toast',''),('This can’t be undone.','ลบแล้วเอาคืนไม่ได้','Removal ask','')]),
 ('Team and jobs',[('Working','กำลังทำ','Status',''),('Free','ว่าง','Status',''),('Waiting for you','รอคุณอยู่','Status',''),('Paused','หยุดไว้','Status',''),('Needs a look','ต้องดูหน่อย','Status after a failure',''),('Done','เสร็จแล้ว','Job tag',''),('Stopped. Nothing was sent.','หยุดแล้ว ยังไม่ได้ส่งอะไร','After Stop',''),('Do it again','ทำอีกรอบ','Job control',''),('Something was wrong','ตรงนี้ไม่โอเค','Job control','Opens “What was wrong?”'),('Replay','เล่นซ้ำ','Job control',''),
  ('Add a member','เพิ่มสมาชิก','Team',''),('Allowed','ทำได้เลย','Power',''),('Never','ไม่ให้ทำ','Power',''),('Pause everyone','หยุดทุกคนไว้ก่อน','Team, Security',''),('Resume','ทำต่อ','Paused banner',''),('Remove','เอาออก','Member, helper','“ลบ” is for things, “เอาออก” for people and members.'),('Invite a helper','เชิญคนมาช่วย','People',''),('Helper','ผู้ช่วย','Role',''),('Owner','เจ้าของร้าน','Role',''),('Outside your hours. Read only.','นอกเวลางาน อ่านได้อย่างเดียว','Helper','')]),
 ('More pages',[('Artifacts','ผลงาน','More',''),('Customize','ปรับแต่ง','More',''),('Memory','ความจำ','Customize',''),('Forget','ลืมเรื่องนี้','Memory',''),('Not sure','ยังไม่แน่ใจ','Memory tag',''),('Connections','การเชื่อมต่อ','Customize',''),('Connected','เชื่อมแล้ว','State',''),('Not connected','ยังไม่ได้เชื่อม','State',''),('Sign in again','ต้องเข้าใหม่','State',''),('Activity','กิจกรรม','More',''),('You approved','คุณอนุมัติ','Activity',''),('Allowance','ตามสิทธิ์ที่ให้ไว้','Activity',''),('Export','ส่งออก','Activity',''),
  ('Automations','งานอัตโนมัติ','More',''),('Routine','งานประจำ','Automations',''),('Workflow','ขั้นตอนงาน','Automations',''),('Run now','รันเลย','Routine',''),('Go on','ไปต่อ','Workflow',''),('Stop here','หยุดตรงนี้','Workflow',''),('Required','ต้องกรอก','Form',''),('Draft','ร่าง','Tag',''),('Live','ออนไลน์แล้ว','Tag','')]),
 ('Code and machines',[('Simple','มุมมองง่าย','Code view',''),('Developer','นักพัฒนา','Code view',''),('Building · 3 of 5','กำลังทำ · 3 จาก 5','Lane',''),('Ready for you','รอคุณดู','Lane',''),('Looks good','ดูแล้วโอเค','Lane',''),('Put it online','เอาขึ้นออนไลน์','Publish ask',''),('Copy link','คัดลอกลิงก์','Live card',''),('Kit hit a problem and is fixing it','Kit เจอปัญหา กำลังแก้อยู่','Lane',''),('Kit needs you','Kit ต้องให้คุณช่วย','Lane',''),
  ('Machines','เครื่อง','More',''),('Online','ออนไลน์','State',''),('Asleep','หลับอยู่','State',''),('Offline','ออฟไลน์','State',''),('Add a machine','เพิ่มเครื่อง','Machines',''),('Pairing code','รหัสจับคู่','Pairing',''),('That code isn’t right. 4 tries left.','รหัสไม่ถูก เหลืออีก 4 ครั้ง','Pairing',''),('Wake it','ปลุกเครื่อง','Banner',''),('Move to the cloud','ย้ายไปทำบนคลาวด์','Banner','')]),
 ('Account, settings and system',[('Send me a link','ส่งลิงก์ให้ฉัน','Sign-in',''),('Check your mail','เช็กอีเมลของคุณ','Sign-in',''),('That link expired','ลิงก์หมดอายุแล้ว','Sign-in',''),('What’s your shop called?','ร้านของคุณชื่ออะไร','Onboarding',''),('Skip','ข้าม','Onboarding',''),('Saved','บันทึกแล้ว','Toast',''),('Couldn’t save. Try again.','บันทึกไม่ได้ ลองอีกครั้ง','Error',''),('Appearance','หน้าตา','Settings',''),('Light / Dark / System','สว่าง / มืด / ตามเครื่อง','Appearance',''),('Text size','ขนาดตัวอักษร','Appearance',''),('Faces move','หน้าขยับ','Appearance',''),
  ('How Manut answers','Manut ตอบแบบไหน','Settings',''),('Friendly / Plain / Formal','เป็นกันเอง / เรียบๆ / ทางการ','Answers',''),('Short / Normal / Detailed','สั้น / ปกติ / ละเอียด','Answers',''),('Budget','วงเงิน','Settings',''),('Monthly limit','วงเงินต่อเดือน','Budget',''),('This month’s budget is used up','วงเงินเดือนนี้หมดแล้ว','Budget',''),('Security','ความปลอดภัย','Settings',''),('Sharing','การแชร์','Settings',''),('Updates','อัปเดต','Settings',''),('Restart to update','รีสตาร์ตเพื่ออัปเดต','Updates',''),
  ('Offline. Messages will send when you’re back.','ออฟไลน์อยู่ ข้อความจะส่งเมื่อกลับมา','Banner',''),('Reconnecting…','กำลังเชื่อมต่อใหม่…','Banner',''),('Back online','กลับมาออนไลน์แล้ว','Banner',''),('Try again','ลองอีกครั้ง','Any error',''),('Couldn’t load …','โหลด … ไม่ได้','Any error','Then what is still safe.'),('Join','เข้าร่วม','Join link',''),('Receipt','ใบเสร็จ','Receipt page','')])]
def words_page():
    n=sum(len(r) for _,r in W)
    body=''.join(sec(g.lower().replace(' ','-').replace(',',''),g,f'{len(r)} terms.',tbl(['English','Thai','Where','Note'],[[e(a),f'<span lang="th">{e(b)}</span>',e(c),e(d)] for a,b,c,d in r])) for g,r in W)
    rules=sec('rules','How the Thai is written','Five rules, so new screens match without asking.','<ul><li>Talk like a clever friend: short, warm, no ค่ะ or ครับ. “นะ” and “เลย” are welcome.</li><li>Buttons are verbs that say what happens: “ส่งเลย”, “ไว้ก่อน”, “เก็บไว้”. Never “ตกลง” or “ยืนยัน” alone.</li><li>The brand, member names and service names stay in Latin: Manut, Mali, LINE, Shopee.</li><li>“ลบ” for things, “เอาออก” for people and members, “ลืม” for memory, “ยกเลิกสิทธิ์” for allowances.</li><li>Errors say what failed, what is still safe, and what to do: “ส่งไม่ได้ ยังไม่มีอะไรถูกส่งออกไป ลองอีกครั้ง”.</li></ul><p class="meta">This list is a proposal written with the designs. It closes the “Thai dictionary” gap as a draft; a native read by the owner is the last step before it becomes the dictionary in the repo. Korean, Japanese and Chinese are not covered and stay open.</p>')
    toc='<nav class="toc"><a href="#rules">Rules</a>'+''.join(f'<a href="#{g.lower().replace(" ","-").replace(",","")}">{g}</a>' for g,_ in W)+'</nav>'
    open(OUT+'words.html','w').write(page('words','Thai word list',f'The {n} words and sentences the screens use most, in English and Thai, with where each appears. One word for one thing, everywhere.',rules+body,toc))
    return n
AREAS=['chat','approvals','team','more','code','machines','account','weblinks']
def index_page(nwords):
    tot=dict(f=0,s=0,sh=0,e=0,st=0); blocks=''; rows=[]
    for k in AREAS:
        m=load(k); t=[x for x in PAGES if x[0]==k][0]
        items=''
        for f in m.FEATURES:
            ns=len(f['steps']); nsh=len(f.get('shots',[])); nst=sum(1 for x in SL if f['states'].get(x,'—')!='—'); ne=len(f['edges'])
            tot['f']+=1;tot['s']+=ns;tot['sh']+=nsh;tot['e']+=ne;tot['st']+=nst
            link=f'{url(k)}#{f["id"]}' if k in URLS else f'#{k}'
            rows.append([f'<a href="{link}">{e(f["title"])}</a>',t[1],str(ns),str(ns+nsh),f'{nst} of 7',str(ne),'✓','✓'])
            items+=f'<li><a href="{link}">{e(f["title"])}</a><span class="mu" style="display:block;font-size:13px">{ns} steps · {ns+nsh} screens</span></li>'
        blocks+=f'<div class="ft" style="padding:16px 18px"><h3 style="margin:0 0 2px"><a href="{url(k)}">{t[1]}</a></h3><p class="meta" style="margin:0 0 8px">{t[2]} · {len(m.FEATURES)} flows</p><ul style="margin:0;padding-left:18px">{items}</ul></div>'
    stats=''.join(f'<div class="ft" style="padding:14px 16px;margin:0"><div style="font-size:28px;font-weight:600;letter-spacing:-.02em">{v}</div><div class="mu">{l}</div></div>' for v,l in [(tot['f'],'features, each end to end'),(tot['s'],'steps, each with a drawn screen'),(tot['s']+tot['sh'],'drawn screens and states in all'),(tot['e'],'edge cases written down'),(17*6,'control states in the matrix'),(nwords,'Thai terms')])
    open_=tbl(['Open item','Kind','Where it shows'],[
     ['Price after the free allowance','Owner call','Budget › Free allowance row; receipt page already supports it'],
     ['Starter templates and the wording of roles','Owner call','Add a member'],
     ['Native read of the Thai word list','Owner or a Thai reader',f'<a href="{url("words")}">Thai word list</a>'],
     ['Korean, Japanese and Chinese copy','Gap, not designed','Language menu lists Thai and English only for now'],
     ['Where the Manut page’s feed items come from','Gap, needs a build decision','Chat › The Manut page'],
     ['Windows and Android','Later','Updates; phone flows are drawn for iPhone'],
     ['Operator console states','Closed here',f'<a href="{url("weblinks")}#console">The operator console</a>: empty, loading, error, offline, not staff, timed out']])
    how='<div class="two"><div><h4>What every flow has</h4><ul><li><b>Ways in</b> and <b>Done when</b>, so the start and the end are explicit.</li><li><b>Step by step</b>: for each step a drawn screen, what you see, what you do, what happens next, and the words in Thai and English.</li><li><b>States</b>: empty, loading, error, offline, no permission, partial, success.</li><li><b>More states, drawn</b>: the hovers, focus rings, failures and phone versions that the steps don’t pass through.</li><li><b>Edge cases</b>, <b>keyboard and screen reader</b>, and <b>desktop and phone</b>.</li></ul></div><div><h4>How to read the drawings</h4><ul><li>A small arrow pointer on a control means it is drawn in its hover state.</li><li>A blue ring means keyboard focus.</li><li>A slightly smaller control means pressed; a faded one means disabled; a ring before the label means busy.</li><li>Faces are still in the drawings; only a working face moves in the app.</li><li>The <a href="'+url('states')+'">States and controls</a> page is the reference for all of these.</li></ul></div></div>'
    body=f'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:22px">{stats}</div>'+how+'<h2 style="margin-top:34px">The flows, by area</h2><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;align-items:start">'+blocks+f'<div class="ft" style="padding:16px 18px"><h3 style="margin:0 0 2px"><a href="{url("states")}">States and controls</a></h3><p class="meta" style="margin:0 0 8px">The reference</p><ul style="margin:0;padding-left:18px"><li>17 controls × 6 states</li><li>9 state patterns, drawn</li><li>Timing, breakpoints, screen reader, text and money rules</li></ul></div><div class="ft" style="padding:16px 18px"><h3 style="margin:0 0 2px"><a href="{url("words")}">Thai word list</a></h3><p class="meta" style="margin:0 0 8px">{nwords} terms</p><ul style="margin:0;padding-left:18px"><li>English, Thai, where it is used</li><li>Five writing rules</li></ul></div></div>'
    body+='<h2 style="margin-top:34px" id="checklist">Coverage checklist</h2><p class="why">Every feature, with what its flow page contains. Keyboard and phone are written for every flow.</p>'+tbl(['Feature','Area','Steps','Screens drawn','States written','Edge cases','Keyboard','Phone'],rows)
    body+='<h2 style="margin-top:34px" id="open">What is still open</h2>'+open_
    toc='<nav class="toc"><a href="#checklist">Coverage checklist</a><a href="#open">What is still open</a></nav>'
    open(OUT+'index.html','w').write(page('index','Every flow, end to end',f'{tot["f"]} features of Manut AI, each written from the first click to the finish, with a drawn screen for every step and for every state it can be in. Design only, for approval before any build.',body,toc))
    return tot
if __name__=='__main__':
    states_page(); n=words_page(); print(n,index_page(n))
