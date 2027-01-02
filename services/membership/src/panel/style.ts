// The panel's styles, after the design manual: its colours, Jost for headings and
// Noto Sans for the rest, its text sizes (none under 12px), corners and shadow.
// Denser tables than the site. Inline in every page: one stylesheet, no build
// step, nothing to cache-bust. The faces are served by the Worker (fonts.ts).
export const CSS = `
@font-face{font-family:'Jost';font-weight:500 600;font-display:swap;src:url(/panel/f/jost.woff2) format('woff2')}
@font-face{font-family:'Noto Sans';font-weight:400;font-display:swap;src:url(/panel/f/sans.woff2) format('woff2')}
@font-face{font-family:'Noto Sans';font-weight:700;font-display:swap;src:url(/panel/f/sans-bold.woff2) format('woff2')}
:root{
  --black:#111314;--ink:#111314;--mute:#586469;--line:rgba(17,19,20,.13);--line2:rgba(17,19,20,.08);
  --paper:#f3f5f5;--card:#fff;--yellow:#FFF200;
  --green:#1a7444;--greenbg:#E8F2EC;--rust:#8a3a12;--rustbg:#FBEFE8;--blue:#064F6E;--bluebg:#E6EFF3;
  --red:#82241f;--redbg:#F7E9E8;--olive:#111314;--olivebg:#e9ecec;--grey:#586469;--greybg:#e9ecec;
  --display:'Jost','Noto Sans',sans-serif;
}
*{box-sizing:border-box}
::selection{background:var(--yellow);color:#111314}
html{background:var(--paper)}
body{margin:0;background:var(--paper);color:var(--black);font:16px/1.55 'Noto Sans',-apple-system,BlinkMacSystemFont,sans-serif;-webkit-text-size-adjust:100%}
a{color:inherit}
:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
.skip{position:absolute;left:-9999px;top:0;background:var(--yellow);color:var(--black);padding:.6rem 1rem;z-index:10;font-weight:700}
.skip:focus{left:.5rem;top:.5rem}
.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

.top{display:flex;align-items:center;gap:.8rem;background:var(--black);color:#fff;padding:.8rem clamp(1rem,3vw,1.6rem)}
.mark{width:32px;height:32px;flex:none;display:block;border-radius:8px;box-shadow:0 0 0 1px rgba(255,255,255,.22)}
.mark svg{width:32px;height:32px;display:block}
.top .name{font:600 1rem/1 var(--display);letter-spacing:.06em;text-transform:uppercase;text-decoration:none;color:#fff}
.mode{font:600 .75rem/1 var(--display);letter-spacing:.1em;text-transform:uppercase;background:var(--yellow);color:var(--black);border-radius:99px;padding:.25rem .5rem}
.top .sp{flex:1}
.top .who{font-size:.875rem;color:rgba(255,255,255,.78);max-width:40vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.top form{margin:0}
.top .out{background:none;border:0;color:#fff;font:inherit;font-size:.875rem;text-decoration:underline;cursor:pointer;padding:.5rem .2rem;min-height:40px}

.nav{display:flex;gap:.2rem;padding:0 clamp(1rem,3vw,1.6rem);background:var(--black)}
.nav a{color:rgba(255,255,255,.78);text-decoration:none;font-size:.875rem;padding:.6rem .85rem .75rem;border-bottom:3px solid transparent;display:flex;gap:.45rem;align-items:center;min-height:44px}
.nav a[aria-current=page]{color:#fff;font-weight:700;border-bottom-color:var(--yellow)}
.nav svg{width:18px;height:18px}
.nav .n{font:600 .75rem/1 var(--display);background:rgba(255,255,255,.2);color:#fff;border-radius:99px;padding:.22rem .45rem}
.nav a[aria-current=page] .n{background:var(--yellow);color:var(--black)}

main{max-width:1240px;margin:0 auto;padding:1.5rem clamp(1rem,3vw,1.6rem) 3rem}
main:focus{outline:none}
h1.hello{font:600 1.75rem/1.2 var(--display);margin:0 0 .25rem}
.sub{color:var(--ink);margin:0 0 1.3rem;font-size:1rem}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:.8rem;margin:0 0 1.6rem;padding:0;list-style:none}
.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:.8rem 1rem}
.stat b{display:block;font:600 1.75rem/1.1 var(--display)}
.stat span{font-size:.875rem;color:var(--mute)}
/* Two columns of cards. Each card is an inline-block: as a block, the bottom
   margin of the last card in the left column carried over to the top of the
   right one, which then started 1.1rem lower. An inline-block also keeps its
   own bottom margin at the foot of a column, which is the gap under the set. */
.cols{columns:2 26rem;column-gap:1.1rem}
.cols>.group{display:inline-block;width:100%;vertical-align:top}
.group{break-inside:avoid;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:0 0 1.1rem}
.gh{display:flex;align-items:flex-start;gap:.75rem;padding:.85rem 1.1rem;border-bottom:1px solid var(--line2)}
.ic{width:34px;height:34px;border-radius:8px;display:grid;place-items:center;flex:none}
.ic svg{width:19px;height:19px}
.ic.paper{background:var(--rustbg);color:var(--rust)}.ic.keikogi{background:var(--bluebg);color:var(--blue)}
.ic.sc{background:var(--greenbg);color:var(--green)}.ic.age{background:var(--olivebg);color:var(--olive)}.ic.debit,.ic.money{background:var(--redbg);color:var(--red)}
.gh h2{margin:0;font:600 1rem/1.3 var(--display);letter-spacing:.02em}
.gh p{margin:.1rem 0 0;font-size:.875rem;color:var(--mute)}
.gh .cnt{margin-left:auto;font:600 .875rem/1 var(--display);border-radius:99px;padding:.3rem .55rem;background:var(--rustbg);color:var(--rust)}
.tasks{list-style:none;margin:0;padding:0}
.facts{margin:-1.1rem 0 1rem;font-size:.875rem;color:var(--mute)}.facts a{color:inherit}
.vistas{display:flex;align-items:center;justify-content:flex-end;gap:.35rem;margin:0 0 .8rem}
.vistas>span{font-size:.875rem;color:var(--mute);margin-right:.35rem}
.vistas>div{display:flex;gap:4px;padding:4px;border-radius:12px;background:#e6e9e9}
.vistas a{display:flex;align-items:center;justify-content:center;width:44px;height:36px;border-radius:8px;color:var(--black)}
.vistas a[aria-current]{background:var(--card);box-shadow:0 0 0 1px var(--line)}
.vistas svg{width:20px;height:20px}
.one{max-width:52rem;margin:0 auto}
.two{display:grid;gap:0 1.1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,28rem),1fr));align-items:start}
.zone{font:600 .75rem/1.3 var(--display);letter-spacing:.09em;text-transform:uppercase;color:var(--mute);margin:.2rem 0 .5rem}
.none{margin:0 0 1.1rem;color:var(--mute);font-size:.875rem}
.how summary{font-size:.875rem;color:var(--mute);cursor:pointer;padding:.2rem 0}
.fold>summary{display:flex;align-items:center;gap:.75rem;padding:.85rem 1.1rem;cursor:pointer;list-style:none}
.fold>summary::-webkit-details-marker{display:none}
.fold>summary h2{margin:0;font:600 1rem/1.3 var(--display);letter-spacing:.02em}
.fold>summary .cnt{margin-left:auto;font:600 .875rem/1 var(--display);border-radius:99px;padding:.3rem .55rem;background:var(--greybg);color:var(--grey)}
.foldp{margin:0;padding:0 1.1rem .8rem;font-size:.875rem;color:var(--mute);border-bottom:1px solid var(--line2)}
.task{display:flex;align-items:center;gap:.9rem;padding:.8rem 1.1rem;border-bottom:1px solid var(--line2)}
.task:last-child{border-bottom:0}
.av{width:38px;height:38px;border-radius:50%;flex:none;display:grid;place-items:center;font:600 .875rem/1 var(--display);background:#e9ecec}
.tx{flex:1;min-width:0}
.tx b{display:block;font-size:1rem}
.tx b a{text-decoration:none}.tx b a:hover{text-decoration:underline}
.tx span{display:block;font-size:.875rem;color:var(--mute)}
.btns{display:flex;gap:.45rem;flex-wrap:wrap;justify-content:flex-end}
.btns form{margin:0}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:44px;padding:.5rem 1rem;border-radius:8px;font-family:inherit;font-weight:700;font-size:.875rem;line-height:1.1;white-space:nowrap;border:1.5px solid var(--black);background:var(--black);color:#fff;text-decoration:none;cursor:pointer}
.btn:hover{background:#2b2f31}
.btn.alt{background:#fff;color:var(--black)}.btn.alt:hover{background:var(--paper)}
.btn.warn{background:#fff;color:var(--red);border-color:var(--red)}.btn.warn:hover{background:var(--redbg)}
.btn.big{min-height:50px;font-size:1rem;width:100%}
.btn svg{width:17px;height:17px;flex:none}
.chip{display:inline-flex;align-items:center;gap:.35rem;font-size:.875rem;font-weight:700;border-radius:99px;padding:.2rem .6rem;white-space:nowrap}
.chip::before{content:"";width:.5rem;height:.5rem;border-radius:50%;background:currentColor}
.chip.ok{background:var(--greenbg);color:var(--green)}.chip.todo{background:var(--rustbg);color:var(--rust)}
.chip.wait{background:var(--greybg);color:var(--grey)}.chip.info{background:var(--bluebg);color:var(--blue)}
.chip.bad{background:var(--redbg);color:var(--red)}
.chips{display:flex;gap:.35rem;flex-wrap:wrap;margin:.3rem 0 0;padding:0;list-style:none}

.toast{display:flex;align-items:center;gap:.8rem;flex-wrap:wrap;background:var(--black);color:#fff;border-radius:12px;padding:.7rem 1rem;margin:0 0 1.2rem;font-size:1rem}
.toast svg{width:20px;height:20px;color:var(--yellow);flex:none}
.toast span{flex:1;min-width:12rem}
.toast form{margin:0}
.toast button{background:none;border:0;color:var(--yellow);font-family:inherit;font-weight:700;font-size:1rem;text-decoration:underline;cursor:pointer;min-height:40px;padding:0 .3rem}
.toast.err{background:var(--redbg);color:var(--red);border:1.5px solid var(--red)}
.toast.err svg{color:var(--red)}

.empty{text-align:center;padding:2.4rem 1rem;background:var(--card);border:1px solid var(--line);border-radius:12px;margin:0 0 1.1rem}
.empty .okc{width:64px;height:64px;border-radius:50%;background:var(--greenbg);color:var(--green);display:grid;place-items:center;margin:0 auto .9rem}
.empty .okc svg{width:30px;height:30px}
.empty h2{font:600 1.375rem/1.2 var(--display);margin:0 0 .3rem}
.empty p{color:var(--mute);font-size:1rem;margin:0 auto;max-width:28rem}
.banner{display:flex;gap:.6rem;align-items:flex-start;margin:0;padding:.75rem 1.3rem;font-size:.875rem;border-bottom:1px solid var(--line2)}
.banner svg{flex:none;width:18px;height:18px;margin-top:.15rem}
.banner.info{background:var(--bluebg);color:var(--blue)}
.banner.bad{background:var(--redbg);color:var(--red);font-weight:700}
.banner.done{background:var(--greybg);color:var(--grey)}
.ic.withdrawal{background:var(--redbg);color:var(--red)}
.ic.cash{background:var(--greenbg);color:var(--green)}
.tx span.late.buy{color:var(--rust);background:var(--rustbg)}.tx span.late.ord{color:var(--blue);background:var(--bluebg)}.tx span.late{display:inline-block;margin:.15rem 0 .1rem;font-size:.75rem;font-weight:700;color:var(--red);background:var(--redbg);border-radius:99px;padding:.05rem .5rem}
.tx span.late.kind{color:var(--ink);background:var(--greybg)}
.stat a{display:block;text-decoration:none;color:inherit;margin:-.8rem -1rem;padding:.8rem 1rem;border-radius:12px}
.stat a:hover{background:#f8f9f9}
.sheet .sum .tot{border-top:1px solid var(--line);margin-top:.3rem;padding-top:.45rem;font-weight:700}
.sheet .note{font-size:.875rem;color:var(--mute)}
.help{display:flex;gap:.6rem;align-items:flex-start;background:var(--bluebg);color:var(--blue);border-radius:12px;padding:.75rem .95rem;font-size:.875rem;margin:0 0 1rem}
.help svg{flex:none;width:18px;height:18px;margin-top:.15rem}

.search{display:flex;gap:.5rem;margin:0 0 .9rem}
.search label{flex:1;min-width:0;display:flex;align-items:center;gap:.6rem;background:#fff;border:1.5px solid #7b878c;border-radius:12px;padding:0 .9rem;min-height:48px}
.search label:focus-within{outline:3px solid var(--blue);outline-offset:1px}
.search svg{width:18px;height:18px;color:var(--mute);flex:none}
.search input{flex:1;border:0;font:inherit;font-size:1rem;background:none;min-width:0;padding:.6rem 0}
.search input:focus{outline:none}
.filters{display:flex;gap:.4rem;flex-wrap:wrap;margin:0 0 1.1rem;padding:0;list-style:none}
.filters a{display:inline-flex;align-items:center;min-height:40px;font-size:.875rem;border:1px solid var(--line);background:#fff;border-radius:99px;padding:.35rem .9rem;text-decoration:none}
.filters a[aria-current]{background:var(--black);color:#fff;border-color:var(--black);font-weight:700}
.split{display:grid;grid-template-columns:minmax(0,1fr) 30rem;gap:1.2rem;align-items:start}
.split.solo{grid-template-columns:minmax(0,1fr)}
.fams{list-style:none;margin:0;padding:0}
.fam{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:0 0 .7rem;position:relative}
.fam a.open{display:block;padding:.95rem 1.1rem;text-decoration:none;border-radius:12px}
.fam a.open:hover{background:#f8f9f9}
.fam[aria-current=true]{outline:2px solid var(--black)}
.fam h3{margin:0;font-size:1rem}
.fam .meta{font-size:.875rem;color:var(--mute)}
.count{font-size:.875rem;color:var(--mute);margin:-.4rem 0 .7rem}
/* A family: one box, a header for the membership (period, total, who pays,
   how it stands) and a row per person inside it, each a member of its own. */
.fam.group{padding:0;overflow:hidden}
.fam .fhead{display:block;padding:.75rem 1.1rem .7rem;background:#f3f5f5;border-bottom:1px solid var(--line);text-decoration:none;color:inherit}
.fam .fhead:hover{background:#e9ecec}
.fam .ftag{display:flex;align-items:center;gap:.4rem;font-weight:700;font-size:.875rem}
.fam .ftag svg{width:1.05rem;height:1.05rem;flex:none}
.fam .fhead .meta{display:block}
.fam .fhead .chips{margin-top:.4rem}
.mems{list-style:none;margin:0;padding:0}
.mem + .mem{border-top:1px solid var(--line)}
.mem a.open{border-radius:0;padding:.8rem 1.1rem .8rem 2.1rem;position:relative}
.mem a.open::before{content:"";position:absolute;left:1.1rem;top:0;bottom:0;border-left:2px solid var(--line)}
.mem:last-child a.open{border-radius:0 0 12px 12px}
.none{color:var(--mute);padding:1rem 0}
.task .note{font-style:italic}
.task .btns{display:flex;flex-wrap:wrap;gap:.4rem;align-items:flex-start}
.task .btns form{margin:0;display:flex;gap:.4rem;align-items:center;flex-wrap:wrap}
.tin{min-height:40px;border:1.5px solid var(--line);border-radius:8px;padding:.35rem .55rem;font:inherit;font-size:.875rem;background:#fff;color:var(--black)}
/* Transición: the name and its facts take the row's full width; the buttons
   sit on their own line under them, never squeezed beside the text. */
.tasks.tr .task{display:grid;grid-template-columns:38px minmax(0,1fr);column-gap:.9rem;row-gap:.6rem;align-items:start}
.tasks.tr .task .btns{grid-column:2;justify-content:flex-start;align-items:center}
.tasks.tr .tx span{overflow-wrap:anywhere}
.tasks.tr .btn{min-height:40px;padding:.4rem .8rem;font-size:.875rem}
.fix{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem}
.fix[open]{flex-basis:100%;background:var(--paper);border-radius:8px;padding:.4rem .6rem}
.fix summary{cursor:pointer;font-size:.875rem;font-weight:700;min-height:40px;display:flex;align-items:center;padding:0 .3rem;text-decoration:underline;text-underline-offset:.15em}
.fix[open] summary{text-decoration:none}
.fix form{margin:0}
.fix label{font-size:.875rem;color:var(--ink)}
.tasks.tr .btns form:has(input[type=email]){flex-basis:100%}
.tasks.tr .btns input[type=email]{flex:1;min-width:12rem}
code{font:.875em ui-monospace,Menlo,monospace;background:var(--greybg);border-radius:4px;padding:.05rem .3rem;overflow-wrap:anywhere}
.tl small{color:var(--mute)}
.btn.quiet{background:none;border-color:transparent;color:var(--mute);text-decoration:underline;text-underline-offset:.15em}.btn.quiet:hover{background:var(--paper);color:var(--black)}
/* Registro: one difference, the sheet's value beside the panel's. */
.vs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.4rem;margin:.5rem 0 .2rem}
.vs div{background:var(--paper);border-radius:8px;padding:.4rem .6rem;min-width:0}
.vs dt{font:600 .75rem/1 var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--mute);margin:0 0 .2rem}
.vs dd{margin:0;font-size:.875rem;overflow-wrap:anywhere}
.vs dd i{color:var(--mute)}
.tin.wide{min-width:16rem}
@media (max-width:600px){.vs{grid-template-columns:minmax(0,1fr)}.tin.wide{min-width:0;width:100%}.fix form label{flex-basis:100%}}
.kv.stack{grid-template-columns:minmax(0,1fr) auto}
.kv.stack dd{font-variant-numeric:tabular-nums}

.top .sheetlink{display:inline-flex;align-items:center;gap:.4rem;color:#fff;font-size:.875rem;text-decoration:none;border:1px solid rgba(255,255,255,.3);border-radius:8px;padding:.35rem .6rem;min-height:36px}
.top .sheetlink:hover{background:rgba(255,255,255,.1)}
.top .sheetlink svg{width:17px;height:17px;flex:none}
.top .role{font:600 .75rem/1 var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--yellow)}
.done-list{margin:0;padding:.9rem 1.1rem;font-size:.875rem;color:var(--ink)}

.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;position:sticky;top:1rem}
/* Taller than the window it stuck there, its last buttons only in reach at the end of the whole list. */
@media (min-width:1100px){.panel{max-height:calc(100vh - 2rem);overflow-y:auto}}
.back{display:inline-flex;align-items:center;gap:.3rem;margin:0 0 .8rem;font-weight:700;min-height:40px}
.back svg{width:18px;height:18px;flex:none}
.ph{padding:1.1rem 1.3rem;border-bottom:1px solid var(--line2)}
.ph h2{margin:0 0 .2rem;font:600 1.375rem/1.2 var(--display)}
.ph p{margin:0;font-size:.875rem;color:var(--mute);overflow-wrap:anywhere}
.ph .tel{white-space:nowrap}
.person .fee{font-size:.875rem;color:var(--ink)}
.pb{padding:1rem 1.3rem}
.pb>form .btn{white-space:normal}
.pb h3{font:600 .75rem/1 var(--display);letter-spacing:.12em;text-transform:uppercase;color:var(--mute);margin:1.1rem 0 .6rem}
.pb h3:first-child{margin-top:0}
.people{list-style:none;margin:0;padding:0}
.person{display:grid;grid-template-columns:auto 1fr;gap:.15rem .8rem;padding:.75rem 0;border-bottom:1px solid var(--line2)}
.person:last-child{border-bottom:0}
.person .av{grid-row:span 4}
.person b{font-size:1rem}
.person .do{display:flex;gap:.4rem;flex-wrap:wrap;margin:.45rem 0 0}
.person .do form{margin:0}
.person .do .btn{min-height:40px;padding:.4rem .8rem;font-size:.875rem}
.kv{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1rem;font-size:.875rem;margin:0}
.kv dt{color:var(--mute)}
.kv dd{margin:0;font-weight:700;text-align:right}
.tl{list-style:none;margin:0;padding:0;border-left:2px solid var(--line);font-size:.875rem}
.tl li{position:relative;padding:0 0 .6rem .9rem;color:var(--ink)}
.tl li::before{content:"";position:absolute;left:-.4rem;top:.45rem;width:.6rem;height:.6rem;border-radius:50%;background:var(--black);border:2px solid var(--black)}
.tl li.g::before{background:var(--green);border-color:var(--green)}
.tl li.r::before{background:var(--red);border-color:var(--red)}
.tl time{color:var(--mute);margin-right:.35rem;font-size:.875rem}
.actions{display:grid;grid-template-columns:minmax(0,1fr);gap:.5rem;padding:1rem 1.3rem;border-top:1px solid var(--line2);background:#f8f9f9}
.actions .btn{width:100%;justify-content:flex-start;white-space:normal;text-align:left}
.actions p{margin:.2rem 0 0;font-size:.875rem;color:var(--mute)}
@media (max-width:400px){.actions{padding:.8rem}.actions .btn{font-size:.875rem;padding:.5rem .6rem}.actions .btn svg{display:none}}

.sheet{max-width:34rem;margin:1rem auto;background:#fff;border:1px solid var(--line);border-radius:20px;padding:1.4rem 1.3rem 1.3rem;box-shadow:0 12px 32px rgba(17,19,20,.18)}
.sheet h1{margin:0 0 .6rem;font:600 1.375rem/1.25 var(--display)}
.sheet p{margin:0 0 .9rem;color:var(--ink)}
.sheet .sum{background:var(--paper);border-radius:12px;padding:.7rem .95rem;margin:0 0 1.1rem}
.sheet .sum div{display:flex;justify-content:space-between;gap:1rem;padding:.2rem 0}
.sheet .sum b{white-space:nowrap}
.sheet form{margin:0 0 .55rem}
.sheet .btn.alt{width:100%}

.login{max-width:26rem;margin:2rem auto}
.login .card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:1.4rem}
.login h1{font:600 1.375rem/1.25 var(--display);margin:0 0 .4rem}
.login p{font-size:1rem;color:var(--ink);margin:0 0 1rem}
.login label{display:block;font-weight:700;font-size:.875rem;margin:0 0 .3rem}
.login input{display:block;width:100%;border:1.5px solid #7b878c;border-radius:8px;padding:.7rem .8rem;margin:0 0 1rem;font:inherit;font-size:1rem}
.login input.code{font:700 1.75rem/1 ui-monospace,Menlo,monospace;letter-spacing:.35em;text-align:center}
.login .note{font-size:.875rem;color:var(--mute);text-align:center;margin:1rem 0 0}
.login .again{display:block;text-align:center;margin:1rem 0 0;font-size:.875rem}
.login .err{color:var(--red);font-weight:700}

.faq{max-width:46rem}
.faq details{background:#fff;border:1px solid var(--line);border-radius:12px;margin:0 0 .6rem}
.faq summary{cursor:pointer;padding:.9rem 1.1rem;font-weight:700;min-height:44px}
.faq details>div{padding:0 1.1rem 1rem;color:var(--ink)}
.faq details>div p{margin:0 0 .6rem}
.faq details>div ul,.faq details>div ol{margin:0 0 .6rem;padding-left:1.2rem}
.faq details>div li{margin:0 0 .35rem}
.faqh{font:600 1.125rem/1.3 var(--display);margin:1.6rem 0 .7rem}
.news{max-width:46rem;background:var(--bluebg);border-radius:12px;padding:.9rem 1.1rem}
.news .faqh{margin:0 0 .5rem}
.news ul{list-style:none;margin:0;padding:0;display:grid;gap:.5rem}
.news li{display:grid;grid-template-columns:7.5rem minmax(0,1fr);gap:0 .8rem}
.news time{color:var(--mute);font-size:.875rem;padding-top:.1rem}
@media (max-width:599px){.news li{grid-template-columns:minmax(0,1fr)}}
/* Instructores: a student's amount, how a total is reached, the running total. */
.amt{white-space:nowrap;font-variant-numeric:tabular-nums}.amt.zero{color:var(--mute);font-weight:400}
.insfoot{padding:.8rem 1.1rem;border-top:1px solid var(--line2);background:#f8f9f9}
.insd summary{cursor:pointer;display:inline-flex;align-items:center;min-height:32px;font-size:.875rem;text-decoration:underline;color:var(--ink)}
.inssum{padding:.3rem 0 .2rem;font-size:.875rem;max-width:22rem;column-gap:0}.inssum dt{padding-right:1rem}.inssum .tot{border-top:1px solid var(--line);padding-top:.35rem}
.insgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,26rem),1fr));gap:0 1.1rem;align-items:start}
.kv dd{font-variant-numeric:tabular-nums}
.ext-link{display:flex;width:max-content;align-items:center;min-height:32px;font-size:.875rem;color:var(--ink)}
.insx{margin:0;padding:.6rem 1.1rem .8rem;font-size:.875rem;line-height:2}
.extract{max-width:46rem}.exthead{padding:1rem 1.1rem 0}.exthead h1{font:600 1.375rem/1.25 var(--display);margin:.6rem 0}.exthead p{margin:0 0 .8rem;font-size:.875rem}
.extract .none{padding:.4rem 1.1rem .8rem;margin:0}.exttable{overflow-x:auto;padding:0 1.1rem}.exttable table{width:100%;border-collapse:collapse;font-size:.875rem;font-variant-numeric:tabular-nums}
.exttable th,.exttable td{padding:.45rem .35rem;border-bottom:1px solid var(--line2);text-align:right;vertical-align:top;white-space:nowrap}
.exttable th{color:var(--mute);font-weight:400}.exttable :is(th,td):nth-child(-n+2){text-align:left}.exttable td:nth-child(2){white-space:normal;width:100%}
.exttable :is(th,td):first-child{padding-left:0}.exttable :is(th,td):last-child{padding-right:0;font-weight:700}.exttable tfoot td{font-weight:700;border-bottom:0}
.extnote{margin:0;padding:.7rem 1.1rem 1rem;font-size:.75rem;color:var(--mute)}
@media (max-width:420px){.exttable{padding:0 .7rem}.exttable table{font-size:.75rem}.exttable th,.exttable td{padding:.4rem .2rem}}
@media print{.top,.nav,.skip,.toast,.noprint{display:none!important}html,body{background:#fff!important;min-height:0!important}main{margin:0!important;padding:0!important;max-width:none;min-height:0!important}.extract{border:0;box-shadow:none;max-width:none}.exttable table{font-size:.8rem}}
/* Dinero: a column a month. */
.stats.money4 .stat b{font-size:1.375rem}
.chart{padding:.9rem 1.1rem 1rem}
.legend{display:flex;flex-wrap:wrap;gap:.3rem 1.1rem;list-style:none;margin:0 0 .6rem;padding:0;font-size:.875rem;color:var(--ink)}
.legend li::before{content:"";display:inline-block;width:.7rem;height:.7rem;border-radius:4px;margin-right:.4rem;vertical-align:-.05rem}
.b{--c:#1a87b5}.s{--c:#7a3f98}.c{--c:#c98500}.g{--c:#5c7a29}.o{--c:#7b878c}.n{--c:#111314}
.legend li::before,.bars span{background:var(--c)}
.legend .soon::before,.bars .soon{background:repeating-linear-gradient(135deg,var(--c,#7b878c) 0 2.5px,#fff 2.5px 5px)}
.legend .soon::before{box-shadow:inset 0 0 0 1px #7b878c}
.plotbox{overflow-x:auto}
.plot{position:relative;height:16rem;padding:1.4rem 0 1.5rem 2.9rem}
.axis{position:absolute;inset:1.4rem 0 1.5rem 2.9rem}
.axis span{position:absolute;left:0;right:0;border-top:1px solid var(--line2)}.axis span:first-child{border-color:#7b878c}
.axis b{position:absolute;right:100%;top:0;transform:translateY(-50%);padding-right:.5rem;font-weight:400;font-size:.75rem;color:var(--mute);font-variant-numeric:tabular-nums;white-space:nowrap}
.cols12{position:relative;display:flex;height:100%;list-style:none;margin:0;padding:0}
.col{flex:1 0 2.6rem;min-width:0;max-width:7rem}
.col a{display:block;height:100%;position:relative;color:inherit;text-decoration:none;border-radius:4px}
.col a:hover{background:var(--paper)}.col a[aria-current]{background:#e9ecec}
.col a:focus-visible{outline-offset:-3px}
.col i{visibility:hidden}.col a[aria-current] i,.col a:hover i,.col a:focus-visible i{visibility:visible}
.bars{height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}
.bars{position:relative}
.bars span{width:min(24px,62%);flex:none;margin-top:2px;min-height:2px}
.bars .soon{box-shadow:inset 0 0 0 1.5px var(--c)}
.bars span:first-of-type{border-radius:4px 4px 0 0}
.bars i{font:700 .75rem/1.3 inherit;font-style:normal;font-weight:700;font-size:.75rem;white-space:nowrap}
.col small{position:absolute;left:50%;top:100%;transform:translateX(-50%);padding-top:.3rem;font-size:.75rem;color:var(--mute)}
.col.now small,.col a[aria-current] small{color:var(--black);font-weight:700}
.task.mon{align-items:flex-start;flex-wrap:nowrap}
.hello+nav .filters{margin:.6rem 0 1rem}
[data-g][hidden]{display:none}
.filters.seg{margin:0 0 .8rem}
.say{margin:0 0 .7rem;font-size:.875rem;color:var(--ink)}
.month{border-top:1px solid var(--line2);background:#f8f9f9;padding:1rem 1.1rem}
.month h3{margin:0;font:600 1.125rem/1.3 var(--display)}
.when{margin:0 0 .4rem;font-size:.875rem;color:var(--mute)}
.mcols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr));gap:1rem 2.5rem}.month .inssum{max-width:26rem}.inssum .in{font-size:.875rem;font-weight:400}.inssum dt.in{padding-left:.9rem}
.go{margin:.6rem 0 0;font-size:.875rem}
.foot{margin:0;padding:.8rem 1.1rem;font-size:.875rem;color:var(--ink)}
.mini.lite{font-weight:400}
.insd.wide{border-top:1px solid var(--line2)}.insd.wide>summary{padding:.4rem 1.1rem;min-height:44px}
.scroll{overflow-x:auto}.insgrid>*{min-width:0}
.tbl{width:100%;border-collapse:collapse;font-size:.875rem;font-variant-numeric:tabular-nums}
.tbl th,.tbl td{padding:.55rem .8rem;text-align:right;white-space:nowrap;border-top:1px solid var(--line2)}
.tbl th:first-child{text-align:left;padding-left:1.1rem;font-weight:700}.tbl td:last-child,.tbl thead th:last-child{padding-right:1.1rem}
.tbl thead th{font-size:.875rem;font-weight:700;color:var(--mute);border-top:0}
.tbl tfoot th,.tbl tfoot td{font-weight:700;border-top:1px solid #7b878c}
.pickers{display:flex;flex-wrap:wrap;gap:.7rem;align-items:flex-end;margin:0 0 1.2rem}
.pickers label{display:grid;gap:.2rem;font-size:.875rem;font-weight:700;flex:1 1 11rem;max-width:18rem}
.pickers .tin{min-height:44px;font-size:1rem;width:100%;border-color:#7b878c}
.paybox{display:flex;align-items:center;justify-content:space-between;gap:.6rem 1rem;flex-wrap:wrap;padding:.8rem 1.1rem;border-top:1px solid var(--line2)}
.paybox p{margin:0;font-size:.875rem;color:var(--ink);flex:1 1 12rem}.paybox p b{display:block;font-size:1rem;color:var(--black)}
.paybox.on{background:var(--olivebg)}
.btn:disabled{background:var(--greybg);border-color:#8a9499;color:var(--grey);cursor:not-allowed}
.stats.money3{grid-template-columns:repeat(3,1fr)}.stats.money3 .stat b{font-size:1.375rem}
.mini{margin:.7rem 0 .1rem;font-size:.875rem;font-weight:700}
.none.pad{padding:1rem 1.1rem}
@media (forced-colors:active){.bars span,.legend li::before{forced-color-adjust:none}}
h1.page{font:600 1.375rem/1.2 var(--display);margin:0 0 1rem}

@media (max-width:1099px){
  .split{grid-template-columns:minmax(0,1fr)}
  .split.detail .list{display:none}
  .panel{position:static}
}
@media (min-width:1100px){ .back{display:none} }
@media (max-width:899px){
  body{padding-bottom:76px}
  /* A control scrolled into view, by Tab or by a script, clears the tab bar
     instead of landing under it (WCAG 2.4.11). */
  html{scroll-padding-bottom:84px}
  .nav{position:fixed;left:0;right:0;bottom:0;z-index:5;background:#fff;border-top:1px solid var(--line);display:grid;grid-template-columns:repeat(var(--tabs,4),minmax(0,auto));padding:.3rem 0 calc(.4rem + env(safe-area-inset-bottom))}
  .nav a{flex-direction:column;gap:.1rem;color:var(--mute);font-size:.75rem;border:0;padding:.3rem 0;position:relative}
  .nav a[aria-current=page]{color:var(--black);border:0}
  .nav svg{width:22px;height:22px}
  .nav .n{position:absolute;top:0;left:min(calc(50% + 6px),calc(100% - 1.55rem));font-size:.75rem;padding:.15rem .35rem;background:var(--black);color:#fff}
  .nav a[aria-current=page] .n{background:var(--black);color:var(--yellow)}
  .stats{grid-template-columns:repeat(2,1fr)}
  .stats.money3{grid-template-columns:repeat(2,minmax(0,1fr))}.stats.money3 .stat:last-child{grid-column:1/-1}
  .stats.money3 .stat b,.stats.money4 .stat b{font-size:1.125rem}
  .col i{visibility:visible;font-size:.75rem;letter-spacing:-.02em}
  .top .who{display:none}
  .nav a{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .top .sheetlink span:not(.sr){display:none}
  /* Under 16px an iPhone zooms the page on focus. */
  .tin,.pickers .tin{font-size:1rem}
  .how summary{padding:.55rem 0}
}
@media (max-width:599px){
  .task{flex-wrap:wrap;row-gap:.55rem}
  .task .btns{flex-basis:100%;justify-content:flex-start;padding-left:calc(38px + .9rem)}
  .tasks.tr .task .btns{grid-column:1 / -1;padding-left:0}
  .stat b{font-size:1.375rem}
  h1.hello{font-size:1.375rem}
  .cols{columns:1}
}
@media (prefers-reduced-motion:no-preference){ .btn,.fam a.open{transition:background .12s cubic-bezier(.2,.7,.2,1)} }
`;
