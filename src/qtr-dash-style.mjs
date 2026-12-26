// qtr-dash-style.mjs - the dashboard stylesheet. Local system fonts only.

export const DASH_STYLE = String.raw`
:root{--bg:#f7f6f1;--paper:#fffefa;--panel:#fffefa;--fg:#23251f;--dim:#65675f;--edge:#dedfd5;--rail:#1d211f;--accent:#f1be56;--gold-ink:#845312;--ok:#266548;--warn:#8a510c;--bad:#a03429;--display:Georgia,'Iowan Old Style',serif;--sans:'Segoe UI Variable Text','Segoe UI','Helvetica Neue',sans-serif;--mono:'Cascadia Mono',Consolas,monospace}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 var(--sans)}
h1,h2,h3,h4,p{margin:0}
h2{font:400 22px/1.25 var(--display);letter-spacing:-.01em}
h3{font-size:15px;font-weight:600}
svg.icon{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
:focus-visible{outline:2px solid var(--gold-ink);outline-offset:3px}
.rail :focus-visible,.ticket :focus-visible{outline-color:var(--accent)}
.page-title:focus-visible{outline:0;text-decoration:underline;text-decoration-color:var(--gold-ink);text-underline-offset:5px;text-decoration-thickness:2px}

/* controls */
button,input,select,textarea{font:inherit;color:inherit}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:8px 18px;border:1px solid #828575;border-radius:10px;background:var(--paper);color:var(--fg);font-weight:600;font-size:14px;cursor:pointer;text-decoration:none;text-align:center}
.btn:hover{border-color:var(--fg)}
.btn:disabled{opacity:.55;cursor:default}
.btn.gold{background:var(--accent);border-color:var(--accent);color:#23251f}
.btn.gold:hover{background:#f6cb74}
.btn.dark{background:var(--fg);border-color:var(--fg);color:var(--paper)}
.btn.dark:hover{background:#383b32}
.btn.outline{background:transparent;border-color:#828575}
.btn.small{min-height:32px;padding:4px 12px;font-size:13px;border-radius:9px}
.link{background:none;border:0;padding:6px 0;min-height:32px;color:var(--gold-ink);font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.link:hover{text-decoration:underline}
label{display:block;font-size:13px;font-weight:600;color:var(--dim);margin:14px 0 6px}
input:not([type=checkbox]):not([type=file]),select,textarea{width:100%;min-height:42px;padding:9px 12px;border:1px solid #828575;border-radius:10px;background:#fff;color:var(--fg)}
textarea{resize:vertical;line-height:1.45}
input:focus,select:focus,textarea:focus{border-color:var(--gold-ink)}
input[type=checkbox]{appearance:none;width:20px;height:20px;flex:none;margin:0;border:1.5px solid #828575;border-radius:6px;background:#fff;cursor:pointer;display:inline-grid;place-content:center}
input[type=checkbox]:checked{background:var(--ok);border-color:var(--ok)}
input[type=checkbox]:checked::after{content:'';width:10px;height:5px;border:2px solid #fff;border-top:0;border-right:0;transform:rotate(-45deg) translate(1px,-1px)}
label.check{display:flex;align-items:center;gap:10px;color:var(--fg);font-weight:400;font-size:14px}
input[type=file]{display:block;width:100%;padding:12px;border:1.5px dashed #828575;border-radius:12px;background:#fbfaf5;color:var(--dim);font-size:13px;cursor:pointer}
input[type=file]::file-selector-button{font:600 13px var(--sans);margin-right:12px;min-height:34px;padding:5px 14px;border:1px solid var(--fg);border-radius:9px;background:var(--fg);color:var(--paper);cursor:pointer}
details>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;min-height:44px;font-weight:600}
details>summary::-webkit-details-marker{display:none}
details>summary::before{content:'';width:7px;height:7px;border-right:1.7px solid var(--gold-ink);border-bottom:1.7px solid var(--gold-ink);transform:rotate(-45deg);transition:transform .15s;flex:none}
details[open]>summary::before{transform:rotate(45deg)}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px}
.msg{color:var(--dim);font-size:13px;overflow-wrap:anywhere}
.msg:empty{display:none}
.msg.bad,.bad{color:var(--bad)}
.warn{color:var(--warn)}.ok{color:var(--ok)}
#verified{margin-bottom:14px}
.mono{font-family:var(--mono);font-size:12px;color:var(--dim);overflow-wrap:anywhere}
.eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
.pre{white-space:pre-wrap;overflow-wrap:anywhere}
.chip{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border:1px solid var(--edge);border-radius:99px;font-size:12px;color:var(--dim);max-width:100%;overflow-wrap:anywhere}
.chip.ok{color:var(--ok);border-color:#b6cdbd;background:#eef4ee}
.chip.warn{color:var(--warn);border-color:#e3c894;background:#fbf2df}
.chip.bad{color:var(--bad);border-color:#e0b1aa;background:#fbeceb}
.notice{display:flex;gap:10px;align-items:flex-start;margin:0 0 16px;padding:12px 16px;border-radius:12px;border:1px solid #e3c894;background:#fbf2df;color:var(--warn);overflow-wrap:anywhere}
.notice.bad{border-color:#e0b1aa;background:#fbeceb;color:var(--bad)}
.notice.plain{border-color:var(--edge);background:var(--paper);color:var(--dim)}
.notice>div{min-width:0;flex:1}
.empty{padding:22px;color:var(--dim)}

/* surfaces */
.card{background:var(--paper);border:1px solid var(--edge);border-radius:14px;padding:clamp(18px,2.4vw,28px);margin-bottom:18px;min-width:0}
.card>details>summary{margin:-4px 0}
details.card{padding-top:12px;padding-bottom:12px}
details.card[open]{padding-bottom:24px}
.list{background:var(--paper);border:1px solid var(--edge);border-radius:14px;overflow:hidden}
.item{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 18px;border-bottom:1px solid var(--edge);min-width:0;overflow-wrap:anywhere}
.item:last-child{border-bottom:0}
.item .grow{flex:1;min-width:160px}
.card .item{padding-inline:0}

/* shell */
.shell{min-height:100vh;display:grid;grid-template-columns:226px minmax(0,1fr)}
.rail{position:sticky;top:0;align-self:start;height:100vh;height:100dvh;overflow-y:auto;color:#eaece6;background:var(--rail);display:flex;flex-direction:column;padding:28px 18px 20px}
.brand{display:flex;align-items:center;gap:11px;padding:0 8px;color:#fff;font:400 21px var(--display);letter-spacing:.005em}
.brand svg{width:28px;height:28px;color:var(--accent)}
#railnav{display:flex;flex-direction:column;flex:1;margin-top:32px}
.navbtn{position:relative;display:flex;align-items:center;gap:12px;width:100%;min-height:42px;padding:8px 14px;margin-bottom:3px;border:0;border-radius:10px;background:none;color:#b9beb5;cursor:pointer;text-align:left;font-size:14px}
.navbtn:hover{color:#fff;background:#262b28}
.navbtn[aria-current=page]{color:#fff;background:#2d332f}
.navbtn[aria-current=page]::before{content:'';position:absolute;left:0;top:13px;bottom:13px;width:3px;border-radius:3px;background:var(--accent)}
.manage{margin-top:22px;border-top:1px solid #343a36;padding-top:12px}
#managebtn{justify-content:space-between;font-family:var(--mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase}
#managebtn svg{transition:transform .15s}
#managebtn[aria-expanded=true] svg{transform:rotate(90deg)}
.who{margin-top:auto;display:flex;align-items:center;gap:10px;padding-top:16px;border-top:1px solid #343a36}
.avatar{width:36px;height:36px;flex:none;border-radius:10px;display:grid;place-content:center;background:#353c37;color:var(--accent);font-weight:700;text-transform:uppercase}
.who div{flex:1;min-width:0;line-height:1.3}
.who b,.who small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.who small{color:#9da39a}
.iconbtn{display:grid;place-content:center;width:40px;height:40px;flex:none;border:1px solid #454c47;border-radius:10px;background:none;color:#eaece6;cursor:pointer}
.iconbtn:hover{background:#2d332f}
.menu-toggle{display:none}
.workspace{width:100%;max-width:1180px;margin-inline:auto;padding:32px clamp(26px,4vw,62px) 64px;min-width:0}
.view.enter{animation:enter .22s ease-out}
@keyframes enter{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
.pagehead{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:26px}
.pagehead>div{min-width:0}
.page-title{font:400 clamp(32px,3.3vw,46px)/1.1 var(--display);letter-spacing:-.035em;overflow-wrap:anywhere}
.actions{display:flex;gap:10px;flex-wrap:wrap}
.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:30px 0 12px}

/* ticket */
.ticket{position:relative;isolation:isolate;background:linear-gradient(115deg,#222925,#303931);color:#fffefa;border-radius:18px;overflow:hidden;padding:0;display:grid;grid-template-columns:minmax(0,1fr) 31%;min-height:290px}
.ticket-main{padding:clamp(24px,3vw,40px);display:flex;flex-direction:column;align-items:flex-start;min-width:0}
.ticket .eyebrow{display:flex;align-items:center;gap:10px;color:var(--accent)}
.ticket .when{color:#aeb6aa;letter-spacing:.06em;text-transform:none}
.ticket h2{margin-top:14px;font-size:34px;line-height:1.15;overflow-wrap:anywhere}
.ticket .label{margin-top:16px;font-size:12px;color:#aeb6aa}
.ticket .next{margin-top:3px;font-size:18px;line-height:1.45;max-width:52ch;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ticket .actions{margin-top:auto;padding-top:22px}
.ticket .btn.outline{color:#fffefa;border-color:#727c71}
.ticket .btn.outline:hover{border-color:#fffefa}
.ticket .msg{color:#d5dacf;margin-top:8px}
.stub{position:relative;border-left:2px dashed #69736a;display:grid;place-content:center;padding:22px}
.stub::before,.stub::after{content:'';position:absolute;left:-14px;width:26px;height:26px;border-radius:50%;background:var(--bg)}
.stub::before{top:-13px}.stub::after{bottom:-13px}
.stub svg{width:100%;max-width:264px;height:auto}

/* project board */
.project-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));gap:16px}
.project-card{display:flex;flex-direction:column;align-items:flex-start;gap:10px;min-width:0;padding:20px;border:1px solid var(--edge);border-radius:14px;background:var(--paper);text-align:left;cursor:pointer;overflow-wrap:anywhere}
.project-card>span{max-width:100%}
.project-card.attention{border-top:4px solid var(--accent);background:#fdf6e4}
.project-card:hover{border-color:var(--gold-ink);box-shadow:0 4px 14px #23251f14}
.project-card:focus-visible{outline:3px solid var(--gold-ink);outline-offset:2px}
.card-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;align-self:stretch}
.card-name{display:grid;min-width:0;gap:6px}
.completion{position:relative;display:grid;place-items:center;flex:0 0 56px;height:56px;font:600 14px var(--sans);font-variant-numeric:tabular-nums;color:var(--ok)}
.completion svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke-width:4}
.ring-track{stroke:#e2e5da}
.ring-value{stroke:currentColor}
.completion.untracked{color:var(--dim)}
.untracked .ring-track{stroke:#b9bcb0;stroke-width:2;stroke-dasharray:3 3}
.project-summary{display:flex;align-items:center;flex-wrap:wrap;gap:14px 28px;padding:14px 18px;margin-bottom:18px;background:var(--paper);border:1px solid var(--edge);border-radius:14px}
.summary-count{display:flex;align-items:center;gap:14px;min-width:0}
.summary-holds{flex:1 1 260px;min-width:0;color:var(--gold-ink);overflow-wrap:anywhere}
.summary-holds ul{margin:3px 0 0;padding-left:18px}
.project-summary.attention{background:#fdf6e4;border-color:#e3c894}
.card-label{font-size:12px;font-weight:600;color:var(--gold-ink)}
.card-title{font:400 22px/1.25 var(--display);letter-spacing:-.01em}
.card-title .chip{font:12px var(--sans);letter-spacing:0;vertical-align:middle}
.card-line{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;color:var(--dim)}
.card-steps{align-self:stretch;margin-top:auto;padding-top:4px;font-size:13px;color:var(--dim)}
.card-foot{display:flex;justify-content:space-between;align-items:center;align-self:stretch;font-size:13px;color:var(--dim)}
.filebtn:focus-visible{outline-offset:-3px}
.skip{position:absolute;left:-9999px}
.skip:focus{left:12px;top:12px;z-index:20;padding:10px 16px;border:2px solid var(--gold-ink);border-radius:10px;background:var(--paper);color:var(--fg)}
.keyhint{margin:18px 8px 0;font-size:12px;color:#9da39a}
kbd{font:11px var(--mono);padding:1px 6px;border:1px solid #69736a;border-radius:5px}
.history{margin:0 0 12px;padding:0;list-style:none}
.history li{padding:12px 0 12px 14px;border-left:3px solid var(--edge);margin-bottom:10px;overflow-wrap:anywhere}
.codebox{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.codebox label{margin:0}
.codebox input{width:170px!important}

/* project view */
.crumb{display:flex;align-items:center;gap:10px;color:var(--dim);font-size:13px;margin-bottom:14px;flex-wrap:wrap}
.lead{margin-top:8px;color:var(--dim);max-width:68ch;overflow-wrap:anywhere}
.sheet{border-top:4px solid var(--accent)}
.sheet .nextstep{margin:6px 0 20px;font:400 clamp(21px,2.2vw,27px)/1.35 var(--display);overflow-wrap:anywhere}
.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;padding:18px 0;border-top:1px solid var(--edge)}
.facts p:last-child{overflow-wrap:anywhere;white-space:pre-wrap;margin-top:5px}
.sheet details{border-top:1px solid var(--edge);padding:4px 0}
.sheet details details{border-top:0}
.sheet details.action{border-top:0;padding:0}
.sheet details.action>summary{display:none}
.sheet details.action[open]{border-top:1px solid var(--edge);margin-top:14px;padding-top:16px}
.sheet form{padding-bottom:12px}
.sheet .row{margin-bottom:6px}
.sheet pre,#pvtext{white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;padding:14px;margin:0 0 12px;border:1px solid var(--edge);border-radius:10px;background:#f8f7f0;font:12px/1.55 var(--mono)}
textarea#pvtext{width:100%;min-height:300px}
.save{display:inline-flex;align-items:center;min-height:40px;margin:10px 10px 0 0;padding:8px 18px;border:1px solid var(--fg);border-radius:10px;color:var(--fg);font-weight:600;font-size:14px;text-decoration:none;background:var(--paper)}
.step{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--edge)}
.step:last-child{border-bottom:0}
.step label{margin:0;flex:1;min-width:0;color:var(--fg);font-size:15px;font-weight:400;overflow-wrap:anywhere;cursor:pointer}
.step small{display:block;color:var(--dim)}
.filebtn{display:flex;align-items:center;gap:12px;width:100%;min-height:40px;padding:6px 4px;border:0;border-bottom:1px solid var(--edge);background:none;text-align:left;cursor:pointer}
.filebtn:hover{background:#faf8ef}
.filebtn span:nth-child(2){flex:1;min-width:0;overflow-wrap:anywhere}
.scroll{max-height:280px;overflow:auto}
.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px}
.form-grid .wide{grid-column:1/-1}
.inline{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px;min-width:0;max-width:100%}
.inline input:not([type=checkbox]),.inline select{width:auto;flex:1 1 130px;min-width:0}

/* step editor */
#briefbox{margin-top:18px;padding-top:6px;border-top:1px solid var(--edge)}
fieldset{margin:18px 0 12px;padding:0;border:0;min-width:0}
legend{padding:0;font:400 19px var(--display)}
.editstep{padding:10px 0;border-bottom:1px solid var(--edge)}
.editstep .fields{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) auto;gap:12px;align-items:end}
.editstep label{margin:0}
.editstep label span{display:block;margin-bottom:6px}
.editstep .removed{display:flex;gap:12px;align-items:center;flex-wrap:wrap}

/* sign in */
.signin{min-height:100vh;display:grid;place-content:center;padding:24px}
.signin-box{width:min(420px,calc(100vw - 32px));overflow:hidden;border:1px solid var(--edge);border-radius:18px;background:var(--paper);box-shadow:0 18px 50px -30px #23251f66}
.signin-art{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:24px 30px;background:linear-gradient(115deg,#222925,#303931);color:#fff;border-bottom:2px dashed #69736a}
.signin-art svg.art{width:128px;height:auto}
.signin form{padding:14px 30px 30px}
.signin h1{margin:8px 0;font:400 26px/1.2 var(--display);overflow-wrap:anywhere}
.security-card p{margin:10px 0;max-width:66ch}.security-card input,.security-card textarea{max-width:32rem;display:block}.security-card svg{display:block;margin-top:16px}.security-card button{margin-top:10px}
.signin .msg:empty{margin:0}
.signin label.check{min-height:32px}
@media(max-width:420px){.signin{padding:12px}.signin-art,.signin form{padding:16px}.signin-art svg.art{display:none}.signin-box{width:calc(100vw - 24px)}}
.scan-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 12px;color:var(--fg)}
.scan-head span{font:13px var(--mono);color:var(--dim)}
.scan progress,#openstatus progress{display:block;accent-color:var(--ok);width:100%;height:12px;margin-top:8px}
#openstatus{width:min(340px,calc(100vw - 32px))}
.scan-result details{margin-top:6px;font-size:14px}
.scan-result summary{cursor:pointer;font-weight:600}
.scan-result .mono{font-size:12px;overflow-wrap:anywhere;padding:6px 0}
.release-info{display:grid;gap:4px;margin:18px 8px 0;color:#c0c7bf;font-size:13px;min-width:0;overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr)}
.release-info summary{cursor:pointer;color:var(--accent)}
.release-info p,.release-info code{display:block;margin:6px 0}
.release-info code{color:var(--paper);font-size:12px;user-select:all}
.release-info button,.release-info a{background:none;border:none;padding:0;color:var(--accent);text-decoration:underline;text-underline-offset:3px;text-align:left;cursor:pointer}
.release-info #installupdate{background:var(--accent);color:var(--rail);padding:9px 12px;border-radius:8px;text-align:center;text-decoration:none;font-weight:700}
@media(forced-colors:active){:focus-visible{outline:3px solid Highlight!important}.btn{border:1px solid ButtonText}}
.signin .btn{width:100%;margin-top:22px}
.signin code{display:block;margin-top:10px;padding:12px;border-radius:10px;background:#f4f1e4;font:12px/1.6 var(--mono);overflow-wrap:anywhere}
.feedback-invite{padding:16px clamp(16px,6vw,30px);border-top:1px dashed var(--edge);background:#f8f5e9;font-size:14px}
.feedback-invite .link{margin-top:4px}
#loginform[hidden]+.feedback-invite{display:none}
.feedback-box{width:min(520px,calc(100vw - 28px));max-height:90dvh;overflow:auto;padding:clamp(16px,4vw,28px);border:1px solid var(--edge);border-radius:16px;background:var(--paper);color:var(--fg);overflow-wrap:anywhere}
.feedback-box::backdrop{background:#12181299}
.feedback-box h2{margin-top:6px;font-size:26px}
.feedback-box p:not(.eyebrow){margin-top:10px}
.feedback-box textarea{display:block}
.feedback-box .link{min-height:40px}
@media(max-width:420px){.feedback-box .row>*{width:100%;justify-content:center}}
.boot{padding:60px 24px;text-align:center;color:var(--dim)}

@media(max-width:800px){
  .shell{display:block}
  .rail{position:sticky;z-index:5;height:auto;max-height:100dvh;padding:10px 16px}
  .brand{padding:0;min-height:42px}
  .menu-toggle{display:grid;position:absolute;right:16px;top:11px}
  #railnav{display:none;margin-top:12px}
  .rail.open #railnav{display:flex}
  .who{margin-top:18px}
  .keyhint{display:none}
  .workspace{padding:22px 16px 48px}
  .ticket{grid-template-columns:minmax(0,1fr);min-height:0}
  .stub{display:none}
  .ticket h2{font-size:28px}
  .facts,.form-grid{grid-template-columns:minmax(0,1fr);gap:14px}
  .form-grid{gap:0}
  .editstep .fields{grid-template-columns:minmax(0,1fr);gap:8px}
  .editstep .fields .link{justify-self:start}
}
@media(forced-colors:active){input[type=checkbox]{appearance:auto}input[type=checkbox]::after{display:none}.navbtn[aria-current=page]{border:1px solid}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
