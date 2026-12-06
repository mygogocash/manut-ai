/* @ds-bundle: {"format": 4, "namespace": "ManutUI", "components": [{"name": "Button"}, {"name": "Field"}, {"name": "Switch"}, {"name": "Tag"}, {"name": "SidebarRow"}, {"name": "Face"}, {"name": "Message"}, {"name": "Composer"}, {"name": "ApprovalCard"}, {"name": "Canvas"}, {"name": "SettingsWindow"}, {"name": "BottomSheet"}, {"name": "CommandMenu"}, {"name": "Menu"}, {"name": "Toast"}, {"name": "Banner"}, {"name": "EmptyState"}, {"name": "Skeleton"}]} */
/* Manut AI design system: the Manut family drawing code. Every member is the logo itself (its exact silhouette,
   frame, corner and 28-unit round stroke) with details cut out in the ground colour, as the logo cuts out its tick.
   Kept here so every preview draws faces the same way; the app will carry the same code as @manut/faces. */
(function(){
const SILP="M186 168 C180 196 176 208 170 226 C162 244 146 256 138 270 C134 278 142 284 160 286 C164 292 158 298 158 304 C158 310 168 310 168 314 C168 320 158 322 160 330 C162 338 170 338 170 346 C172 366 178 386 204 392 C222 396 240 392 252 388 C258 410 256 430 246 444 C216 456 150 468 122 512 L512 512 L512 372 C470 366 428 356 404 330 C438 334 462 306 446 280 C478 268 482 222 452 208 C476 184 462 140 428 138 C432 104 392 76 362 92 C342 64 296 62 280 86 C252 70 212 84 208 116 C188 124 180 148 186 168 Z";
function fam(o){const id=o.id,bg=o.bg||"#E3E1DB",fg=o.fg||"#1F2022",ac=o.ac||fg,acc=o.acc||"none";
 const cut=(d,w)=>`<path d="${d}" fill="none" stroke="${bg}" stroke-width="${w||28}" stroke-linecap="round" stroke-linejoin="round"/>`;
 const ACC={none:"",
  headset:`<path fill="none" stroke="${ac}" stroke-width="28" stroke-linecap="round" d="M236 104 C292 28 430 50 446 168"/><rect x="404" y="196" width="66" height="96" rx="30" fill="${ac}"/><path fill="none" stroke="${ac}" stroke-width="14" stroke-linecap="round" d="M418 290 C404 350 320 372 222 354"/><circle cx="214" cy="352" r="16" fill="${ac}"/>`,
  glasses:`<circle cx="214" cy="232" r="38" fill="none" stroke="${ac}" stroke-width="16"/><path stroke="${ac}" stroke-width="16" stroke-linecap="round" d="M252 226 L372 212"/>`,
  cap:`<path fill="${ac}" d="M198 150 C202 70 300 40 380 58 C440 72 474 112 470 168 Z"/><path fill="${ac}" d="M104 176 C146 152 220 146 300 156 L300 182 C230 180 158 186 104 202 Z"/><path fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="12" stroke-linecap="round" d="M270 76 C320 68 380 82 420 110"/>`,
  beret:`<ellipse cx="330" cy="92" rx="150" ry="50" fill="${ac}" transform="rotate(-8 330 92)"/><rect x="318" y="20" width="22" height="34" rx="10" fill="${ac}"/><path fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="12" stroke-linecap="round" d="M230 84 C280 62 360 58 410 70"/>`,
  flower:`<g transform="translate(430 120)">${[0,72,144,216,288].map(a=>`<ellipse rx="24" ry="42" cy="-38" fill="${ac}" transform="rotate(${a})"/>`).join("")}<circle r="22" fill="${bg}"/><\/g>`,
  coin:`<circle cx="410" cy="440" r="54" fill="${ac}"/><text x="410" y="466" text-anchor="middle" font-size="72" font-weight="700" fill="${bg}" font-family="IBM Plex Sans Thai,Geist,sans-serif">฿</text>`,
  bowtie:`<path fill="${ac}" d="M300 452 L234 420 L234 488 Z M300 452 L366 420 L366 488 Z"/><circle cx="300" cy="454" r="18" fill="${ac}"/>`};
 const hand=(cls,x,flip)=>`<g class="${cls}"><g transform="translate(${x} 0)${flip?" scale(-1 1)":""}"><path paint-order="stroke" stroke="${bg}" stroke-width="9" stroke-linejoin="round" fill="${fg}" d="M-46 560 L-42 420 C-48 384 -50 350 -42 322 C-38 308 -20 308 -18 322 L-16 344 L-12 304 C-11 290 8 290 9 304 L10 340 L14 310 C16 296 34 298 34 312 L33 352 L40 334 C44 322 62 326 59 342 L50 400 C46 420 44 440 46 560 Z"/>${cut("M-16 352 L-16 380 M10 346 L10 378 M33 356 L33 380",8)}<\/g><\/g>`;
 return `<svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="r${id}"><rect width="512" height="512" rx="${o.round?256:115.2}"/></clipPath>
 <radialGradient id="g${id}" cx=".25" cy=".2" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/></radialGradient>
 <linearGradient id="s${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${fg}" stop-opacity=".86"/><stop offset=".5" stop-color="${fg}"/></linearGradient></defs>
 <g clip-path="url(#r${id})"><rect width="512" height="512" fill="${bg}"/><rect width="512" height="512" fill="url(#g${id})"/>
 <g class="fb">
  <path fill="url(#s${id})" d="${SILP}"/>
  ${cut("M268 470 C310 482 370 474 404 448",14)}
  <g class="det">${cut("M372 136 C384 128 400 130 408 140",12)}${cut("M424 196 C436 196 446 206 446 218",12)}${cut("M412 262 C424 266 430 278 428 290",12)}${cut("M330 236 C346 230 360 244 354 262 C350 272 340 276 332 272",12)}<\/g>
  <g class="e-tick">${cut("M192 232 L206 246 L232 216")}<\/g>
  <g class="e-focus">${cut("M194 244 L230 240")}<\/g>
  <g class="e-open"><circle cx="212" cy="232" r="15" fill="${bg}"/><\/g>
  <g class="e-happy">${cut("M192 240 C200 222 222 222 230 240")}<\/g>
  <g class="br">${cut("M188 190 C200 178 222 176 238 182",14)}<\/g>
  <g class="sm">${cut("M174 318 C184 326 198 322 204 312",12)}<\/g>
  ${ACC[acc]}
  <g class="lt"><rect x="150" y="410" width="250" height="140" rx="18" fill="${ac===bg?fg:ac}"/>${cut("M250 470 L250 470",18)}<\/g>
  ${hand("hl",70,true)}${hand("hr",462,false)}
 <\/g><\/g><\/svg>`;}

var FACES={manut:{bg:"#E3E1DB",fg:"#1F2022"},
  mali:{bg:"#F6D5CB",fg:"#3a1d15",acc:"headset",ac:"#D0573A"},kit:{bg:"#D6E2FA",fg:"#16264a",acc:"cap",ac:"#3D6FD8"},
  nok:{bg:"#D3EEDD",fg:"#123522",acc:"glasses",ac:"#2F9E62"},ploy:{bg:"#EADCF6",fg:"#2d1840",acc:"beret",ac:"#8A4FC0"},
  arm:{bg:"#F5E8C4",fg:"#3a2d0b",acc:"coin",ac:"#B8871A"},fronk:{bg:"#E3E1DB",fg:"#3a3a38",round:1},jum:{bg:"#DCEFF3",fg:"#0f3640",round:1},
  t1:{bg:"#F9D9E6",fg:"#3d1426",acc:"flower",ac:"#D6487F"},t2:{bg:"#DCEFF3",fg:"#0f3640",acc:"bowtie",ac:"#2A8CA3"},t3:{bg:"#D3EEDD",fg:"#123522",acc:"glasses",ac:"#2F9E62"}};
var n=0;
/* Paints every element with data-m (a member) as that member's face. data-s sets the state: idle, work, ask,
   done, join, paused. Only work loops; the rest play once or hold still (docs/motion.md). */
function paint(root){(root||document).querySelectorAll("[data-m]").forEach(function(el){var f=FACES[el.getAttribute("data-m")];
 if(f&&!el.firstChild){el.classList.add("tn");el.innerHTML=fam(Object.assign({id:"m"+(n++)},f));}});}
window.ManutUI={fam:fam,FACES:FACES,paint:paint};
if(document.readyState!=="loading")paint();else document.addEventListener("DOMContentLoaded",function(){paint();});
})();
