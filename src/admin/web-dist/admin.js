function n(e){return String(e??"").replace(/[&<>"']/g,t=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[t])}function Me(e){const t=String(e||"");return t.length<=12?t?"••••":"":t.slice(0,10)+"…"+t.slice(-4)}function ee(e){if(!e)return"—";const t=new Date(e);return Number.isNaN(t.getTime())?"—":t.toLocaleString("zh-CN",{hour12:!1})}function J(e){return Math.round(Number(e)||0).toLocaleString("zh-CN")}function ne(e){const t=Number(e);return!Number.isFinite(t)||t<=0?"—":t<1e3?t+" ms":t<6e4?(t/1e3).toFixed(1)+" s":Math.floor(t/6e4)+" 分 "+Math.round(t%6e4/1e3)+" 秒"}function dt(e){const t=String(e??"");return t===""?"''":/^[A-Za-z0-9_.:\/-]+$/.test(t)?t:"'"+t.replace(/'/g,"'\\''")+"'"}const rt={overview:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',accounts:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',keys:'<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 7.8-7.8"/><path d="m16 7 3 3"/><path d="m19 4 3 3"/>',config:'<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',models:'<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',test:'<circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8"/>',status:'<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',refresh:'<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5"/>',logout:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',menu:'<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>',qr:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M20 14v3"/><path d="M14 20h3"/><path d="M20 20h1"/>',plus:'<path d="M12 5v14"/><path d="M5 12h14"/>',close:'<path d="M6 6l12 12"/><path d="M18 6 6 18"/>',copy:'<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',chevron:'<path d="m6 9 6 6 6-6"/>',check:'<path d="m5 12 4.5 4.5L19 7"/>',trash:'<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',server:'<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01"/><path d="M6 17h.01"/>',shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',manual:'<path d="M4 5h16v14H4z"/><path d="M8 9h8"/><path d="M8 13h5"/>',up:'<path d="m18 15-6-6-6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',route:'<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',stream:'<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',chart:'<path d="M3 3v18h18"/><path d="M7 16v-5"/><path d="M12 16V7"/><path d="M17 16v-8"/>',layers:'<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'};function I(e,t=""){return'<svg class="icon '+t+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(rt[e]||"")+"</svg>"}const a=(e,t=document)=>t.querySelector(e),te=(e,t=document)=>Array.from(t.querySelectorAll(e));function D(e,t=!1){const s=document.createElement("div");t&&(s.className="err"),s.innerHTML=I(t?"close":"check","sm")+"<span>"+n(e)+"</span>",a("#toast").appendChild(s),setTimeout(()=>s.remove(),3200)}function X(e){D(String(e?.message||e||"操作失败"),!0)}function je(e){const t=document.createElement("textarea");t.value=e,document.body.appendChild(t),t.select();try{document.execCommand("copy"),D("已复制")}catch{D("复制失败，请手动选择复制",!0)}t.remove()}function $e(e){if(navigator.clipboard?.writeText)return navigator.clipboard.writeText(e).then(()=>D("已复制到剪贴板")).catch(()=>je(e));je(e)}let Ae=null;function ut(e){Ae=e}function Z(e,t=!1){return Ae?Ae(e,t):Promise.resolve()}let Ee=null;function pt(e){Ee=e}function We(){Ee&&Ee()}async function F(e,t={}){const s={method:t.method||"GET",headers:{}};t.body!==void 0&&(s.headers["content-type"]="application/json",s.body=JSON.stringify(t.body));const i=await fetch("/api/admin"+e,s);let l=null;try{l=await i.json()}catch{l=null}if(i.status===401&&e!=="/session"&&e!=="/login")throw We(),new Error("登录已过期，请重新登录");if(!i.ok)throw new Error(l?.error?.message||l?.message||"HTTP "+i.status);return l}const S={tab:"overview",overview:null,config:null,models:null,modelError:"",accounts:[],keys:null,status:null,busy:!1,accQuery:"",accFilter:"all",accSelected:new Set,configMode:"basic",editingAccountId:"",routing:null,routeSummary:null},Oe={overview:["概览","管理本机网关的账号、密钥和运行参数"],versions:["版本中心","桌面适配器、客户端版本态势、版本巡检与客户端画像包"],accounts:["账号池","多账号池实时分流、线路冷却状态与自动签到"],keys:["API 密钥","为不同客户端生成独立网关密钥"],config:["网关配置","基础设置与高级设置：模型、通道、流式、路由与协议端点"],models:["模型目录","从当前账号实时读取豆包动态模型列表"],test:["快速测试","用选定模型发一条真实测试消息"],risk:["风控中心","账号+通道线路隔离、动态策略与延迟/流量事件记录"],status:["运行状态","账号调用统计与通道冷却记录"]},vt=[["overview","概览","overview"],["versions","版本中心","layers"],["accounts","账号池","accounts"],["keys","API 密钥","keys"],["config","网关配置","config"],["models","模型目录","models"],["test","快速测试","test"],["risk","风控中心","shield"],["status","运行状态","status"]];function mt(e,t){const s=String(e?.currentVersion||t||"").replace(/^v/i,""),i=String(e?.latestVersion||"").replace(/^v/i,"");if(!i)return e?.error?{cls:"err",latestText:"最新版本获取失败",detail:e.error,alert:""}:{cls:"",latestText:"最新版本检查中…",detail:"",alert:""};if(e.status==="update_available"||e.updateAvailable===!0){const v=e.releaseUrl?`<a href="${n(e.releaseUrl)}" target="_blank" rel="noopener noreferrer" style="margin-left:6px;text-decoration:underline">查看 Release</a>`:"";return{cls:"warn",latestText:`最新 v${i} · 未升级`,detail:e.error||"",alert:`网关有新版本：当前 v${n(s)} → 最新 v${n(i)}，尚未升级。${v}`}}const l=e.ahead===!0;return{cls:"ok",latestText:`最新 v${i} · 已是最新${l?"（当前高于公开版）":""}`,detail:e.error||"",alert:""}}function Qe(e,t){const s=String(e?.version||t?.currentVersion||"").replace(/^v/i,""),i=mt(t,s),l=a("#sideVersion");l&&(l.textContent="当前 v"+s+" · 已运行 "+ne((e?.uptimeSec||0)*1e3));const v=a("#sideReleaseVersion");v&&(v.textContent=i.latestText,v.className="release "+i.cls,i.detail?v.title=i.detail:v.removeAttribute("title"));const m=a("#versionHint");m&&(m.textContent=`当前 v${s} · ${i.latestText}`);const k=a("#versionBadge");k&&(k.className="badge "+(i.cls==="warn"?"warn":i.cls==="ok"?"ok":""),k.textContent=i.cls==="warn"?"未升级":i.cls==="ok"?"已是最新":"待检查");const $=a("#releaseAlert");$&&($.innerHTML=i.alert?`<div class="alert warn" style="margin-bottom:14px">${i.alert}</div>`:"")}async function ft(e){try{const t=await F("/release-version");t?.releaseVersion&&(S.overview&&S.overview===e&&(S.overview.releaseVersion=t.releaseVersion),Qe(e,t.releaseVersion))}catch(t){const s=a("#sideReleaseVersion");s&&!String(s.textContent||"").includes("失败")&&(s.textContent="最新版本获取失败",s.className="release err",s.title=String(t?.message||t||""))}}function ve(e){return e?.requiresManualVerification===!0}function bt(e){return ve(e)?"需人工验证"+(e.subtype?" · "+e.subtype:""):"冷却 "+ne(e.remainingMs)}const Je="dcd_admin_theme",ht=new Set(["light","dark"]);function gt(){try{const e=localStorage.getItem(Je);if(ht.has(e))return e}catch{}try{if(window.matchMedia?.("(prefers-color-scheme: dark)").matches)return"dark"}catch{}return"light"}function Ke(e){const t=e==="dark"?"dark":"light";document.documentElement.dataset.theme=t,document.documentElement.style.colorScheme=t;try{localStorage.setItem(Je,t)}catch{}const s=document.getElementById("themeBtn");if(s){const i=t==="dark";s.dataset.theme=t,s.title=i?"切换到浅色主题":"切换到深色主题",s.setAttribute("aria-label",s.title),s.setAttribute("aria-pressed",i?"true":"false")}return window.dispatchEvent(new CustomEvent("dcd:theme-change",{detail:{theme:t}})),t}function yt(){return Ke(document.documentElement.dataset.theme==="dark"?"light":"dark")}function kt(){return Ke(gt())}const $t=5e4,E={id:"",targetId:"",targetLabel:"",label:"",surface:"mac-client",timer:null,refreshTimer:null,active:!1,payload:null},N={id:"",targetId:"",targetLabel:"",label:"",surface:"mac-client",active:!1,cooldownTimer:null,cooldownUntil:0};function ie(){return a("#qrSurface")?.value||"mac-client"}function Be(e){const t=e==="windows-client"?"windows-client":"mac-client",s=a("#qrSurface");s&&(s.value=t),te("#qrSurfaceSeg .seg-btn",ae).forEach(i=>{const l=i.dataset.surface===t;i.classList.toggle("active",l),i.setAttribute("aria-checked",l?"true":"false")}),E.surface=t,N.surface=t}let le="qr";const ae=a("#qrDialog");function ye(e){const t=["scan","confirm","done"];te(".qr-step",ae).forEach(s=>{if(!s.dataset.step)return;const i=t.indexOf(s.dataset.step),l=t.indexOf(e);s.classList.toggle("active",i===l)})}function ke(e){const t=["send","verify","done"];te("[data-sms-step]",ae).forEach(s=>{const i=t.indexOf(s.dataset.smsStep),l=t.indexOf(e);s.classList.toggle("active",i===l)})}function be(e){if(le=e==="sms"?"sms":"qr",te("#loginModeSeg .seg-btn",ae).forEach(s=>{const i=s.dataset.mode===le;s.classList.toggle("active",i),s.setAttribute("aria-selected",i?"true":"false")}),a("#qrSetupQr").classList.toggle("hidden",le!=="qr"),a("#smsSetup").classList.toggle("hidden",le!=="sms"),a("#qrSetupHint").textContent=le==="qr"?"使用豆包 App 扫一扫完成登录，按所选登录端生成独立身份并自动写入账号池；服务端保存登录态，浏览器不会接触 Cookie 明文。":"输入中国大陆手机号，接收短信验证码完成登录；按所选登录端生成独立身份并写入账号池，Cookie 只留存在服务端。",!a("#qrStage").classList.contains("hidden")||!a("#smsStage").classList.contains("hidden"))return;const t=E.targetId||N.targetId;a("#qrTitle").textContent=(t?"更新登录态 · "+(E.targetLabel||N.targetLabel):"")||(le==="qr"?"扫码登录豆包账号":"手机号登录豆包账号")}function pe(){E.timer&&(clearTimeout(E.timer),E.timer=null)}function ue(){E.refreshTimer&&(clearTimeout(E.refreshTimer),E.refreshTimer=null)}function Re(){pe(),ue(),E.id="",E.active=!1,E.payload=null,a("#qrImage").removeAttribute("src"),ze(),a("#qrMask").classList.add("hidden"),a("#qrLoading").classList.add("hidden"),a("#qrRegenerateBtn").style.display="none",a("#qrStartBtn").disabled=!1,a("#qrStartBtn").textContent="生成登录二维码"}function ze(){const e=a("#qrCanvas");if(e){const s=e.getContext("2d");s&&s.clearRect(0,0,e.width,e.height),e.classList.add("hidden")}const t=a("#qrLogo");t&&t.classList.add("hidden")}function De(e){const t=a("#qrCanvas"),s=a("#qrLogo");if(!t||!e||!e.naturalWidth)return;const i=e.naturalWidth,l=e.naturalHeight,v=document.createElement("canvas");v.width=i,v.height=l;const m=v.getContext("2d",{willReadFrequently:!0});m.drawImage(e,0,0);let k;try{k=m.getImageData(0,0,i,l).data}catch{return}const $=(u,A)=>{const R=(A*i+u)*4;return k[R]+k[R+1]+k[R+2]<384};let L=i,y=l,f=-1,M=-1;for(let u=0;u<l;u++)for(let A=0;A<i;A++)$(A,u)&&(A<L&&(L=A),A>f&&(f=A),u<y&&(y=u),u>M&&(M=u));if(f<0)return;let j=0;for(;L+j<=f&&$(L+j,y);)j++;const p=j/7,b=f-L+1,w=M-y+1,x=Math.round(b/p);if(x<21||x>177||Math.abs(x-b/p)>1.5)return;const O=b/x,V=w/x,W=Array.from({length:x},()=>new Uint8Array(x));for(let u=0;u<x;u++)for(let A=0;A<x;A++){const R=Math.min(i-1,Math.max(0,Math.floor(L+(A+.5)*O))),U=Math.min(l-1,Math.max(0,Math.floor(y+(u+.5)*V)));W[u][A]=$(R,U)?1:0}const o=3,h=x+o*2,B=720;t.width=B,t.height=B;const q=t.getContext("2d");q.fillStyle="#fff",q.fillRect(0,0,B,B);const T=B/h,H=o*T,_=o*T,se=(u,A)=>u<7&&A<7||u<7&&A>=x-7||u>=x-7&&A<7,d=Math.max(2,Math.floor(x*.11)),r=Math.floor((x-1)/2),c=(u,A)=>Math.abs(u-r)<=d&&Math.abs(A-r)<=d;q.fillStyle="#0f172a";for(let u=0;u<x;u++)for(let A=0;A<x;A++){if(!W[u][A]||se(u,A)||c(u,A))continue;const R=H+A*T,U=_+u*T,P=T*.07,G=T-P*2;q.beginPath(),q.roundRect(R+P,U+P,G,G,G*.44),q.fill()}const g=(u,A)=>{const R=H+A*T,U=_+u*T,P=7*T;q.fillStyle="#0f172a",q.beginPath(),q.roundRect(R,U,P,P,T*2.1),q.fill(),q.fillStyle="#fff",q.beginPath(),q.roundRect(R+T,U+T,P-2*T,P-2*T,T*1.4),q.fill(),q.fillStyle="#0f172a",q.beginPath(),q.roundRect(R+2*T,U+2*T,P-4*T,P-4*T,T*.75),q.fill()};g(0,0),g(0,x-7),g(x-7,0),t.classList.remove("hidden"),s.classList.remove("hidden")}async function Ie(){const e=E.id,t=E.active;if(pe(),ue(),E.id="",E.active=!1,E.payload=null,e&&t)try{await F("/accounts/qr/"+encodeURIComponent(e),{method:"DELETE"})}catch{}}function we(){N.cooldownTimer&&(clearInterval(N.cooldownTimer),N.cooldownTimer=null);const e=a("#smsResendBtn");e&&(e.disabled=!1,e.textContent="重新发送验证码")}function qe(){const e=a("#smsResendBtn");if(!e)return;const t=Math.ceil((N.cooldownUntil-Date.now())/1e3);t>0?(e.disabled=!0,e.textContent="重新发送验证码（"+t+"s）"):we()}function wt(e=60){N.cooldownTimer&&(clearInterval(N.cooldownTimer),N.cooldownTimer=null),N.cooldownUntil=Date.now()+e*1e3,qe(),N.cooldownUntil>Date.now()&&(N.cooldownTimer=setInterval(qe,1e3))}function Se(){we();const e=N.id,t=N.active;if(N.id="",N.active=!1,N.cooldownUntil=0,e&&t)try{F("/accounts/sms/"+encodeURIComponent(e),{method:"DELETE"}).catch(()=>{})}catch{}}function Pe(){Se(),a("#smsStage").classList.add("hidden"),a("#smsCode").value="",a("#smsCode").disabled=!1,a("#smsVerifyBtn").disabled=!1,a("#smsVerifyBtn").textContent="验证并登录",a("#smsResendBtn").disabled=!1,a("#smsResendBtn").textContent="重新发送验证码"}function Ze(e){N.id=e.id||N.id;const t=e.status||"code_sent",s=a("#smsStatusText");if(s.textContent=e.message||"验证码已发送",t==="confirmed"){we(),N.active=!1,N.id="",ke("done"),a("#smsVerifyBtn").disabled=!0,a("#smsVerifyBtn").textContent="登录成功";const i=e.account?.label||N.targetLabel||a("#qrLabel").value.trim()||"账号";setTimeout(async()=>{ae.open&&ae.close(),D("登录成功，已保存账号「"+i+"」"),await Z("accounts")},700);return}if(t==="code_sent"){N.active=!0,ke("verify"),a("#smsCode").disabled=!1,a("#smsCode").focus(),a("#smsVerifyBtn").disabled=!1,a("#smsVerifyBtn").textContent="验证并登录",(N.cooldownTimer||Date.now()<N.cooldownUntil)&&qe();return}we(),N.active=!1,N.id="",ke("send"),a("#smsVerifyBtn").disabled=!0,a("#smsVerifyBtn").textContent="验证并登录",a("#smsResendBtn").disabled=!1,a("#smsResendBtn").textContent="重新发送验证码",D(e.message||"验证码登录失败，请重新发送",!0)}async function Ge(e){Se(),e={...e,surface:e.surface||N.surface||ie()},N.surface=e.surface,N.active=!0,N.id="",N.label=e.label||"",N.targetId=e.accountId||"",N.targetLabel=e.label||"",N.mobileRaw=e.mobile||"",a("#qrSetup").classList.add("hidden"),a("#qrStage").classList.add("hidden"),a("#smsStage").classList.remove("hidden"),a("#qrTitle").textContent=e.accountId?"手机号登录更新账号 · "+(e.label||""):"手机号登录豆包账号",a("#smsStatusText").textContent="正在发送验证码…",a("#smsCode").value="",a("#smsCode").disabled=!0,a("#smsVerifyBtn").disabled=!0,a("#smsVerifyBtn").textContent="验证并登录",a("#smsResendBtn").disabled=!0,a("#smsResendBtn").textContent="重新发送验证码",ke("send");try{const t=await F("/accounts/sms",{method:"POST",body:e});Ze(t),t.status==="code_sent"&&wt(60)}catch(t){N.active=!1,N.id="",a("#smsStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),be("sms"),D(String(t?.message||t),!0)}}async function Ye(){const e=N.id;if(!e){D("请先发送验证码",!0);return}const t=a("#smsCode").value.replace(/\s+/g,"");if(!/^\d{4,8}$/.test(t)){D("请输入正确的短信验证码",!0),a("#smsCode").focus();return}const s=a("#smsVerifyBtn");s.disabled=!0,s.textContent="验证中…";try{const i=await F("/accounts/sms/"+encodeURIComponent(e)+"/verify",{method:"POST",body:{code:t}});Ze(i)}catch(i){D(String(i?.message||i),!0),s.disabled=!1,s.textContent="验证并登录",a("#smsCode").focus(),a("#smsCode").select()}}function xt({accountId:e="",label:t="",surface:s=""}={}){Ie(),Re(),Pe(),Be(s||ie()),E.targetId=e,E.targetLabel=t,E.label=t,N.targetId=e,N.targetLabel=t,N.label=t,a("#qrStage").classList.add("hidden"),a("#smsStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),a("#qrLabel").value=t||"",be("sms"),a("#qrTitle").textContent=e?"手机号登录更新账号 · "+t:"手机号登录豆包账号",a("#smsMobile").focus()}function Ne(e){E.id=e.id||E.id;const t=a("#qrStatusBadge"),s=a("#qrStatusText"),i=a("#qrMask"),l=a("#qrLoading"),v=a("#qrImage");if(l.classList.add("hidden"),e.qrImage&&v.getAttribute("src")!==e.qrImage&&(v.onload=()=>{try{De(v)}catch{}},v.src=e.qrImage,v.complete&&v.naturalWidth))try{De(v)}catch{}const m=e.status||"waiting_scan";if(t.className="status-pill "+({waiting_scan:"waiting",scanned:"scanned",confirmed:"ok",expired:"expired",error:"danger"}[m]||"waiting"),t.textContent={waiting_scan:"等待扫码",scanned:"已扫码",confirmed:"登录成功",expired:"二维码已过期",error:"生成失败"}[m]||"等待扫码",s.textContent=e.message||"请使用豆包 App 扫码登录",i.classList.toggle("hidden",!(m==="expired"||m==="error"||m==="confirmed")),(m==="expired"||m==="error")&&(a("#qrMaskText").textContent=e.message||"二维码已过期"),m==="confirmed"&&(a("#qrMaskText").textContent="登录成功"),a("#qrRegenerateBtn").style.display=m==="expired"||m==="error"?"inline":"none",m==="waiting_scan"?ye("scan"):m==="scanned"?ye("confirm"):m==="confirmed"&&ye("done"),m==="waiting_scan"?(s.textContent=(e.message||"请使用豆包 App 扫码登录")+" · 约 50 秒后自动刷新",St()):(m==="scanned"||m==="confirmed"||m==="expired"||m==="error")&&ue(),m==="confirmed"){pe(),ue(),E.active=!1,E.id="";const k=e.account?.label||E.targetLabel||"账号";setTimeout(async()=>{ae.open&&ae.close(),D("登录成功，已保存账号「"+k+"」"),await Z("accounts")},700)}else(m==="waiting_scan"||m==="scanned")&&Xe()}function St(){if(E.refreshTimer)return;const e=E.id;!e||!E.payload||(E.refreshTimer=setTimeout(async()=>{if(E.refreshTimer=null,!(!ae.open||E.id!==e||!E.active))try{const t=await F("/accounts/qr/"+encodeURIComponent(e));if(!ae.open||E.id!==e||!E.active)return;if(t.status==="waiting_scan"){const s={...E.payload||{},surface:E.payload?.surface||E.surface||ie()};await de(s,{autoRefresh:!0})}else Ne(t)}catch{}},$t))}function Xe(e=2e3){pe();const t=E.id;t&&(E.timer=setTimeout(async()=>{if(E.timer=null,!(!ae.open||E.id!==t))try{const s=await F("/accounts/qr/"+encodeURIComponent(t));if(E.id!==t)return;Ne(s)}catch{if(E.id!==t)return;a("#qrStatusText").textContent="网络异常，重试中…",Xe(2500)}},e))}async function de(e,{autoRefresh:t=!1}={}){if(pe(),ue(),Se(),e={...e,surface:e.surface||E.surface||ie()},E.surface=e.surface,E.payload={...e},E.id&&E.active){const s=E.id;E.id="",F("/accounts/qr/"+encodeURIComponent(s),{method:"DELETE"}).catch(()=>{})}E.active=!0,a("#qrSetup").classList.add("hidden"),a("#smsStage").classList.add("hidden"),a("#qrStage").classList.remove("hidden"),a("#qrMask").classList.add("hidden"),a("#qrLoading").classList.remove("hidden"),a("#qrRegenerateBtn").style.display="none",a("#qrStatusBadge").className="status-pill waiting",a("#qrStatusBadge").textContent=t?"刷新中":"生成中",a("#qrStatusText").textContent=t?"二维码即将过期，正在自动刷新…":"正在获取二维码…",t||(a("#qrImage").removeAttribute("src"),ze()),ye("scan");try{const s=await F("/accounts/qr",{method:"POST",body:e});Ne(s)}catch(s){E.active=!1,ue(),a("#qrLoading").classList.add("hidden"),a("#qrMask").classList.remove("hidden"),a("#qrMaskText").textContent="生成二维码失败",a("#qrStatusBadge").className="status-pill danger",a("#qrStatusBadge").textContent="生成失败",a("#qrStatusText").textContent=String(s?.message||s),a("#qrRegenerateBtn").style.display="inline"}}function Ce({accountId:e="",label:t="",surface:s="",profile:i=""}={}){Ie(),Pe(),Be(s||(i==="desktop"?"windows-client":"mac-client")),E.targetId=e,E.targetLabel=t,E.label=t,N.targetId=e,N.targetLabel=t,N.label=t,a("#smsMobile").value="",a("#qrTitle").textContent=e?"扫码更新登录态 · "+t:"扫码登录豆包账号",a("#qrSetup").classList.add("hidden"),a("#smsStage").classList.add("hidden"),a("#qrStage").classList.remove("hidden"),a("#qrManualBtn").textContent=e?"改用 Cookie 手动更新":"改用 Cookie 手动导入",ae.open||ae.showModal(),e?de({accountId:e,label:t,enabled:!0,surface:ie()}):(Re(),a("#qrStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),be("qr"),a("#qrTitle").textContent="扫码登录豆包账号",a("#qrLabel").value="",a("#qrLabel").focus())}a("#qrStartBtn").addEventListener("click",()=>{const e=a("#qrLabel").value.trim();E.label=e,a("#qrLabel").value=e,de({label:e,enabled:!0,surface:ie()})});a("#qrSurfaceSeg").addEventListener("click",e=>{const t=e.target.closest("[data-surface]");t&&Be(t.dataset.surface)});a("#loginModeSeg").addEventListener("click",e=>{const t=e.target.closest("[data-mode]");t&&(be(t.dataset.mode),a("#qrTitle").textContent=E.targetId||N.targetId?(le==="qr"?"扫码更新登录态 · ":"手机号登录更新账号 · ")+(E.targetLabel||N.targetLabel):le==="qr"?"扫码登录豆包账号":"手机号登录豆包账号",le==="sms"?a("#smsMobile").focus():a("#qrLabel").focus())});a("#smsSendBtn").addEventListener("click",async()=>{const e=a("#smsMobile").value.trim(),t=a("#qrLabel").value.trim();if(!/^(\+?86[\s-]?)?1\d{10}$/.test(e.replace(/[\s-]/g,""))){D("请输入正确的中国大陆 11 位手机号",!0),a("#smsMobile").focus();return}const s=a("#smsSendBtn");s.disabled=!0,s.textContent="发送中…";const i={label:t,mobile:e,enabled:!0};N.targetId&&(i.accountId=N.targetId);try{await Ge(i)}finally{s.disabled=!1,s.textContent="发送验证码"}});a("#smsVerifyBtn").addEventListener("click",Ye);a("#smsCode").addEventListener("keydown",e=>{e.key==="Enter"&&(e.preventDefault(),Ye())});a("#smsResendBtn").addEventListener("click",async()=>{const e=N.mobileRaw||a("#smsMobile").value.trim();if(!e){D("请先填写手机号",!0);return}const t={label:N.label||a("#qrLabel").value.trim(),mobile:e,enabled:!0};N.targetId&&(t.accountId=N.targetId),a("#smsResendBtn").disabled=!0,a("#smsResendBtn").textContent="发送中…",await Ge(t)});a("#smsBackBtn").addEventListener("click",()=>{const e=N.targetId,t=N.targetLabel;Pe(),a("#smsStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),a("#qrTitle").textContent=e?"手机号登录更新账号 · "+t:"手机号登录豆包账号",be("sms"),a("#smsMobile").focus()});a("#qrUseSmsBtn").addEventListener("click",()=>{const e=E.targetId||"",t=E.targetLabel||E.label||a("#qrLabel").value.trim();xt({accountId:e,label:t,surface:ie()})});a("#qrRefreshBtn").addEventListener("click",()=>{E.targetId?de({accountId:E.targetId,label:E.targetLabel,enabled:!0,surface:E.surface||ie()}):de({label:E.label||a("#qrLabel").value.trim(),enabled:!0,surface:E.surface||ie()})});a("#qrRegenerateBtn").addEventListener("click",()=>{E.targetId?de({accountId:E.targetId,label:E.targetLabel,enabled:!0,surface:E.surface||ie()}):de({label:E.label||a("#qrLabel").value.trim(),enabled:!0,surface:E.surface||ie()})});function Le(){Ie(),Se(),Re(),ae.open&&ae.close()}a("#qrCloseBtn").addEventListener("click",Le);a("#qrCancelBtn").addEventListener("click",Le);ae.addEventListener("cancel",Le);a("#qrManualBtn").addEventListener("click",()=>{const e=E.targetId,t=E.targetLabel;if(Le(),e)Lt(e,t);else{const s=a("#accountForm")?.closest("details");s&&(s.open=!0,s.scrollIntoView({behavior:"smooth",block:"center"}),a("#accLabel")?.focus())}});const me=a("#cookieDialog");function Lt(e,t){a("#cookieUpdateInput").value="",a("#cookieForm").dataset.id=e,a("#cookieDialogTitle").textContent="更新登录态 · "+(t||e),me.open||me.showModal()}a("#cookieCloseBtn").addEventListener("click",()=>me.close());a("#cookieCancelBtn").addEventListener("click",()=>me.close());a("#cookieForm").addEventListener("submit",async e=>{e.preventDefault();const t=e.currentTarget.dataset.id,s=a("#cookieUpdateInput").value.trim();if(!s)return;const i=a("#cookieSaveBtn");i.disabled=!0,i.innerHTML='<span class="spinner"></span> 保存中';try{await F("/accounts/"+encodeURIComponent(t),{method:"PATCH",body:{cookie:s}}),me.close(),D("登录态已更新"),await Z("accounts")}catch(l){X(l)}finally{i.disabled=!1,i.textContent="保存登录态"}});const he=a("#accountEditDialog");function et(){const e=a("#editAccountProfile").value;te("#editProfileSeg .seg-btn",he).forEach(t=>{const s=(t.dataset.profile||"")===(e||""),i=!!(S.editingBoundProfile&&(t.dataset.profile||"")!==S.editingBoundProfile);t.disabled=i,t.classList.toggle("active",s),t.setAttribute("aria-checked",s?"true":"false")})}function Mt(e){S.editingAccountId=e.id,a("#accountEditTitle").textContent="编辑账号 · "+e.label,a("#editAccountLabel").value=e.label||"",a("#editAccountNickHelp").textContent=e.nickname?`已读取豆包昵称：${e.nickname}。留空保存会使用该昵称；昵称仅在手动刷新资料时读取。`:"留空保存会使用账号标签；需要更新昵称请点卡片刷新。",a("#editAccountPriority").value=e.priority!=null?e.priority:0,a("#editAccountProfile").value=e.profile||"",a("#editAccountEnabled").checked=!!e.enabled;const t=a("#editAccountPrimary");t.checked=!!e.primary,t.disabled=!!e.primary,a("#editAccountMeta").textContent=(e.nickname?"豆包昵称："+e.nickname+" · ":"")+"账号 ID："+e.id+" · 登录态："+(e.hasSession?"有效":"缺少 sessionid")+" · Cookie 字段 "+e.cookieCount+" 个"+(e.identity?" · 登录端："+(e.identity.label||e.surface)+"（"+e.identity.deviceIdMasked+"）":" · 身份未绑定"),S.editingBoundProfile=e.identity?.profile||"",et(),he.showModal()}a("#accountEditCloseBtn").addEventListener("click",()=>he.close());a("#accountEditCancelBtn").addEventListener("click",()=>he.close());a("#editProfileSeg").addEventListener("click",e=>{const t=e.target.closest("[data-profile]");!t||t.disabled||(a("#editAccountProfile").value=t.dataset.profile||"",et())});a("#accountEditForm").addEventListener("submit",async e=>{e.preventDefault();const t=S.editingAccountId,s=S.accounts.find(m=>m.id===t);if(!t||!s)return;const l={label:a("#editAccountLabel").value.trim(),priority:Number(a("#editAccountPriority").value),profile:a("#editAccountProfile").value,enabled:a("#editAccountEnabled").checked};a("#editAccountPrimary").checked&&!s.primary&&(l.primary=!0);const v=a("#accountEditSaveBtn");v.disabled=!0,v.innerHTML='<span class="spinner"></span> 保存中';try{await F("/accounts/"+encodeURIComponent(t),{method:"PATCH",body:l}),he.close(),D("账号设置已更新"),await Z("accounts")}catch(m){X(m),v.disabled=!1,v.textContent="保存修改"}});function tt(e){const t=e?.quotaOverview||null,s=t?.checkin||null,i=t?.checkinAuto||null,l=t?.checkinPending===!0,v=t?.checkinPausedReason||"",m=i?.nextAttemptAt||t?.checkinNextAttemptAt||"",k=i?.rewardAmount??s?.rewardAmount??null,$=s?.continuousDays??null,L=s?.totalRewardAmount??null,y=i?.at||t?.fetchedAt||"",f=i?.reason||v||"",M=i?.error||s?.error||"",p={o:t,ck:s,auto:i,pending:l,pausedReason:v,nextAttemptAt:m,rewardAmount:k,continuousDays:$,totalRewardAmount:L,at:y,reason:f,error:M,reasonLabel:f?{account_cooling:"账号冷却中",checkin_driver_unavailable:"脱机签到未启用",checkin_inflight:"读取中"}[f]||f:"",status:"unknown",pillText:"等待读取签到状态",pillTitle:"",noTask:s?.noTask===!0,authInvalid:s?.authInvalid===!0,claimable:s?.claimable===!0?!0:s?.claimable===!1?!1:null},b=i?.state||"",w=s?.ok===!0&&s?.checkedInToday!==!0&&!p.noTask&&!p.authInvalid;if(b==="no_activity"||s?.noTask===!0)p.status="none",p.pillText="无签到活动";else if(s?.checkedInToday===!0||b==="already"||i?.ok===!0)p.status="done",p.pillText="今日已签到"+($?" · 连续"+$+"天":"");else if(b==="auth_invalid"||s?.authInvalid===!0)p.status="error",p.pillText="登录态失效",p.pillTitle=M||"请重新扫码续期恢复登录态";else if(b==="driver_unavailable")p.status="error",p.pillText="脱机签到未启用",p.pillTitle=M||"纯 HTTP 脱机签到驱动未启用，无法自动领取";else if(b==="claim_rejected")p.status="error",p.pillText="签到提交被拒",p.pillTitle=[M||"上游拒绝了本次签到提交","今日不再重试，明天自动重试"].join(" · ");else if(b==="claim_capped")p.status="todo",p.pillText="今日提交已达上限",p.pillTitle=[M||"今日签到提交已达 2 次上限，明天自动重试",m?"下次自动检查："+new Date(m).toLocaleString():""].filter(Boolean).join(" · ");else if(b==="failed")p.status="error",p.pillText="签到失败 · 待重试",p.pillTitle=[M||"签到失败",m?"下次重试："+new Date(m).toLocaleString():""].filter(Boolean).join(" · ");else if(l||b==="paused"){p.status="todo";const x={account_cooling:"账号冷却中 · 稍后重试",checkin_driver_unavailable:"脱机签到未启用",checkin_inflight:"读取中"};p.pillText=x[f]||"状态未确认 · 稍后重试",p.pillTitle=[f,m?"下次重试："+new Date(m).toLocaleString():""].filter(Boolean).join(" · ")}else w&&p.claimable===!0?(p.status="claimable",p.pillText="今日可签 · 待自动领取",p.pillTitle="后台会用纯 HTTP 脱机签名自动签到，无需打开客户端手动点"):w&&(p.claimable===!1||b==="unavailable")?(p.status="none",p.pillText="今日暂不可领",p.pillTitle="接口返回今天没有「立即签到」按钮（活动未开放或暂不可领）"):s&&s.ok!==!0?(p.status="error",p.pillText="签到状态读取失败",p.pillTitle=[M||"暂时无法读取签到状态",m?"下次重试："+new Date(m).toLocaleString():""].filter(Boolean).join(" · ")):s?.ok===!0?(p.status="none",p.pillText="今日未签到 · 暂不可领",p.pillTitle="详情里今天没有可领取的签到按钮"):(p.status="unknown",p.pillText="等待读取签到状态",p.pillTitle="点账号右上角刷新，或等后台自动读取");return p}function Ve(e){const t=e?.quotaOverview||null,s=t?.quotaOk===!0&&t.totalRemaining!=null,i=tt(e);return{o:t,quotaOk:s,total:s?t.totalRemaining:null,summaries:s?t.summaries||[]:[],planName:t?.planName||"",...i}}const fe=a("#accountUsageDialog"),oe={accountId:"",data:null};function Ct(e){const t=Number(e)||0;return t>=90?"danger":t>=70?"warn":""}function Tt(e,t,s,i){if(!e||!e.ok)return`<div class="usage-section">
        <div class="usage-section-head"><div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div></div>
        <div class="alert warn">暂时无法读取上游额度：${n(e?.error||"未知错误")}。可点「刷新」重试；若持续失败请检查账号登录态是否有效。</div>
      </div>`+Ue(t,s,i);const l=e.subscription||{},v=e.balance||null,m=e.totals||{},k=e.hasActiveSubscription?'<span class="badge ok">生效中</span>':'<span class="badge">未订阅</span>',$=l.isTrialing?'<span class="badge warn">体验期</span>':"",L=n(l.shortName||l.productName||"未识别套餐"),y=[l.productName&&l.productName!==l.shortName?n(l.productName):"",l.price?"套餐价 "+n(l.price):"",l.trialPrice?"体验价 "+n(l.trialPrice):""].filter(Boolean).join(" · "),f=l.isTrialing&&l.trialEndTime?"体验结束 "+ee(l.trialEndTime):l.endTime?"到期 "+ee(l.endTime):"—",M=v&&v.totalRemaining!=null?v.totalRemaining:m.remainingAmount,j=M!=null?`<div class="quota-hero">
      <div><div class="k">可用额度</div><div class="v">${J(M)}<small>积分</small></div>${v&&v.totalAmount!=null?`<div class="muted small" style="margin-top:3px">总计 ${J(v.totalAmount)} · 已用 ${J(v.usedAmount)}</div>`:""}</div>
      <div class="quota-pills">${(v?.summaries||[]).map(w=>`<span class="quota-pill">${n(w.title)}<b>${J(w.remainingAmount)}</b></span>`).join("")}</div>
    </div>`:"",p=v&&Array.isArray(v.groups)&&v.groups.length?`<div class="quota-balance-list">${v.groups.map(w=>w.items.map(x=>{const O=x.remainingAmount!=null?`剩余 ${J(x.remainingAmount)}`:"—",V=x.usedAmount!=null&&x.totalAmount!=null?`已用 ${J(x.usedAmount)} / ${J(x.totalAmount)}`:"",W=x.endTime?" · 到期 "+ee(x.endTime):"";return`<div class="quota-item"><div class="nm"><b>${n(x.name)}</b><span>${n(w.title+W)}</span></div><div class="amt">${O}${V?`<small>${V}</small>`:""}</div></div>`}).join("")).join("")}</div>`:"",b=(e.quotas||[]).map(w=>{const x=Array.isArray(w.windows)?w.windows:[];return x.length?x.map(O=>{const V=Math.max(0,Math.min(100,Number(O.usedPercent)||0)),W=Ct(V),o=[w.entitlementCount?"共 "+w.entitlementCount+" 项权益":"",O.endTime?"到期/重置 "+ee(O.endTime):"",w.usageExhausted||V>=100?"额度已用尽":""].filter(Boolean).join(" · "),h=O.remainingAmount!=null&&O.totalAmount!=null?`剩余 ${J(O.remainingAmount)} / 总计 ${J(O.totalAmount)}`:`剩余约 ${Math.max(0,100-V)}%`;return`<div class="quota-card">
          <div class="quota-top">
            <div><div class="quota-name">${n(w.name)}</div><div class="quota-meta">${n(o||"—")}</div></div>
            <div class="quota-pct">已用 ${V}%</div>
          </div>
          <div class="quota-bar ${W}"><i style="width:${V}%"></i></div>
          <div class="quota-meta"><span>${h}</span><span>${v?"按上游额度明细计":"上游摘要未返回具体积分数值"}</span></div>
        </div>`}).join(""):""}).join("");return`<div class="usage-section">
      <div class="usage-section-head">
        <div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div>
        <div class="row" style="gap:6px">${k}${$}</div>
      </div>
      ${j}
      <div class="quota-plan"><div><b>${L}</b>${y?"<span>"+y+"</span>":""}</div><span class="muted small">${n(f)}</span></div>
      ${p}
      ${b||'<div class="empty" style="padding:14px">上游暂无额度分组数据</div>'}
    </div>`+Ue(t,s,i)}function Fe(e){const t=[];return e.at&&t.push([e.status==="done"?"完成时间":"最近检查",ee(e.at)]),e.reasonLabel&&e.status==="todo"&&t.push(["暂停原因",e.reasonLabel]),e.error&&e.status==="error"&&t.push(["失败原因",e.error]),e.nextAttemptAt&&["done","none","todo","error","unknown"].includes(e.status)&&t.push([e.status==="done"||e.status==="none"||e.noTask?"下次自动检查":"下次重试",ee(e.nextAttemptAt)]),t.length?`<dl class="kv" style="margin-top:12px">${t.map(([s,i])=>`<dt>${n(s)}</dt><dd>${n(i)}</dd>`).join("")}</dl>`:""}function Ue(e,t,s){const i=tt({quotaOverview:s||null}),l=e||i.ck;if(!l&&!s)return"";if(l&&!l.ok)return l.noTask===!0?`<div class="usage-section checkin-card">
          <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><span class="badge">无签到活动</span></div>
          <div class="muted small">该账号当前没有「每日签到」活动，无需操作。</div>
        </div>`:`<div class="usage-section checkin-card">
        <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><div class="row" style="gap:6px"><span class="badge ${i.status==="error"?"danger":"warn"}">${n(i.pillText)}</span></div></div>
        <div class="alert warn">${n(i.error||l.error||"暂时无法读取签到状态")}</div>
        ${Fe(i)}
      </div>`;const v=l?.checkedInToday===!0||i.status==="done",m=i.rewardAmount??l?.rewardAmount??null,k=l?.continuousDays??null,$=l?.totalRewardAmount??null,L=i.status==="claimable",y=i.status==="none",f=i.auto?.state||"",M=i.status==="error",j=v?"ok":L?"brand":M?"danger":"warn",p=v?"今日已签到":L?"今日可签 · 待自动领取":i.noTask?"无签到活动":y?"今日暂不可领":i.pillText,b=t?.id||"";let w="";return v?w='<button class="btn sm" type="button" disabled>今日已签到</button>':i.authInvalid||f==="auth_invalid"?w='<span class="muted small">请先扫码续期恢复登录态</span>':L?w=`<button class="btn sm primary" type="button" data-action="checkin-now" data-id="${n(b)}">立即签到</button>`:f==="claim_rejected"||f==="failed"?w=`<button class="btn sm" type="button" data-action="checkin-now" data-id="${n(b)}">重试签到</button>`:y?w=`<button class="btn sm" type="button" data-action="checkin-now" data-id="${n(b)}">立即检查</button>`:w=`<button class="btn sm" type="button" data-action="checkin-now" data-id="${n(b)}">立即检查</button>`,`<div class="usage-section checkin-card">
      <div class="usage-section-head">
        <div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div>
        <div class="row" style="gap:6px"><span class="badge ${j}">${n(p)}</span></div>
      </div>
      <div class="usage-kpis">
        <div class="usage-kpi"><div class="k">签到判断</div><div class="v" style="font-size:13.5px">${n(i.pillText)}</div></div>
        <div class="usage-kpi"><div class="k">本次奖励</div><div class="v">${J(m)}<small> 额度</small></div></div>
        <div class="usage-kpi"><div class="k">连续签到</div><div class="v">${J(k)}<small> 天</small></div></div>
        <div class="usage-kpi"><div class="k">累计签到奖励</div><div class="v">${J($)}</div></div>
      </div>
      ${Fe(i)}
      ${L?'<div class="alert" style="margin-top:12px">这个账号今天可签，后台会自动用纯 HTTP 脱机签名完成签到；也可以点下方「立即签到」马上触发一次。</div>':""}
      ${M&&i.error?`<div class="alert warn" style="margin-top:12px">${n(i.error)}</div>`:""}
      <div class="checkin-actions">
        <span class="muted small">${l?.lastCheckinDate?"上次签到："+n(l.lastCheckinDate):"暂无签到记录"}</span>
        ${w}
      </div>
    </div>`}function At(e,t){const s=e?.totals||{},i=(Array.isArray(e?.daily)?e.daily:[]).slice().reverse().slice(0,7),l=(Array.isArray(e?.recent)?e.recent:[]).slice(0,10),v=i.length?i.map(k=>`<tr><td>${n(k.date)}</td><td>${J(k.requests)}</td><td>${J(k.promptTokens)}</td><td>${J(k.completionTokens)}</td><td><b>${J(k.totalTokens)}</b></td></tr>`).join(""):'<tr><td colspan="5" class="empty" style="padding:14px">暂无按日记录</td></tr>',m=l.length?l.map(k=>`<tr><td>${n(ee(k.at))}</td><td>${n(k.model||"—")}</td><td>${J(k.promptTokens)}</td><td>${J(k.completionTokens)}</td><td><b>${J(k.totalTokens)}</b></td><td>${n(ne(k.durationMs))}</td></tr>`).join(""):'<tr><td colspan="6" class="empty" style="padding:14px">暂无调用记录，等下一次请求完成后会自动累计</td></tr>';return`<div class="usage-section">
      <div class="usage-section-head">
        <div><h3>Token 消耗</h3><div class="sub">按账号累计的成功请求；上游不返回精确 usage，以下为文本长度估算</div></div>
        <span class="badge">估算</span>
      </div>
      <div class="usage-kpis">
        <div class="usage-kpi"><div class="k">成功请求</div><div class="v">${J(s.requests)}<small> 次</small></div></div>
        <div class="usage-kpi"><div class="k">输入 Token</div><div class="v">${J(s.promptTokens)}</div></div>
        <div class="usage-kpi"><div class="k">输出 Token</div><div class="v">${J(s.completionTokens)}</div></div>
        <div class="usage-kpi"><div class="k">合计 Token</div><div class="v">${J(s.totalTokens)}</div></div>
      </div>
      <div class="muted small" style="margin-top:8px">最近使用：${n(ee(s.lastUsedAt))}${s.lastModel?" · 模型 "+n(s.lastModel):""}${t?" · 请求失败 "+J(t.failures||0)+" 次":""}</div>
      <div style="margin-top:14px"><div class="usage-subtitle">近 7 天</div><div class="table-wrap"><table><thead><tr><th>日期</th><th>请求</th><th>输入</th><th>输出</th><th>合计</th></tr></thead><tbody>${v}</tbody></table></div></div>
      <div style="margin-top:14px"><div class="usage-subtitle">最近调用</div><div class="table-wrap"><table><thead><tr><th>时间</th><th>模型</th><th>输入</th><th>输出</th><th>合计</th><th>耗时</th></tr></thead><tbody>${m}</tbody></table></div></div>
    </div>`}function Et(e){const t=a("#accountUsageBody");t&&(t.innerHTML=Tt(e.quota,e.checkin,e.account,e.quotaOverview)+At(e.usage,e.stats))}async function He(e,{refresh:t=!1}={}){const s=a("#accountUsageBody");if(!s)return;s.innerHTML='<div class="usage-loading"><span class="spinner"></span> '+(t?"正在刷新额度与签到状态…":"正在读取本地缓存与 Token 统计…")+"</div>";const i=a("#accountUsageRefreshBtn");i&&(i.disabled=!0);try{const l=await F("/accounts/"+encodeURIComponent(e)+"/usage"+(t?"?refresh=1":""));if(oe.accountId!==e)return;oe.data=l,Et(l)}catch(l){s.innerHTML=`<div class="alert danger">读取失败：${n(String(l?.message||l))}</div>`}finally{i&&(i.disabled=!1)}}async function at(e,t){if(!e)return null;const s=t?t.innerHTML:"",i=t?t.disabled:!1;t&&(t.disabled=!0,t.innerHTML='<span class="spinner"></span> 处理中');try{const l=await F("/accounts/"+encodeURIComponent(e)+"/checkin",{method:"POST",body:{}}),v=l?.state||l?.result?.state||"",m=l?.error||l?.result?.error||"",k=l?.rewardAmount??l?.auto?.rewardAmount??l?.result?.rewardAmount;if(l?.ok===!0?D((v==="already"?"今日已签到":"签到成功")+(k!=null?"（+"+J(k)+" 额度）":"")):v==="unavailable"?D("今日暂不可领，已更新签到状态"):v==="no_activity"?D("该账号当前没有签到活动"):v==="claim_capped"?D("今日签到提交已达 2 次上限，明天自动重试",!0):v==="paused"&&l?.reason==="account_cooling"?D("账号冷却中，稍后自动重试",!0):D(v==="auth_invalid"?"登录态已失效："+(m||"请重新扫码续期"):v==="inflight"?"签到处理中，请稍候":"签到未成功："+(m||v||"未知错误"),!0),oe.accountId===e&&await He(e),S.tab==="accounts")try{await Z("accounts")}catch{}return l}catch(l){return X(l),null}finally{t&&document.body.contains(t)&&(t.disabled=i,t.innerHTML=s)}}function qt(e){oe.accountId=e.id,oe.data=null,a("#accountUsageTitle").textContent="账号用量 · "+e.label+(e.nickname&&e.nickname!==e.label?"（"+e.nickname+"）":""),a("#accountUsageFoot").textContent="Token 为网关按文本长度估算；签到由后台通过纯 HTTP 脱机签名自动完成（不启动浏览器、不依赖客户端），定时调度不会重复请求已出结论账号；「立即签到/立即检查」会马上触发一次",fe.open||fe.showModal(),He(e.id)}a("#accountUsageCloseBtn").addEventListener("click",()=>fe.close());a("#accountUsageDoneBtn").addEventListener("click",()=>fe.close());a("#accountUsageRefreshBtn").addEventListener("click",()=>{oe.accountId&&He(oe.accountId,{refresh:!0})});a("#accountUsageBody").addEventListener("click",async e=>{const t=e.target.closest('button[data-action="checkin-now"]');t&&await at(t.dataset.id||oe.accountId,t)});fe.addEventListener("close",()=>{oe.accountId="",oe.data=null});async function Bt(e){const t=await F("/overview");S.overview=t;const s=location.origin+"/v1",i=t.gateway||{},l=t.accountSummary||{},v=t.routeSummary||{},m=Number(l.usable??t.counts.enabledAccounts)||0,k=Number(l.coolingDown??t.counts.activeCooldowns??0)||0,$=Number(l.manualVerification??0)||0,L=Number(v.usableRoutes??0),y=Number(v.totalRoutes??0),f=Number(v.blockedRoutes??0),M=l.allUnavailable?'<div class="alert danger" style="margin-bottom:14px">账号池当前全部不可用：'+n(l.total||t.counts.accounts)+" 个账号没有可用通道，请立即检查「账号池」与「风控中心」。</div>":k||$||f?'<div class="alert warn" style="margin-bottom:14px">账号池有异常：可用 '+n(m)+" / "+n(l.total||t.counts.accounts)+"，冷却 "+n(k)+"，验证挂起 "+n($)+"，线路冷却 "+n(f)+"。</div>":"";e.innerHTML=`
      <div id="releaseAlert"></div>
      ${M}
      <div class="grid stats">
        <div class="card stat-card">
          <div class="stat-top"><span class="label">豆包账号</span><span class="stat-icon green">${I("accounts")}</span></div>
          <div><div class="value ok">${t.counts.enabledAccounts}<span class="muted" style="font-size:14px;font-weight:500"> / ${t.counts.accounts}</span></div><div class="hint">启用 ${t.counts.enabledAccounts} / ${t.counts.accounts} · 可用 ${m} · 冷却 ${k} · 验证 ${$} · 可用线路 ${L}/${y}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">网关 API 密钥</span><span class="stat-icon">${I("keys")}</span></div>
          <div><div class="value">${t.counts.keys}</div><div class="hint">${t.gateway.apiKeyConfigured?"已启用鉴权":"未配置密钥，仅建议本机使用"}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">默认模型</span><span class="stat-icon amber">${I("models")}</span></div>
          <div><div class="value text" title="${n(i.defaultModel||"目录第一项")}">${n(i.defaultModel||"目录第一项")}</div><div class="hint">profile: ${n(i.profile||"auto")}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">运行时长 · 版本</span><span class="stat-icon slate">${I("clock")}</span></div>
          <div><div class="value" style="font-size:20px">${n(ne(t.uptimeSec*1e3))}</div><div class="hint" id="versionHint">当前 v${n(t.version)} · 最新版本检查中…</div><div style="margin-top:6px"><span class="badge" id="versionBadge">待检查</span></div></div>
        </div>
      </div>
      <div class="grid two-col" style="margin-top:16px">
        <div class="card">
          <div class="card-head"><div><h2>连接信息</h2><div class="desc">客户端使用下方地址和 API 密钥接入网关</div></div></div>
          <div class="copy-row"><code>${n(s)}</code><button class="btn sm" data-copy="${n(s)}">${I("copy","sm")}复制</button></div>
          <div class="copy-row" style="margin-top:8px"><code>${n(location.origin+"/admin")}</code><button class="btn sm" data-copy="${n(location.origin+"/admin")}">${I("copy","sm")}复制</button></div>
          <dl class="kv" style="margin-top:16px">
            <dt>监听地址</dt><dd class="mono">${n(t.bound.host)}:${n(t.bound.port)}</dd>
            <dt>配置目录</dt><dd class="mono">${n(t.configDir||"~/.config/doubao-cloud-dispatch")}</dd>
            <dt>接口协议</dt><dd>OpenAI Responses / Chat Completions / Anthropic Messages；流式与工具调用均按标准增量输出</dd>
          </dl>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>命令行快速开始</h2><div class="desc">初始化、导入账号、生成密钥都可以用 CLI 一键完成，也可以直接在本页面操作</div></div></div>
          <div class="codebox">dcd setup
dcd accounts add --label 主账号 --cookie-file &lt;cookie.json&gt;
dcd keys add --label codex
dcd config set --default-model &lt;模型ID&gt;
dcd doctor</div>
          <div class="row" style="margin-top:12px"><button class="btn sm" data-copy="dcd setup">${I("copy","sm")}复制 setup</button><button class="btn sm" data-copy="dcd doctor">${I("copy","sm")}复制 doctor</button></div>
        </div>
      </div>
      <div class="card" style="margin-top:16px">
        <div class="card-head">
          <div><h2>版本与客户端</h2><div class="desc">客户端画像包、跨端版本态势、版本巡检与桌面适配器统一收进「版本中心」，新增/回滚版本画像可热加载，不再堆在概览页。</div></div>
          <div class="row"><button class="btn sm" type="button" data-goto-tab="versions">${I("layers","sm")}进入版本中心</button></div>
        </div>
        <div class="quick-links">
          <button class="quick-link" type="button" data-goto-tab="accounts">${I("accounts","sm")}<span><b>账号池</b><small>登录态、额度与自动签到</small></span></button>
          <button class="quick-link" type="button" data-goto-tab="config">${I("config","sm")}<span><b>网关配置</b><small>模型、通道、流式与路由参数</small></span></button>
          <button class="quick-link" type="button" data-goto-tab="risk">${I("shield","sm")}<span><b>风控中心</b><small>线路隔离、动态策略与事件</small></span></button>
          <button class="quick-link" type="button" data-goto-tab="status">${I("status","sm")}<span><b>运行状态</b><small>调用统计与冷却记录</small></span></button>
        </div>
      </div>`,Qe(t,t.releaseVersion),ft(t).catch(()=>{})}function Rt(e){e.innerHTML=`
    <div class="versions-hero card">
      <div class="card-head">
        <div>
          <h2>客户端版本中心</h2>
          <div class="desc">统一管理桌面适配器、跨端版本态势、版本巡检与客户端画像包；新增版本画像热加载生效，历史版本可回滚，全部变更留痕可追溯。</div>
        </div>
        <div class="row">
          <button class="btn sm" type="button" data-goto-tab="overview">${I("overview","sm")}返回概览</button>
          <button class="btn sm" type="button" data-goto-tab="accounts">${I("accounts","sm")}账号池</button>
        </div>
      </div>
    </div>
    <div data-version-center="1" class="version-center-host"></div>`}function It(e){return e?`请求 ${e.requests} · 成功 ${e.successes} · 失败 ${e.failures}`+(e.lastDurationMs!=null?` · 上次 ${ne(e.lastDurationMs)}`:"")+(e.lastUsedAt?` · ${ee(e.lastUsedAt)}`:""):"请求 0 · 成功 0 · 失败 0"}function st(e){return(S.routing?.accounts||[]).find(t=>t.id===e)||null}function Pt(){const e=S.routing?.strategy||"round_robin";return e==="balanced"?"备用按实时额度加权，主账号仅兜底":e==="priority"?"按优先级顺位":"轮询"}function nt(e){if(e&&e.enabled===!1)return{cls:"",text:"线路已停用"};if(e&&e.blocked){if(e.block?.requiresManualVerification===!0)return{cls:"danger",text:"人工验证挂起"};const t=e.block?.code?" · "+e.block.code:"";return{cls:"warn",text:"冷却中 · "+ne(e.block?.remainingMs)+t}}return{cls:"ok",text:"正常"}}function Nt({usableRoutes:e=0,totalRoutes:t=0,shareHtml:s="暂无请求"}={}){return`
    <div class="rov-item"><div class="k">路由策略</div><div class="v">${n(Pt())}</div></div>
    <div class="rov-item"><div class="k">可用线路</div><div class="v">${e} / ${t}</div></div>
    <div class="rov-item"><div class="k">实际分流（本次进程）</div><div class="v">${s}</div></div>`}function Vt({list:e,quotaKnown:t,quotaTotal:s,checkedCount:i,claimableCount:l,pendingCount:v,noneCount:m,errorCount:k,enabled:$,sessionOk:L,cooling:y}){return`
    <div class="acc-sum-item" title="所有账号最近一次持久化额度快照之和"><div><div class="k">可用额度合计</div><div class="v">${t.length?J(s):"—"}<small> 积分 · ${t.length}/${e.length} 个账号</small></div></div><div class="stat-icon brand">${I("chart","sm")}</div></div>
    <div class="acc-sum-item" title="按签到判断拆分：已签到 / 今日可签（待自动领取）/ 暂不可领 / 待检查 / 异常"><div><div class="k">签到状态</div><div class="v" style="font-size:13px">已签到 ${i} · 今日可签 ${l}（待自动领取） · 暂不可领 ${m} · 待检查 ${v} · 异常 ${k}</div></div><div class="stat-icon ok">${I("check","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">全部账号</div><div class="v">${e.length}</div></div><div class="stat-icon brand">${I("accounts","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">启用 / 停用</div><div class="v">${$}<small> / ${e.length-$}</small></div></div><div class="stat-icon ok">${I("check","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">登录态正常</div><div class="v">${L}<small> / ${e.length}</small></div></div><div class="stat-icon warn">${I("qr","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">冷却 / 验证挂起</div><div class="v">${y}</div></div><div class="stat-icon danger">${I("clock","sm")}</div></div>`}function _e(e){return e?`<div class="bulk-bar"><span>已选 <b>${e}</b> 个账号</span><div class="row">
    <button class="btn sm" type="button" data-bulk="enable">批量启用</button>
    <button class="btn sm" type="button" data-bulk="disable">批量停用</button>
    <button class="btn sm danger" type="button" data-bulk="delete">${I("trash","sm")}批量删除</button>
    <button class="btn sm ghost" type="button" data-bulk="clear">取消选择</button>
  </div></div>`:""}function Ht(e){return(e.routes||[]).map(t=>{const s=nt(t),l=t.offlineConfigured||/iOS 离线/i.test(t.label||"")?t.offlineConfigured?' <span class="badge">脱机包</span>':' <span class="badge warn">未配置脱机包</span>':"";return`<div class="route-row">
      <span class="route-name">${n(t.label||t.profile)}${l}</span>
      <span class="route-channel mono">${n(t.channel||t.surface||"")}</span>
      <span class="badge ${s.cls}">${n(s.text)}</span>
    </div>`}).join("")}function jt(e){const t=Ve(e),s=[t.planName?`<span class="quota-plan-pill">${n(t.planName)}</span>`:"",...t.summaries.map(L=>`<span class="quota-sub-item">${n(L.title)} <b>${J(L.remainingAmount)}</b></span>`)].join(""),i=[],l=t.status==="done"||t.status==="none"||t.status==="claimable";t.status==="claimable"&&i.push("后台将自动脱机签到"),t.status==="none"&&t.claimable===!1&&i.push("今日无「立即签到」按钮"),t.status==="done"&&(t.rewardAmount!=null&&i.push("本次奖励 +"+J(t.rewardAmount)),t.continuousDays!=null&&i.push("连续 "+t.continuousDays+" 天"),t.totalRewardAmount!=null&&i.push("累计 "+J(t.totalRewardAmount))),t.at&&i.push((t.status==="done"?"完成 ":"检查 ")+ee(t.at)),t.reasonLabel&&t.status!=="claimable"&&t.status!=="none"&&i.push("原因："+t.reasonLabel),t.error&&t.status==="error"&&i.push("失败原因："+t.error),t.nextAttemptAt&&!l&&t.status!=="claimable"&&i.push("下次重试 "+ee(t.nextAttemptAt));const v=t.auto?.state==="failed"||t.auto?.state==="claim_rejected",m=t.status==="claimable"||v||e.enabled===!1&&t.status!=="done"&&t.status!=="none",k=t.status==="claimable"?"立即签到":v?"重试签到":"检查签到",$=i.length?`<div class="checkin-detail">${n(i.join(" · "))}</div>`:"";return{html:`<div class="acc-quota ${t.quotaOk?"":"is-empty"}" title="${n(t.o?.quotaError||"")}">
      <div class="acc-quota-main">
        <div class="acc-quota-label"><span class="dot"></span>可用额度</div>
        <div class="acc-quota-value">${t.quotaOk?J(t.total)+"<small>积分</small>":"暂不可用"}</div>
        <div class="acc-quota-sub">${s||(t.quotaOk?"<span>暂无套餐分项</span>":`<span>${n(t.o?t.o.quotaError||"额度读取失败":"尚未刷新 · 点右上角刷新")}</span>`)}</div>
      </div>
      <div class="acc-quota-side">
        <span class="checkin-pill ${t.status}" title="${n(t.pillTitle)}">${n(t.pillText)}</span>
        ${m?`<button class="btn sm ${t.status==="claimable"?"primary":""}" type="button" data-action="checkin-now" data-id="${n(e.id)}">${k}</button>`:""}
      </div>
    </div>
    ${$}
    ${t.o?.fetchedAt?`<div class="acc-quota-fetch">快照时间 ${n(ee(t.o.fetchedAt))}</div>`:""}`}}function Ot(e,{index:t,total:s,checked:i}){const l=e.cooldowns&&e.cooldowns.length?'<br><span class="badge '+(e.cooldowns.some(ve)?"danger":"warn")+'">'+e.cooldowns.map($=>n(bt($))).join(" / ")+"</span>":"",v=st(e.id);let m;e.primary?m='<span class="badge brand" title="有备用账号时主账号不进日常池，只在备用账号全部失败/冷却后兜底">主账号 · 兜底</span>':S.routing?.strategy==="balanced"&&v&&v.share!=null?m=`<span class="badge brand" title="按实时额度占比、闲置时长、临期额度加成加权抽签，权重来自本地额度快照">备用 · 加权 ${v.share}%</span>`:m='<span class="badge brand">备用</span>';const k=jt(e);return`
    <div class="account-card ${i?"selected":""}" data-id="${n(e.id)}">
      <div class="acc-head">
        <label class="select-check" title="选择账号"><input type="checkbox" data-select-id="${n(e.id)}" ${i?"checked":""} aria-label="选择账号 ${n(e.label)}"></label>
        <div class="avatar">${n(String(e.nickname||e.label||"豆").slice(0,1).toUpperCase())}</div>
        <div class="acc-head-main">
          <div class="acc-title"><span class="rank-chip">#${t+1}</span><span class="acc-name" title="${n(e.nickname||e.label)}">${n(e.label)}</span>${e.nickname&&e.nickname!==e.label?`<span class="acc-nick" title="豆包账号昵称">${n(e.nickname)}</span>`:""}${m}<span class="badge ${e.enabled?"ok":""}" title="${e.enabled?"参与网关路由与请求":"停用仅停止网关路由与请求，后台仍会自动签到"}">${e.enabled?"已启用":"已停用"}</span>${e.identity?`<span class="badge ok" title="独立设备身份 ${n(e.identity.deviceIdMasked||"")}">${n(e.identity.label||e.surface)}</span>`:'<span class="badge warn" title="旧账号未绑定独立设备身份，建议点击扫码续期重新绑定">身份未绑定</span>'}</div>
          <div class="acc-sub" title="账号 ID：${n(e.id)}">优先级 ${n(e.priority)} · 更新 ${n(ee(e.updatedAt))} · <span class="mono">${n(e.id)}</span></div>
        </div>
        <button class="acc-refresh-btn" type="button" data-action="refresh-account" data-id="${n(e.id)}" title="刷新该账号额度、签到与名称" aria-label="刷新账号 ${n(e.label)}">${I("refresh","sm")}</button>
      </div>
      <div class="acc-meta">
        <div><div class="k">登录态</div><div class="v"><span class="badge ${e.hasSession?"ok":"warn"}" style="padding:1px 6px">${e.hasSession?"有效 sessionid":"缺少 sessionid"}</span></div></div>
        <div><div class="k">登录端身份</div><div class="v">${e.identity?`${n(e.identity.label||e.surface)} · <span class="mono">${n(e.identity.deviceIdMasked||e.identity.fpMasked)}</span>`:"未绑定独立身份"}</div></div>
        <div><div class="k">最近使用</div><div class="v">${e.stats?.lastUsedAt?n(ee(e.stats.lastUsedAt)):"尚未调用"}</div></div>
      </div>
      <div class="route-list">${Ht(e)}</div>
      ${k.html}
      <div class="acc-note">${n(It(e.stats))}${e.stats?.lastError?" · 最近错误："+n(e.stats.lastError):""}${l}</div>
      <div class="acc-usage-brief"><span>Token 消耗（估算）</span><b>${J(e.usage?.totals?.totalTokens||0)}</b><small>${J(e.usage?.totals?.requests||0)} 次成功请求</small></div>
      <div class="acc-actions">
        <button class="btn sm icon-only" type="button" data-action="move-up" data-id="${n(e.id)}" title="上移" aria-label="上移" ${t===0?"disabled":""}>${I("up","sm")}</button>
        <button class="btn sm icon-only" type="button" data-action="move-down" data-id="${n(e.id)}" title="下移" aria-label="下移" ${t===s-1?"disabled":""}>${I("down","sm")}</button>
        <button class="btn sm soft" type="button" data-action="usage" data-id="${n(e.id)}">${I("chart","sm")}积分 · Token</button>
        <button class="btn sm soft" type="button" data-action="edit" data-id="${n(e.id)}">${I("edit","sm")}编辑</button>
        <button class="btn sm soft" type="button" data-action="qr-update" data-id="${n(e.id)}" data-label="${n(e.label)}" data-surface="${n(e.surface||"")}" data-profile="${n(e.profile||"")}">${I("qr","sm")}扫码续期</button>
        <button class="btn sm" type="button" data-action="test" data-id="${n(e.id)}">测试连通</button>
        ${e.cooldowns&&e.cooldowns.length?`<button class="btn sm soft" type="button" data-action="clear-cd" data-id="${n(e.id)}">${e.cooldowns.some(ve)?"已验证 · 恢复账号":"清除冷却"}</button>`:""}
        <span class="spacer"></span>
        ${e.primary?"":`<button class="btn sm" type="button" data-action="primary" data-id="${n(e.id)}">设为主账号</button>`}
        <button class="btn sm" type="button" data-action="toggle" data-id="${n(e.id)}" data-enabled="${e.enabled?"0":"1"}">${e.enabled?"停用":"启用"}</button>
        <button class="btn sm icon-only danger" type="button" data-action="delete" data-id="${n(e.id)}" data-label="${n(e.label)}" title="删除账号" aria-label="删除账号">${I("trash","sm")}</button>
      </div>
    </div>`}async function Dt(e=!1){const t=await F("/accounts"+(e?"?refresh=1":""));return S.accounts=t.accounts||[],S.routing=t.routing||null,S.routeSummary=t.routeSummary||null,t}function Ft(e){const t=S.accQuery.trim().toLowerCase();if(t&&![e.label,e.id,e.profile].map(i=>String(i||"").toLowerCase()).join(" ").includes(t))return!1;if(S.accFilter==="enabled")return!!e.enabled;if(S.accFilter==="disabled")return!e.enabled;if(S.accFilter==="attention"){const s=Ve(e),i=(e.routes||[]).some(l=>l.blocked);return!e.hasSession||!!e.accountBlock||i||s.status==="error"||s.authInvalid}return!0}async function Ut(e){const t=S.accForceRefresh===!0;S.accForceRefresh=!1;const s=await Dt(t),i=new Set(S.accounts.map(y=>y.id));S.accSelected=new Set([...S.accSelected].filter(y=>i.has(y)));const l=[["all","全部"],["enabled","启用"],["disabled","停用"],["attention","需关注"]];e.innerHTML=`
    ${s.legacyKeyConfigured&&!S.accounts.length?'<div class="alert info" style="margin-bottom:14px">当前没有配置账号池条目，网关仍会兼容使用旧版 Cookie 文件；扫码添加账号后会自动切到账号池轮询与故障切换。</div>':""}
    <div class="card">
      <div class="card-head">
        <div><h2>豆包账号池</h2><div class="desc">多账号池实时分流：备用账号按实时额度加权、主账号仅兜底；同账号可挂多条通道线路，冷却只作用于失败的「账号+通道线路」，自动切该账号其它通道或下个账号，不再整号/整池冷却；后台按调度自动签到（停用账号也会签）。动态策略与事件在「风控中心」。</div></div>
        <div class="row">
          <button class="btn sm" type="button" id="accReloadBtn">${I("refresh","sm")}刷新</button>
          <button class="btn primary sm" type="button" id="qrAddBtn">${I("qr","sm")}扫码登录</button>
        </div>
      </div>
      <div class="route-overview" id="routeOverview"></div>
      <div class="acc-summary" id="accSummary"></div>
      <div class="toolbar">
        <div class="toolbar-left">
          <div class="search-box">${I("search","sm")}<input id="accSearch" type="text" placeholder="搜索备注 / ID / profile" value="${n(S.accQuery)}" aria-label="搜索账号"></div>
          <div class="segmented" id="accFilterSeg" role="tablist" aria-label="账号筛选">
            ${l.map(([y,f])=>`<button type="button" class="seg-btn ${S.accFilter===y?"active":""}" data-filter="${y}" role="tab" aria-selected="${S.accFilter===y}">${f}</button>`).join("")}
          </div>
        </div>
        <label class="chip-check"><input type="checkbox" id="accSelectAll"> 全选当前结果</label>
      </div>
      <div id="accBulk"></div>
      <div class="account-grid" id="accountGrid"></div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="details-card">
        <details>
          <summary>${I("manual","sm")}高级：手动粘贴 Cookie 导入 <span class="chev">${I("chevron","sm")}</span></summary>
          <div class="details-body">
            <form id="accountForm" class="stack">
              <div class="inline">
                <div class="field"><label for="accLabel">账号名称（可选）</label><input id="accLabel" type="text" placeholder="留空自动使用豆包昵称" maxlength="80"></div>
                <div class="field" style="flex:0 0 auto;min-width:auto"><label>启用</label><label class="chip-check"><input id="accEnabled" type="checkbox" checked> 添加后立即参与路由</label></div>
              </div>
              <div class="field"><label for="accCookie">Cookie 登录态</label><textarea id="accCookie" placeholder="粘贴 doubao.com 的 Cookie 头字符串，或 {&quot;sessionid&quot;:&quot;...&quot;} 形式的 JSON 对象" required></textarea><div class="help">需要包含 sessionid / sessionid_ss 等登录字段；添加前会校验格式并只返回脱敏摘要。</div></div>
              <div class="row"><button class="btn primary" type="submit" id="accAddBtn">添加账号</button></div>
            </form>
          </div>
        </details>
      </div>
    </div>`;function v(){return S.accounts.filter(Ft)}function m(y){const f=S.accounts,M=f.filter(c=>c.enabled).length,j=f.filter(c=>c.hasSession).length,p=f.filter(c=>c.accountBlock||(c.routes||[]).some(g=>g.blocked)).length,b=f.map(c=>({a:c,p:Ve(c)})),w=b.filter(c=>c.p.quotaOk),x=w.reduce((c,g)=>c+(Number(g.p.total)||0),0),O=b.filter(c=>c.p.status==="done").length,V=b.filter(c=>c.p.status==="claimable").length,W=b.filter(c=>c.p.status==="todo").length,o=b.filter(c=>c.p.status==="none").length,h=b.filter(c=>c.p.status==="error").length,B=S.routeSummary||{},q=Number(B.usableRoutes??0),T=Number(B.totalRoutes??0),H=f.map(c=>[c,Number(c.stats?.requests)||0]).filter(([,c])=>c>0),_=H.reduce((c,[,g])=>c+g,0),se=_===0?"暂无请求":H.sort((c,g)=>g[1]-c[1]).map(([c,g])=>`${n(c.label)} ${g} · ${(g/_*100).toFixed(1)}%`).join("，");a("#routeOverview",y).innerHTML=Nt({usableRoutes:q,totalRoutes:T,shareHtml:se}),a("#accSummary",y).innerHTML=Vt({list:f,quotaKnown:w,quotaTotal:x,checkedCount:O,claimableCount:V,pendingCount:W,noneCount:o,errorCount:h,enabled:M,sessionOk:j,cooling:p}),te("#accFilterSeg .seg-btn",y).forEach(c=>{const g=c.dataset.filter===S.accFilter;c.classList.toggle("active",g),c.setAttribute("aria-selected",g?"true":"false")});const d=v(),r=a("#accountGrid",y);f.length?d.length?r.innerHTML=d.map(c=>{const g=f.findIndex(u=>u.id===c.id);return Ot(c,{index:g,total:f.length,checked:S.accSelected.has(c.id)})}).join(""):r.innerHTML='<div class="empty" style="border:1px dashed var(--line-strong);border-radius:14px;padding:36px 18px;grid-column:1/-1">没有匹配当前搜索或筛选的账号<br><button class="btn sm" type="button" data-action="clear-filters" style="margin-top:10px">清除筛选</button></div>':r.innerHTML=`<div class="empty" style="border:1px dashed var(--line-strong);border-radius:14px;padding:42px 18px;grid-column:1/-1">
        <div style="font-size:14px;color:var(--text);font-weight:600;margin-bottom:6px">还没有豆包账号</div>
        <div style="margin-bottom:14px">点击「扫码登录」用豆包 App 登录，登录态会自动写入账号池</div>
        <button class="btn primary" type="button" data-action="qr-add">${I("qr","sm")}扫码登录添加账号</button>
      </div>`,a("#accBulk",y).innerHTML=_e(S.accSelected.size),k(y)}function k(y){const f=a("#accSelectAll",y);if(!f)return;const M=v(),j=M.filter(p=>S.accSelected.has(p.id)).length;f.checked=M.length>0&&j===M.length,f.indeterminate=j>0&&j<M.length}function $(y){te(".account-card",y).forEach(f=>{const M=f.dataset.id,j=a("[data-select-id]",f),p=S.accSelected.has(M);f.classList.toggle("selected",p),j&&(j.checked=p)}),a("#accBulk",y).innerHTML=_e(S.accSelected.size),k(y)}m(e),_t(e,m,$);const L=a("#accSearch",e);L.addEventListener("input",()=>{S.accQuery=L.value,S.accSelected.clear(),m(e)}),a("#accFilterSeg",e).addEventListener("click",y=>{const f=y.target.closest("[data-filter]");f&&(S.accFilter=f.dataset.filter,S.accSelected.clear(),m(e))}),a("#accSelectAll",e).addEventListener("change",y=>{const f=v();y.target.checked?f.forEach(M=>S.accSelected.add(M.id)):f.forEach(M=>S.accSelected.delete(M.id)),$(e)}),a("#accountGrid",e).addEventListener("change",y=>{const f=y.target.closest("[data-select-id]");f&&(f.checked?S.accSelected.add(f.dataset.selectId):S.accSelected.delete(f.dataset.selectId),$(e))})}function _t(e,t,s){const i=a("#qrAddBtn",e);i&&i.addEventListener("click",()=>Ce({}));const l=a("#accReloadBtn",e);l&&l.addEventListener("click",()=>{S.accForceRefresh=!0,Z("accounts")}),e.onclick=async m=>{const k=m.target.closest("button[data-bulk]");if(k){const f=k.dataset.bulk;if(f==="clear"){S.accSelected.clear(),s(e);return}const M=[...S.accSelected];if(!M.length||f==="delete"&&!confirm("确认批量删除选中的 "+M.length+" 个账号？此操作不可撤销。"))return;k.disabled=!0;try{await F("/accounts/batch",{method:"POST",body:{action:f,ids:M}}),D(f==="delete"?"已删除 "+M.length+" 个账号":"已批量"+(f==="enable"?"启用":"停用")+" "+M.length+" 个账号"),S.accSelected.clear(),await Z("accounts")}catch(j){X(j),k.disabled=!1}return}const $=m.target.closest("button[data-action]");if(!$)return;const L=$.dataset.id,y=$.dataset.action;if(y==="qr-add"){Ce({});return}if(y==="qr-update"){Ce({accountId:L,label:$.dataset.label||"",surface:$.dataset.surface||"",profile:$.dataset.profile||""});return}if(y==="clear-filters"){S.accQuery="",S.accFilter="all",S.accSelected.clear(),t(e);const f=a("#accSearch",e);f&&(f.value="");return}if(y==="usage"){const f=S.accounts.find(M=>M.id===L);f&&qt(f);return}if(y==="checkin-now"){await at(L,$);return}if(y==="refresh-account"){$.disabled=!0;const f=$.innerHTML;$.innerHTML='<span class="spinner"></span>';try{await F("/accounts/"+encodeURIComponent(L)+"/refresh",{method:"POST",body:{}}),D("已刷新该账号额度、签到与名称"),await Z("accounts")}catch(M){X(M),$.disabled=!1,$.innerHTML=f}return}if(y==="edit"){const f=S.accounts.find(M=>M.id===L);f&&Mt(f);return}if(y==="move-up"||y==="move-down"){const f=S.accounts.map(p=>p.id),M=f.indexOf(L),j=y==="move-up"?M-1:M+1;if(M<0||j<0||j>=f.length)return;[f[M],f[j]]=[f[j],f[M]],$.disabled=!0;try{await F("/accounts/reorder",{method:"POST",body:{ids:f}}),D("账号顺序已更新"),await Z("accounts")}catch(p){X(p),$.disabled=!1}}else if(y==="clear-cd"){const M=!!S.accounts.find(j=>j.id===L)?.cooldowns?.some(ve);if(M&&!confirm("确认已在豆包官方客户端完成该账号的人机验证（滑块/语义验证）？清除后网关会重新放行该账号，且不会自动探测。"))return;$.disabled=!0;try{await F("/accounts/"+encodeURIComponent(L)+"/clear-cooldowns",{method:"POST"}),D(M?"已恢复账号，网关将重新放行":"已清除该账号冷却"),await Z("accounts")}catch(j){X(j),$.disabled=!1}}else if(y==="toggle"){$.disabled=!0;try{await F("/accounts/"+encodeURIComponent(L),{method:"PATCH",body:{enabled:$.dataset.enabled==="1"}}),D("已更新账号状态"),await Z("accounts")}catch(f){X(f),$.disabled=!1}}else if(y==="primary"){$.disabled=!0;try{await F("/accounts/"+encodeURIComponent(L)+"/primary",{method:"POST"}),D("已设为主账号"),await Z("accounts")}catch(f){X(f),$.disabled=!1}}else if(y==="test"){$.disabled=!0,$.innerHTML='<span class="spinner"></span> 测试中';try{const f=await F("/accounts/"+encodeURIComponent(L)+"/test",{method:"POST"});f.ok?D("连通成功，读取到 "+f.modelCount+" 个模型"):D("账号不可用："+(f.message||"未知错误"),!0)}catch(f){X(f)}finally{$.disabled=!1,$.textContent="测试连通"}}else if(y==="delete"){if(!confirm("确认删除账号「"+($.dataset.label||L)+"」？此操作不可撤销。"))return;$.disabled=!0;try{await F("/accounts/"+encodeURIComponent(L),{method:"DELETE"}),D("账号已删除"),await Z("accounts")}catch(f){X(f),$.disabled=!1}}};const v=a("#accountForm",e);v&&v.addEventListener("submit",async m=>{m.preventDefault();const k=a("#accAddBtn");k.disabled=!0,k.innerHTML='<span class="spinner"></span> 添加中';try{await F("/accounts",{method:"POST",body:{label:a("#accLabel").value.trim(),cookie:a("#accCookie").value.trim(),enabled:a("#accEnabled").checked}}),D("账号已添加"),await Z("accounts")}catch($){X($),k.disabled=!1,k.textContent="添加账号"}})}async function Wt(e){const t=await F("/keys");S.keys=t;const s=(t.keys||[]).map(l=>`
      <tr>
        <td><b>${n(l.label)}</b>${l.id===t.activeKeyId?' <span class="badge brand">当前</span>':""}<div class="muted small mono">${n(l.id)}</div></td>
        <td><span class="mono key-text">${n(Me(l.key))}</span><div class="row" style="margin-top:6px"><button class="btn sm" data-copy="${n(l.key)}">${I("copy","sm")}复制</button><button class="btn sm" data-reveal="${n(l.id)}" data-shown="0">显示</button></div></td>
        <td><span class="badge ${l.enabled?"ok":""}">${l.enabled?"启用":"停用"}</span></td>
        <td class="small muted">${n(ee(l.createdAt))}</td>
        <td><div class="row" style="gap:6px">
          <button class="btn sm" data-key-action="active" data-id="${n(l.id)}" ${!l.enabled||l.id===t.activeKeyId?"disabled":""}>设为当前</button>
          <button class="btn sm" data-key-action="toggle" data-id="${n(l.id)}" data-enabled="${l.enabled?"0":"1"}">${l.enabled?"停用":"启用"}</button>
          <button class="btn sm" data-key-action="rename" data-id="${n(l.id)}" data-label="${n(l.label)}">重命名</button>
          <button class="btn sm danger" data-key-action="delete" data-id="${n(l.id)}" data-label="${n(l.label)}">删除</button>
        </div></td>
      </tr>`).join("");e.innerHTML=`
      ${t.legacyKeyConfigured?'<div class="alert info" style="margin-bottom:14px">检测到旧版环境变量/文件中的 API Key，仍可用于鉴权。建议在下方生成新密钥，然后在客户端里替换。</div>':""}
      <div class="card">
        <div class="card-head"><div><h2>API 密钥</h2><div class="desc">每个客户端可以使用独立密钥；停用或删除后立即失效</div></div><span class="badge">${t.keys.length} 个密钥</span></div>
        <form id="keyForm" class="inline" style="margin:0 0 16px">
          <div class="field" style="max-width:340px"><label for="keyLabel">新密钥备注</label><input id="keyLabel" type="text" placeholder="例如：codex / qoder / 测试机" maxlength="80"></div>
          <button class="btn primary" type="submit" id="keyAddBtn">${I("plus","sm")}生成密钥</button>
        </form>
        ${s?'<div class="table-wrap"><table><thead><tr><th>备注</th><th>密钥</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>'+s+"</tbody></table></div>":'<div class="empty">还没有网关 API 密钥。生成一个后配置到客户端即可。</div>'}
      </div>`,a("#keyForm",e).addEventListener("submit",async l=>{l.preventDefault();const v=a("#keyAddBtn");v.disabled=!0,v.innerHTML='<span class="spinner"></span> 生成中';try{const m=await F("/keys",{method:"POST",body:{label:a("#keyLabel").value.trim()}});await navigator.clipboard?.writeText(m.key.key).catch(()=>{}),D("已生成并尝试复制到剪贴板："+Me(m.key.key)),await Z("keys")}catch(m){X(m),v.disabled=!1,v.textContent="生成密钥"}}),e.onclick=async l=>{const v=l.target.closest("[data-reveal]");if(v){const L=v.dataset.reveal,y=t.keys.find(f=>f.id===L);if(y){const f=v.closest("td").querySelector(".key-text"),M=v.dataset.shown==="1";f.textContent=M?Me(y.key):y.key,v.dataset.shown=M?"0":"1",v.textContent=M?"显示":"隐藏"}return}const m=l.target.closest("button[data-key-action]");if(!m)return;const k=m.dataset.id,$=m.dataset.keyAction;if($==="rename"){const L=prompt("新的密钥备注：",m.dataset.label||"");if(L==null)return;m.disabled=!0;try{await F("/keys/"+encodeURIComponent(k),{method:"PATCH",body:{label:L.trim()}}),D("已重命名"),await Z("keys")}catch(y){X(y),m.disabled=!1}}else if($==="toggle"){m.disabled=!0;try{await F("/keys/"+encodeURIComponent(k),{method:"PATCH",body:{enabled:m.dataset.enabled==="1"}}),D("已更新密钥状态"),await Z("keys")}catch(L){X(L),m.disabled=!1}}else if($==="active"){m.disabled=!0;try{await F("/keys/"+encodeURIComponent(k),{method:"PATCH",body:{active:!0}}),D("已设为当前密钥"),await Z("keys")}catch(L){X(L),m.disabled=!1}}else if($==="delete"){if(!confirm("确认删除密钥「"+(m.dataset.label||k)+"」？使用此密钥的客户端会立即失效。"))return;m.disabled=!0;try{await F("/keys/"+encodeURIComponent(k),{method:"DELETE"}),D("密钥已删除"),await Z("keys")}catch(L){X(L),m.disabled=!1}}}}function it(e,t,s,i){return`<div class="combobox" data-combobox data-placeholder="${n(i)}">
      <input type="hidden" id="${e}" value="${n(s||"")}">
      <button type="button" class="combobox-trigger" aria-haspopup="listbox" aria-expanded="false">
        <span class="cb-selected placeholder"><span class="cb-name">${n(i)}</span></span>
        <span class="chev">${I("chevron","sm")}</span>
      </button>
      <div class="combobox-menu hidden">
        <div class="cb-search-box">${I("search","sm")}<input type="text" class="cb-search" placeholder="搜索模型名称或 ID…" autocomplete="off"></div>
        <div class="cb-options" role="listbox"></div>
      </div>
    </div>`}function ot(e,t,{allowCustom:s=!0}={}){const i=a("[data-combobox]",e);if(!i)return;const l=a("input[type=hidden]",i),v=a(".combobox-trigger",i),m=a(".combobox-menu",i),k=a(".cb-selected",i),$=a(".cb-search",i),L=a(".cb-options",i),y={query:""};function f(w){return t.find(x=>x.id===w)}function M(){const w=l.value,x=f(w);x?(k.classList.remove("placeholder"),k.innerHTML=`<span class="cb-name">${n(x.name)}</span><span class="cb-id">${n(x.id)}</span>`):w?(k.classList.remove("placeholder"),k.innerHTML=`<span class="cb-name">自定义模型</span><span class="cb-id">${n(w)}</span>`):(k.classList.add("placeholder"),k.innerHTML=`<span class="cb-name">${n(i.dataset.placeholder||"选择模型…")}</span>`)}function j(){const w=y.query.trim().toLowerCase();let O=t.filter(V=>!w||`${V.name||""} ${V.id||""} ${V.modeName||""}`.toLowerCase().includes(w)).map(V=>{const W=l.value===V.id,o=Array.isArray(V.contextLength?.options)?V.contextLength.options:[],h=o.length?"上下文 "+o.map(q=>q.name||q.key).join("/"):V.contextWindow?Math.round(V.contextWindow/1e3)+"K":"",B=[V.modeName,h].filter(Boolean).join(" · ");return`<button type="button" class="cb-option ${W?"selected":""}" data-value="${n(V.id)}" role="option" aria-selected="${W}">
          <span class="opt-main"><span class="opt-name">${n(V.name)}</span><span class="opt-id">${n(V.id)}${B?" · "+n(B):""}</span></span>
          <span class="opt-check">${I("check","sm")}</span>
        </button>`}).join("");s&&w&&!t.some(V=>V.id.toLowerCase()===w)&&(O+=`<button type="button" class="cb-option custom" data-custom="${n(y.query.trim())}"><span class="opt-main"><span class="opt-name">使用自定义模型 ID</span><span class="opt-id">${n(y.query.trim())}</span></span></button>`),s&&!w&&(O+=`<button type="button" class="cb-option" data-value=""><span class="opt-main"><span class="opt-name">留空</span><span class="opt-id">使用模型目录第一项</span></span><span class="opt-check">${I("check","sm")}</span></button>`),O||(O='<div class="cb-empty">没有匹配的模型</div>'),L.innerHTML=O,te(".cb-option",L).forEach(V=>V.addEventListener("click",()=>{l.value=V.dataset.custom||V.dataset.value||"",b(),M(),l.dispatchEvent(new Event("change",{bubbles:!0}))}))}function p(){te(".combobox.open").forEach(w=>{w!==i&&(w.classList.remove("open"),a(".combobox-menu",w)?.classList.add("hidden"))}),i.classList.add("open"),m.classList.remove("hidden"),v.setAttribute("aria-expanded","true"),j(),$.value=y.query,setTimeout(()=>$.focus(),0)}function b(){i.classList.remove("open"),m.classList.add("hidden"),v.setAttribute("aria-expanded","false")}i.dataset.placeholder=i.dataset.placeholder||"选择模型…",v.addEventListener("click",()=>i.classList.contains("open")?b():p()),$.addEventListener("input",()=>{y.query=$.value,j()}),$.addEventListener("keydown",w=>{if(w.key==="Escape"&&(b(),v.focus()),w.key==="Enter"){w.preventDefault();const x=a(".cb-option",L);x&&x.click()}}),M()}async function Qt(e){const[t,s]=await Promise.all([F("/config"),F("/models").then(o=>({ok:!0,models:o.models||[]})).catch(o=>({ok:!1,error:o.message,models:[]}))]);S.config=t,S.models=s.models;const i=t.gateway||{},l=Array.isArray(i.fallbackProfiles)?i.fallbackProfiles:[],v=Array.isArray(i.fallbackModels)?i.fallbackModels.slice():[],m=["auto","desktop","mac","ios","android"],k=["desktop","mac","ios","android"],$=(o,h=!0)=>o==null?h:!!o,L=(o,h)=>o==null||Number.isNaN(Number(o))?h:Number(o),y=["priority","round_robin","balanced"].includes(i.routingStrategy)?i.routingStrategy:"round_robin";e.innerHTML=`
      ${t.restartRequired?'<div class="alert warn" style="margin-bottom:14px">监听地址或端口已修改（当前进程仍绑定 '+n(t.bound.host)+":"+n(t.bound.port)+"），保存后需重启网关进程才生效。</div>":""}
      <div class="grid two-col">
        <div class="card">
          <div class="card-head"><div><h2>运行配置</h2><div class="desc">基础项常改；高级项覆盖流式、路由、协议端点与请求限制，均支持页面与 CLI 配置</div></div><span class="badge brand" id="cfgModeBadge">基础设置</span></div>
          <div class="mode-tabs" id="cfgModeTabs" role="tablist" aria-label="配置模式">
            <button type="button" class="mode-tab" data-cfg-mode="basic" role="tab"><b>${I("overview","sm")}基础设置</b><span>网络、默认模型、通道 profile、超时</span></button>
            <button type="button" class="mode-tab" data-cfg-mode="advanced" role="tab"><b>${I("config","sm")}高级设置</b><span>流式输出、路由策略、故障切换、协议端点、请求限制</span></button>
          </div>
          <form id="configForm" class="stack" novalidate>
            <div id="cfgBasic">
              <div class="form-section">
                <h3 style="margin-bottom:12px">网络</h3>
                <div class="form-grid">
                  <div class="field"><label for="cfgHost">监听地址</label><input id="cfgHost" type="text" value="${n(i.host)}" placeholder="127.0.0.1"><div class="help">对外暴露请配合鉴权；默认建议 127.0.0.1</div></div>
                  <div class="field"><label for="cfgPort">端口</label><input id="cfgPort" type="number" min="1" max="65535" value="${n(i.port)}"></div>
                </div>
              </div>
              <div class="form-section">
                <h3 style="margin-bottom:12px">模型与路由</h3>
                <div class="stack">
                  <div class="field">
                    <label>默认模型</label>
                    ${it("cfgModel",s.models,i.defaultModel||"","留空则使用模型目录第一项")}
                    <div class="help">${s.ok?"可选模型来自当前豆包账号目录（"+s.models.length+" 个）；也可以输入任意模型 ID。":"暂时无法读取模型目录："+n(s.error||"请先配置账号")+"。仍可手动填写模型 ID。"}</div>
                  </div>
                  <div class="field">
                    <label>备用模型（主模型排队时按顺序切换）</label>
                    <input type="hidden" id="cfgFallbackModels" value="${n(v.join(","))}">
                    <div class="row" style="gap:8px;align-items:flex-end">
                      <div style="flex:1;min-width:200px">
                        <select id="cfgFallbackPick" aria-label="选择备用模型"></select>
                      </div>
                      <button type="button" class="btn sm" id="cfgFallbackAdd">${I("plus","sm")}添加备用</button>
                    </div>
                    <div id="cfgFallbackList" class="stack" style="gap:6px;margin-top:8px"></div>
                    <div class="help">当主模型返回“前方还有 N 个任务，正在排队中”或同类排队错误时，按上面顺序自动切换备用模型；账号限流/人机验证不会切换模型。保存后热生效。</div>
                  </div>
                  <div class="field">
                    <label>默认通道 profile</label>
                    <input type="hidden" id="cfgProfile" value="${n(i.profile||"auto")}">
                    <div class="segmented" id="profileSeg" role="radiogroup" aria-label="默认通道 profile">
                      ${m.map(o=>`<button type="button" class="seg-btn ${o===i.profile?"active":""}" data-profile="${o}" role="radio" aria-checked="${o===i.profile}">${o}</button>`).join("")}
                    </div>
                    <div class="help">auto 会按下面的故障切换通道依次尝试；显式 desktop / mac / ios / android 只走指定通道及其后备。</div>
                  </div>
                  <div class="field">
                    <label>故障切换通道（auto 模式下依次尝试）</label>
                    <div class="row" id="fallbackGroup">${k.map(o=>`<label class="chip-check"><input type="checkbox" class="cfgFallback" value="${o}" ${l.includes(o)?"checked":""}> ${o}</label>`).join("")}</div>
                    <div class="help">不勾选时沿用默认通道链路；勾选后保存为显式 fallbackProfiles 列表。</div>
                  </div>
                </div>
              </div>
              <div class="form-section">
                <h3 style="margin-bottom:12px">超时</h3>
                <div class="form-grid">
                  <div class="field"><label for="cfgTimeout">上游超时</label><div class="input-suffix"><input id="cfgTimeout" type="number" min="0" max="86400" step="1" value="${n(i.timeoutSec??0)}"><span>秒</span></div><div class="help">0 表示不超时（默认），长任务不会被中途掐断；填写大于 0 的秒数则超过该时间中止本次上游请求。</div></div>
                </div>
              </div>
            </div>
            <div id="cfgAdvanced" class="config-advanced">
              <div class="form-section">
                <div class="section-kicker">Streaming</div>
                <h3 style="margin-bottom:12px">流式与输出</h3>
                <div class="setting-grid">
                  <div class="switch-row"><div><div class="sw-title">允许流式输出（SSE）</div><div class="sw-desc">关闭后，请求 stream=true 会返回 400 streaming_disabled。</div></div><label class="switch"><input type="checkbox" id="cfgStreamEnabled" ${$(i.streamEnabled,!0)?"checked":""} aria-label="允许流式输出"></label></div>
                  <div class="switch-row"><div><div class="sw-title">允许非流式输出</div><div class="sw-desc">关闭后，stream=false 或未传 stream 的请求会返回 400 non_streaming_disabled。</div></div><label class="switch"><input type="checkbox" id="cfgNonStreamEnabled" ${$(i.nonStreamEnabled,!0)?"checked":""} aria-label="允许非流式输出"></label></div>
                  <div class="field">
                    <label for="cfgKeepalive">SSE 心跳间隔</label>
                    <div class="input-suffix"><input id="cfgKeepalive" type="number" min="0" max="300000" step="500" value="${n(L(i.streamKeepaliveMs,15e3))}"><span>ms</span></div>
                    <div class="help">流式响应长时间无输出时发送 : keepalive 心跳；0 表示关闭心跳。</div>
                  </div>
                  <div class="field">
                    <label for="cfgFirstByteTimeout">首包/首事件超时</label>
                    <div class="input-suffix"><input id="cfgFirstByteTimeout" type="number" min="0" max="600" step="1" value="${n(L(i.firstByteTimeoutSec,45))}"><span>秒</span></div>
                    <div class="help">单个账号超过该时间没有任何响应事件即中止并切换下一个账号；0 表示不限制。非流式请求按整次请求耗时计算。</div>
                  </div>
                  <div class="field">
                    <label for="cfgStreamIdleTimeout">流式空闲超时</label>
                    <div class="input-suffix"><input id="cfgStreamIdleTimeout" type="number" min="0" max="600" step="1" value="${n(L(i.streamIdleTimeoutSec,60))}"><span>秒</span></div>
                    <div class="help">流式已开始输出后，事件间超过该时间仍无新事件则中止当前账号并切换下一个账号；0 表示不限制。</div>
                  </div>
                  <div class="switch-row"><div><div class="sw-title">Chat 流式附带 usage 统计</div><div class="sw-desc">仅影响 /v1/chat/completions 流式响应：开启后末尾追加一个只含 usage 的统计分片（类似 stream_options.include_usage），方便客户端统计 token；部分客户端可能不识别该分片，默认关闭。Responses / Anthropic 协议不受影响。</div></div><label class="switch"><input type="checkbox" id="cfgIncludeUsage" ${$(i.chatStreamIncludeUsage,!1)?"checked":""} aria-label="Chat 流式附带 usage 统计"></label></div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Routing &amp; Failover</div>
                <h3 style="margin-bottom:12px">账号路由与故障切换</h3>
                <div class="stack">
                  <div class="field">
                    <label>账号路由策略</label>
                    <input type="hidden" id="cfgRoutingStrategy" value="${y}">
                    <div class="segmented" id="routingSeg" role="radiogroup" aria-label="账号路由策略">
                      <button type="button" class="seg-btn ${y==="round_robin"?"active":""}" data-strategy="round_robin" role="radio" aria-checked="${y==="round_robin"}">轮询 round_robin</button>
                      <button type="button" class="seg-btn ${y==="priority"?"active":""}" data-strategy="priority" role="radio" aria-checked="${y==="priority"}">主账号优先 priority</button>
                      <button type="button" class="seg-btn ${y==="balanced"?"active":""}" data-strategy="balanced" role="radio" aria-checked="${y==="balanced"}">额度均衡 balanced</button>
                    </div>
                    <div class="help">round_robin：在启用的账号间轮流分配；priority：每次按主账号与排序顺位优先尝试；balanced：按剩余额度占比、闲置时长与临期额度做加权抽签（加性基线，不饿死低额度号）。</div>
                  </div>
                  <div class="setting-grid">
                    <div class="switch-row"><div><div class="sw-title">会话粘性路由</div><div class="sw-desc">同一会话（Codex session-id / prompt_cache_key）优先固定在同一账号，故障切号后保留暖账号列表，减少长会话跨号前缀缓存重算。</div></div><label class="switch"><input type="checkbox" id="cfgSessionSticky" ${$(i.sessionStickyEnabled,!0)?"checked":""} aria-label="会话粘性路由"></label></div>
                    <div class="switch-row"><div><div class="sw-title">复用云端会话（上下文增量续聊）</div><div class="sw-desc">同一账号且历史严格前缀增长时，只把新增的用户消息 / 工具结果增量发到已有豆包会话，避免每轮重发完整历史与工具定义；上下文压缩、换号或协议变化时自动新开会话。</div></div><label class="switch"><input type="checkbox" id="cfgContextReuse" ${$(i.contextReuseEnabled,!0)?"checked":""} aria-label="复用云端会话"></label></div>
                    <div class="switch-row"><div><div class="sw-title">账号失败自动切换</div><div class="sw-desc">关闭后每个请求只尝试一个账号；输出开始后仍不会重试，避免流式内容错位。</div></div><label class="switch"><input type="checkbox" id="cfgFailoverEnabled" ${$(i.failoverEnabled,!0)?"checked":""} aria-label="账号失败自动切换"></label></div>
                    <div class="field">
                      <label for="cfgMaxAttempts">单请求最大尝试账号数</label>
                      <div class="input-suffix"><input id="cfgMaxAttempts" type="number" min="0" max="100" step="1" value="${n(L(i.maxAccountAttempts,0))}"><span>个</span></div>
                      <div class="help">0 表示不限制，按可用账号持续故障切换。</div>
                    </div>
                    <div class="field">
                      <label for="cfgZeroQuotaWeight">零额度账号权重（balanced）</label>
                      <div class="input-suffix"><input id="cfgZeroQuotaWeight" type="number" min="0" max="20" step="0.1" value="${n(L(i.zeroQuotaWeight,.1))}"><span>权重</span></div>
                      <div class="help">额度均衡策略下已知剩余额度为 0 的账号权重。默认 0.1 仅兜底；调高后无订阅但仍可聊天的账号也会参与轮转。</div>
                    </div>
                    <div class="field">
                      <label for="cfgCooldownSec">限流冷却基准时间</label>
                      <div class="input-suffix"><input id="cfgCooldownSec" type="number" min="0" max="86400" step="1" value="${n(L(i.cooldownSec,0))}"><span>秒</span></div>
                      <div class="help">仅用于限流冷却：0=默认（710022002 / 710022004 首档至少 120 秒，连续命中指数退避，封顶 15 分钟）；retryAfter 优先。仅上游显式返回其他验证挑战时才固定挂起，需后台手动恢复。</div>
                    </div>
                    <div class="field">
                      <label for="cfgAccountMinInterval">同账号最小请求间隔</label>
                      <div class="input-suffix"><input id="cfgAccountMinInterval" type="number" min="0" max="600000" step="100" value="${n(L(i.accountMinIntervalMs,1200))}"><span>ms</span></div>
                      <div class="help">同一账号请求强制串行；命中限流后该账号间隔自适应翻倍（上限 15 秒），成功后每次只回落 20%。0 表示关闭最小间隔但仍保持串行。</div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Protocols</div>
                <h3 style="margin-bottom:12px">协议端点开关</h3>
                <div class="setting-grid">
                  <div class="switch-row"><div><div class="sw-title">OpenAI Responses</div><div class="sw-desc"><span class="mono">/v1/responses</span> · Codex 等客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableResponses" ${$(i.enableResponses,!0)?"checked":""} aria-label="启用 Responses 协议"></label></div>
                  <div class="switch-row"><div><div class="sw-title">OpenAI Chat Completions</div><div class="sw-desc"><span class="mono">/v1/chat/completions</span> · 通用 OpenAI 兼容客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableChat" ${$(i.enableChatCompletions,!0)?"checked":""} aria-label="启用 Chat Completions 协议"></label></div>
                  <div class="switch-row"><div><div class="sw-title">Anthropic Messages</div><div class="sw-desc"><span class="mono">/v1/messages</span> · Claude 兼容客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableAnthropic" ${$(i.enableAnthropic,!0)?"checked":""} aria-label="启用 Anthropic Messages 协议"></label></div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Limits</div>
                <h3 style="margin-bottom:12px">请求限制</h3>
                <div class="form-grid">
                  <div class="field">
                    <label for="cfgMaxBodyMb">请求体大小上限</label>
                    <div class="input-suffix"><input id="cfgMaxBodyMb" type="number" min="1" max="200" step="1" value="${n(L(i.maxBodyMb,20))}"><span>MB</span></div>
                    <div class="help">超过上限的请求直接返回 413，避免大请求占用内存。</div>
                  </div>
                </div>
              </div>
            </div>
            <div class="form-actions"><button class="btn primary" type="submit" id="cfgSaveBtn">保存配置</button><span class="muted small">保存后立即写入本机配置并热生效；监听地址/端口除外</span></div>
          </form>
        </div>
        <div class="stack">
          <div class="card tight">
            <h2>当前配置摘要</h2>
            <div class="cfg-summary-pills" id="cfgSummaryPills"></div>
            <dl class="kv" style="margin-top:14px">
              <dt>监听地址</dt><dd>当前进程绑定 <span class="mono">${n(t.bound?.host||i.host)}:${n(t.bound?.port||i.port)}</span></dd>
              <dt>配置目录</dt><dd class="mono">${n(S.overview?.configDir||"~/.config/doubao-cloud-dispatch")}</dd>
              <dt>通道切换</dt><dd>账号在输出前失败可自动切换；输出开始后不重试</dd>
            </dl>
          </div>
          <div class="card tight">
            <div class="card-head" style="margin-bottom:8px"><div><h2>等效 CLI 命令</h2><div class="desc">页面保存的参数都可以用 CLI 一键配置</div></div><div class="row" style="gap:6px"><button class="btn sm" type="button" id="cfgCliToggle" aria-expanded="false" style="display:none">展开</button><button class="btn sm" type="button" id="cfgCopyCli">${I("copy","sm")}复制</button></div></div>
            <div class="cfg-preview" id="cfgCliPreview"></div>
          </div>
          <div class="card tight">
            <h2>当前模型目录</h2>
            <div class="muted small" style="line-height:1.75">${s.ok?"已从当前账号读取 <b>"+s.models.length+"</b> 个可用模型，模型列表会随账号目录动态变化，不写死白名单。":"暂时未能读取模型目录，可先到账号池检查登录态。"}</div>
          </div>
        </div>
      </div>`,ot(a("#configForm",e),s.models,{allowCustom:!0});const f=a("#cfgCliPreview",e),M=a("#cfgCliToggle",e);function j(){const o=f.classList.contains("expanded");M.style.display=o||f.scrollHeight>f.clientHeight+2?"":"none"}const p=v.slice(),b=s.models.concat(p.filter(o=>!s.models.some(h=>h.id===o)).map(o=>({id:o,name:o})));function w(o){const h=b.find(B=>B.id===o);return h&&h.name&&h.name!==o?`${h.name} (${o})`:o}function x(){const o=a("#cfgFallbackModels",e),h=a("#cfgFallbackList",e),B=a("#cfgFallbackPick",e),q=a("#cfgFallbackAdd",e);o.value=p.join(","),h.innerHTML=p.length?p.map((H,_)=>`<div class="row" style="justify-content:space-between;border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--panel);gap:8px">
            <div style="min-width:0"><b>${n(w(H))}</b><div class="mono small muted">${n(H)}</div></div>
            <div class="row" style="gap:4px;flex-shrink:0">
              <button type="button" class="btn sm" data-fb-action="up" data-id="${n(H)}" ${_===0?"disabled":""} aria-label="上移">↑</button>
              <button type="button" class="btn sm" data-fb-action="down" data-id="${n(H)}" ${_===p.length-1?"disabled":""} aria-label="下移">↓</button>
              <button type="button" class="btn sm danger" data-fb-action="remove" data-id="${n(H)}">移除</button>
            </div>
          </div>`).join(""):'<div class="muted small">未配置备用模型（主模型排队时不会切换）</div>';const T=b.filter(H=>H&&H.id&&!p.includes(H.id));B.innerHTML=T.length?T.map(H=>`<option value="${n(H.id)}">${n(H.name&&H.name!==H.id?`${H.name} — ${H.id}`:H.id)}</option>`).join(""):'<option value="">（没有可添加的模型）</option>',B.disabled=!T.length,q.disabled=!T.length,W()}a("#cfgFallbackAdd",e).addEventListener("click",()=>{const h=a("#cfgFallbackPick",e).value;!h||p.includes(h)||(p.push(h),x())}),a("#cfgFallbackList",e).addEventListener("click",o=>{const h=o.target.closest("[data-fb-action]");if(!h)return;const B=h.dataset.id,q=p.indexOf(B);if(q<0)return;const T=h.dataset.fbAction;T==="remove"?p.splice(q,1):T==="up"&&q>0?[p[q-1],p[q]]=[p[q],p[q-1]]:T==="down"&&q<p.length-1&&([p[q+1],p[q]]=[p[q],p[q+1]]),x()});function O(){const o=S.configMode==="advanced";a("#cfgBasic",e).classList.toggle("hidden",o),a("#cfgAdvanced",e).classList.toggle("hidden",!o),a("#cfgModeBadge",e).textContent=o?"高级设置":"基础设置",te("#cfgModeTabs .mode-tab",e).forEach(h=>{const B=h.dataset.cfgMode===S.configMode;h.classList.toggle("active",B),h.setAttribute("aria-selected",B?"true":"false")})}function V(){const o=a("#cfgHost",e).value.trim(),h=a("#cfgPort",e).value.trim(),B=a("#cfgModel",e).value.trim(),q=a("#cfgProfile",e).value,T=te(".cfgFallback:checked",e).map(H=>H.value);return[["--host",o],["--port",h],["--default-model",B],["--fallback-models",a("#cfgFallbackModels",e).value.trim()],["--profile",q],["--fallback-profiles",T.join(",")],["--timeout",a("#cfgTimeout",e).value.trim()],["--stream-enabled",a("#cfgStreamEnabled",e).checked?"true":"false"],["--non-stream-enabled",a("#cfgNonStreamEnabled",e).checked?"true":"false"],["--stream-keepalive-ms",a("#cfgKeepalive",e).value.trim()],["--first-byte-timeout-sec",a("#cfgFirstByteTimeout",e).value.trim()],["--stream-idle-timeout-sec",a("#cfgStreamIdleTimeout",e).value.trim()],["--chat-stream-include-usage",a("#cfgIncludeUsage",e).checked?"true":"false"],["--routing-strategy",a("#cfgRoutingStrategy",e).value],["--failover-enabled",a("#cfgFailoverEnabled",e).checked?"true":"false"],["--session-sticky-enabled",a("#cfgSessionSticky",e).checked?"true":"false"],["--context-reuse-enabled",a("#cfgContextReuse",e).checked?"true":"false"],["--max-account-attempts",a("#cfgMaxAttempts",e).value.trim()],["--zero-quota-weight",a("#cfgZeroQuotaWeight",e).value.trim()],["--cooldown-sec",a("#cfgCooldownSec",e).value.trim()],["--account-min-interval-ms",a("#cfgAccountMinInterval",e).value.trim()],["--enable-responses",a("#cfgEnableResponses",e).checked?"true":"false"],["--enable-chat-completions",a("#cfgEnableChat",e).checked?"true":"false"],["--enable-anthropic",a("#cfgEnableAnthropic",e).checked?"true":"false"],["--max-body-mb",a("#cfgMaxBodyMb",e).value.trim()]]}function W(){const o=V().filter(([,T])=>T!=null&&T!==""),h=o.map(([T,H],_)=>T+" "+dt(H)+(_<o.length-1?" \\":""));a("#cfgCliPreview",e).textContent=`dcd config set \\
  `+h.join(`
  `),j();const B=["#cfgEnableResponses","#cfgEnableChat","#cfgEnableAnthropic"].filter(T=>a(T,e).checked).length,q=[["流式输出",a("#cfgStreamEnabled",e).checked?"已开启":"已关闭",a("#cfgStreamEnabled",e).checked],["非流式输出",a("#cfgNonStreamEnabled",e).checked?"已开启":"已关闭",a("#cfgNonStreamEnabled",e).checked],["路由策略",{priority:"优先级",balanced:"额度均衡"}[a("#cfgRoutingStrategy",e).value]||"轮询",!0],["会话粘性",a("#cfgSessionSticky",e).checked?"开启":"关闭",a("#cfgSessionSticky",e).checked],["上下文续聊",a("#cfgContextReuse",e).checked?"开启":"关闭",a("#cfgContextReuse",e).checked],["故障切换",a("#cfgFailoverEnabled",e).checked?"开启":"关闭",a("#cfgFailoverEnabled",e).checked],["模型备选",(a("#cfgFallbackModels",e).value.trim().split(",").filter(Boolean).length||0)+" 个",!!a("#cfgFallbackModels",e).value.trim()],["协议端点",B+" / 3",B>0]];a("#cfgSummaryPills",e).innerHTML=q.map(([T,H,_])=>`<span class="summary-pill"><span class="dot ${_?"ok":"warn"}"></span>${n(T)}：${n(H)}</span>`).join("")}O(),x(),W(),a("#cfgModeTabs",e).addEventListener("click",o=>{const h=o.target.closest("[data-cfg-mode]");h&&(S.configMode=h.dataset.cfgMode,O())}),a("#profileSeg",e).addEventListener("click",o=>{const h=o.target.closest("[data-profile]");h&&(a("#cfgProfile",e).value=h.dataset.profile,te(".seg-btn",a("#profileSeg",e)).forEach(B=>{B.classList.toggle("active",B===h),B.setAttribute("aria-checked",B===h?"true":"false")}),W())}),a("#routingSeg",e).addEventListener("click",o=>{const h=o.target.closest("[data-strategy]");h&&(a("#cfgRoutingStrategy",e).value=h.dataset.strategy,te(".seg-btn",a("#routingSeg",e)).forEach(B=>{B.classList.toggle("active",B===h),B.setAttribute("aria-checked",B===h?"true":"false")}),W())}),a("#configForm",e).addEventListener("input",W),a("#configForm",e).addEventListener("change",W),a("#cfgCopyCli",e).addEventListener("click",()=>$e(a("#cfgCliPreview",e).textContent)),M.addEventListener("click",()=>{const o=f.classList.toggle("expanded");M.textContent=o?"收起":"展开",M.setAttribute("aria-expanded",o?"true":"false"),j()}),a("#configForm",e).addEventListener("submit",async o=>{o.preventDefault();const h=a("#cfgSaveBtn",e);h.disabled=!0,h.innerHTML='<span class="spinner"></span> 保存中';const B={host:a("#cfgHost",e).value.trim(),port:Number(a("#cfgPort",e).value),defaultModel:a("#cfgModel",e).value.trim(),fallbackModels:a("#cfgFallbackModels",e).value.split(",").map(q=>q.trim()).filter(Boolean),profile:a("#cfgProfile",e).value,fallbackProfiles:te(".cfgFallback:checked",e).map(q=>q.value),timeoutSec:Number(a("#cfgTimeout",e).value),streamEnabled:a("#cfgStreamEnabled",e).checked,nonStreamEnabled:a("#cfgNonStreamEnabled",e).checked,streamKeepaliveMs:Number(a("#cfgKeepalive",e).value),chatStreamIncludeUsage:a("#cfgIncludeUsage",e).checked,firstByteTimeoutSec:Number(a("#cfgFirstByteTimeout",e).value),streamIdleTimeoutSec:Number(a("#cfgStreamIdleTimeout",e).value),routingStrategy:a("#cfgRoutingStrategy",e).value,failoverEnabled:a("#cfgFailoverEnabled",e).checked,sessionStickyEnabled:a("#cfgSessionSticky",e).checked,contextReuseEnabled:a("#cfgContextReuse",e).checked,maxAccountAttempts:Number(a("#cfgMaxAttempts",e).value),zeroQuotaWeight:Number(a("#cfgZeroQuotaWeight",e).value),cooldownSec:Number(a("#cfgCooldownSec",e).value),accountMinIntervalMs:Number(a("#cfgAccountMinInterval",e).value),enableResponses:a("#cfgEnableResponses",e).checked,enableChatCompletions:a("#cfgEnableChat",e).checked,enableAnthropic:a("#cfgEnableAnthropic",e).checked,maxBodyMb:Number(a("#cfgMaxBodyMb",e).value)};try{await F("/config",{method:"PUT",body:{gateway:B}}),D("配置已保存"),await Z("config")}catch(q){X(q),h.disabled=!1,h.textContent="保存配置"}})}async function Jt(e,t=!1){let s=null,i="";try{s=await F("/models"+(t?"?refresh=1":"")),S.models=s.models||[]}catch(k){i=k.message||String(k)}if(!s){e.innerHTML=`<div class="card"><div class="card-head"><div><h2>模型目录</h2><div class="desc">本地模型快照不可用时，点强制刷新用当前账号身份读取豆包目录</div></div><button class="btn sm" id="modelsRefresh">${I("refresh","sm")}强制刷新</button></div><div class="alert danger">读取模型目录失败：${n(i)}</div><div class="muted small" style="margin-top:10px">请先在“账号池”扫码登录或检查账号是否已失效（可点账号的“测试连通”）。</div></div>`,a("#modelsRefresh").addEventListener("click",()=>Z("models",!0));return}const l=S.overview?.gateway||{},v=k=>{const $=Array.isArray(k.contextLength?.options)?k.contextLength.options:[];if(!$.length)return k.contextWindow?n(Number(k.contextWindow).toLocaleString())+" tokens":"—";const L=k.contextLength?.defaultKey||"";return $.map(y=>`<span class="badge ${y.key===L?"brand":""}" title="${n(y.key)}">${n(y.name||y.key)}${y.contextWindow?" · "+n(Number(y.contextWindow).toLocaleString()):""}${y.key===L?" · 默认":""}</span>`).join(" ")},m=S.models.map(k=>`<tr><td class="mono small">${n(k.id)}</td><td><b>${n(k.name)}</b>${k.id===l.defaultModel?' <span class="badge brand">默认</span>':""}</td><td>${n(k.modeName||"—")}</td><td>${v(k)}</td></tr>`).join("");e.innerHTML=`<div class="card"><div class="card-head"><div><h2>模型目录 <span class="badge">${S.models.length} 个</span></h2><div class="desc">默认读本地快照；点强制刷新才用当前账号身份请求豆包目录；带多档上下文窗口的模型会列出全部档位（标“默认”为未选择时下发档位）</div></div><button class="btn sm" id="modelsRefresh">${I("refresh","sm")}强制刷新</button></div>${m?'<div class="table-wrap"><table><thead><tr><th>模型 ID</th><th>名称</th><th>模式</th><th>上下文窗口</th></tr></thead><tbody>'+m+"</tbody></table></div>":'<div class="empty">模型目录为空</div>'}</div>`,a("#modelsRefresh").addEventListener("click",()=>Z("models",!0))}async function Kt(e){let t=S.models;if(!t?.length)try{t=(await F("/models")).models||[],S.models=t}catch{t=[]}const s=S.overview?.gateway?.defaultModel||t[0]?.id||"",i=t.some(d=>d.id===s)?s:t[0]?.id||"",l=S.overview?.gateway||{},v=[["openai-chat-completions","OpenAI Chat Completions","/v1/chat/completions"],["openai-responses","OpenAI Responses","/v1/responses"],["anthropic-messages","Anthropic Messages","/v1/messages"]];e.innerHTML=`
      <div class="grid two-even">
        <div class="card">
          <div class="card-head"><div><h2>真实协议测试</h2><div class="desc">通过本机网关真实 /v1 端点发起请求，完整经过鉴权、账号池路由与协议层，会计入账号统计和限流；支持系统提示词、三种协议和 SSE 流式。</div></div></div>
          <form id="testForm" class="stack">
            <div class="form-grid test-setup-grid">
              <div class="field"><label for="testProtocol">协议端点</label><select id="testProtocol">${v.map(([d,r,c])=>`<option value="${d}">${r} · ${c}</option>`).join("")}</select></div>
              <div class="field"><label>模型</label>${it("testModel",t,i,t.length?"选择测试模型…":"（未读取到模型，请先配置账号）")}</div>
              <div class="field" id="testContextField" style="display:none"><label for="testContext">上下文窗口</label><select id="testContext"></select></div>
            </div>
            <div class="field"><label for="testSystem">系统提示词（可选）</label><textarea id="testSystem" style="min-height:76px" placeholder="例如：你是一个简洁的中文助手，回答不超过一句话"></textarea></div>
            <div class="field"><label for="testMessage">用户消息</label><textarea id="testMessage" placeholder="你好，请用一句话介绍自己">你好，请用一句话介绍自己</textarea></div>
            <div class="row">
              <label class="chip-check"><input type="checkbox" id="testStream" checked> 流式输出（SSE 实时渲染）</label>
              <span class="muted small">当前路由 ${n(l.routingStrategy||"—")} · 超时 ${n(String(l.timeoutSec??0))}s · 账号池统一调度</span>
            </div>
            <div class="row"><button class="btn primary" type="submit" id="testSendBtn">${I("test","sm")}发送测试</button><button class="btn" type="button" id="testClearBtn">清空结果</button><span class="muted small">Ctrl / ⌘ + Enter 发送</span></div>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>响应结果</h2><div class="desc">展示协议、HTTP 状态、账号通道、耗时、Token usage 与原始返回</div></div><div class="row"><button class="btn sm" id="testCopyBtn" type="button" disabled>${I("copy","sm")}复制文本</button></div></div>
          <div id="testMeta" class="response-meta"></div>
          <div id="testResult" class="result-box empty">还没有测试结果</div>
          <details id="testRawWrap" class="details-card" style="margin-top:12px;display:none">
            <summary>原始响应（JSON / SSE） <span class="chev">${I("chevron","sm")}</span></summary>
            <div class="details-body"><pre id="testRaw" class="codebox" style="max-height:300px;margin:0;overflow:auto"></pre></div>
          </details>
        </div>
      </div>`,ot(a("#testForm",e),t,{allowCustom:!1});const m=a("#testForm",e),k=a("#testMessage",e),$=a("#testSystem",e),L=a("#testStream",e),y=a("#testProtocol",e),f=a("#testModel",e),M=a("#testContextField",e),j=a("#testContext",e);function p(){const d=t.find(u=>u.id===f.value),r=Array.isArray(d?.contextLength?.options)?d.contextLength.options:[];if(!r.length){M.style.display="none",j.innerHTML="";return}const c=d.contextLength?.defaultKey||r[0]?.key||"",g=j.value;j.innerHTML=r.map(u=>`<option value="${n(u.key)}">${n(u.name||u.key)} · ${n(Number(u.contextWindow||0).toLocaleString())} tokens${u.key===c?"（默认）":""}</option>`).join(""),j.value=r.some(u=>u.key===g)?g:c,M.style.display=""}f.addEventListener("change",p),p();const b=a("#testSendBtn",e),w=a("#testResult",e),x=a("#testMeta",e),O=a("#testRawWrap",e),V=a("#testRaw",e),W=a("#testCopyBtn",e),o=a("#testClearBtn",e);let h="";function B(d){b.disabled=d,b.innerHTML=d?'<span class="spinner"></span> 请求中':I("test","sm")+"发送测试"}function q(){h="",w.className="result-box empty",w.textContent="还没有测试结果",x.innerHTML="",O.style.display="none",V.textContent="",W.disabled=!0}function T(d,r=""){return'<span class="badge '+r+'">'+n(d)+"</span>"}function H(d){const r=d.usage,c=[];c.push(T(d.ok?"成功":"失败",d.ok?"ok":"danger")),d.status&&c.push(T("HTTP "+d.status)),c.push(T(d.label||d.protocol||"协议测试")),d.endpoint&&c.push(T(d.endpoint)),c.push(T(d.stream?"SSE 流式":"非流式"));const g=d.model||d.meta?.model||"";if(g&&c.push(T("模型 "+g)),d.meta?.profile&&c.push(T("通道 "+d.meta.profile)),d.meta?.accountLabel&&c.push(T("账号 "+d.meta.accountLabel)),d.meta?.fallbackFrom&&c.push(T("降级自 "+d.meta.fallbackFrom,"warn")),d.durationMs!=null&&c.push(T(ne(d.durationMs))),r){const A=r.totalTokens!=null?r.totalTokens:(r.promptTokens||0)+(r.completionTokens||0),R=r.promptTokens!=null||r.completionTokens!=null?"（"+J(r.promptTokens||0)+" → "+J(r.completionTokens||0)+"）":"";c.push(T("Token "+J(A)+R+(r.estimated?" 估算":"")))}x.innerHTML=c.join("");const u=d.raw||"";u?(V.textContent=u,O.style.display=""):(O.style.display="none",V.textContent=""),W.disabled=!h}function _(d,r={}){w.className="result-box",w.innerHTML='<div class="alert danger">测试失败：'+n(d)+"</div>"+(h?'<div style="margin-top:10px">'+n(h)+"</div>":""),H({...r,ok:!1})}async function se(d){const r=performance.now(),c=await fetch("/api/admin/test",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(d)});if(c.status===401)throw We(),new Error("登录已过期，请重新登录");const g=c.headers.get("content-type")||"";if(!c.ok||!g.includes("text/event-stream")){let C=null;try{C=await c.json()}catch{C=null}if(!c.ok||!C?.ok){const z=C?.error?.message||C?.message||"HTTP "+c.status;_(z,{...C||{},status:C?.status||c.status,durationMs:C?.durationMs??Math.round(performance.now()-r)});return}h=String(C.text||""),w.className="result-box",w.textContent=h||"（空响应）",H(C);return}h="",w.className="result-box",w.textContent="",x.innerHTML=T("SSE 连接中…","brand"),O.style.display="none",V.textContent="",W.disabled=!0;const u=c.body.getReader(),A=new TextDecoder;let R="",U="",P=null;const G=C=>{C.type==="start"?x.innerHTML=[T("连接中","brand"),T(C.label||C.protocol),T(C.endpoint),T("SSE 流式")].join(""):C.type==="delta"?(h+=C.text||"",w.textContent=h):C.type==="done"&&(P=C)};for(;;){const{done:C,value:z}=await u.read();if(C)break;const Q=A.decode(z,{stream:!0});U.length<2e4&&(U+=Q),R+=Q;const K=R.split(/\r?\n\r?\n/);R=K.pop()||"";for(const Y of K)for(const ce of Y.split(/\r?\n/))if(ce.startsWith("data:"))try{G(JSON.parse(ce.slice(5).trimStart()))}catch{}}P?(P.text&&P.text.length>=h.length&&(h=P.text),P.raw&&(U=P.raw),P.ok?(w.className="result-box",w.textContent=h||"（空响应）",H({...P,raw:U||P.raw||""})):_(P.error?.message||"流式响应失败",{...P,raw:U})):_("连接已结束，但未收到 done 事件",{stream:!0,raw:U,durationMs:Math.round(performance.now()-r)})}m.addEventListener("submit",async d=>{d.preventDefault();const r=k.value.trim();if(!r){D("请输入测试消息",!0);return}const c={model:a("#testModel",e).value,protocol:y.value,system:$.value.trim(),message:r,stream:L.checked,...M.style.display!=="none"&&j.value?{contextLength:j.value}:{}};B(!0),o.disabled=!0,h="",w.className="result-box empty",w.textContent="等待网关返回…",x.innerHTML=T("请求中…","brand"),O.style.display="none",W.disabled=!0;try{await se(c)}catch(g){_(String(g?.message||g))}finally{B(!1),o.disabled=!1}}),[k,$].forEach(d=>d.addEventListener("keydown",r=>{(r.ctrlKey||r.metaKey)&&r.key==="Enter"&&(r.preventDefault(),m.requestSubmit())})),o.addEventListener("click",()=>{q(),D("已清空结果")}),W.addEventListener("click",()=>{h&&$e(h)})}async function zt(e){const t=await F("/risk?limit=100");let s=[];try{const o=await F("/accounts");s=o.accounts||[],S.routing=o.routing||S.routing,S.routeSummary=o.routeSummary||S.routeSummary}catch{s=[]}const i=t.policy||{},l=t.accountLabels||{},v=Object.values(t.blocks||{}),m=t.channels||[],k=t.events||[],$=t.summary||{},L=o=>o==null?"—":Number(o)>=1024?(Number(o)/1024).toFixed(1)+" KB":Number(o)+" B",y=m[0]||null,f=`<div class="alert ${Number($.activeChannelBlocks||0)+Number($.activeRouteBlocks||0)+Number($.activeAccountBlocks||0)>0?"danger":"ok"}" style="margin-bottom:12px">
      风控策略 <b>${i.enabled!==!1?"已启用":"已关闭"}</b> ·
      通道冷却 <b>${Number($.activeChannelBlocks||0)}</b> · 线路冷却 <b>${Number($.activeRouteBlocks||0)}</b> · 账号级冷却/挂起 <b>${Number($.activeAccountBlocks||0)}</b> ·
      人工验证挂起 <b>${Number($.manualVerifications||0)}</b>
      ${y?` · 最近通道 <b>${n(y.channel)}</b>（${n(y.lastOutcome||"—")}${y.lastCode!=null?" / "+n(String(y.lastCode)):""}）`:""}
    </div>`,M=m.length?m.map(o=>{const h=o.block,B=h?.active,q=B?`<span class="badge danger">冷却 ${n(ne(h.remainingMs))}</span>`:'<span class="badge ok">正常</span>';return`<tr>
        <td><b>${n(o.channel)}</b><div class="muted small mono">${n(o.endpoint)} · ${n(o.transport)}</div></td>
        <td>${q}</td>
        <td>${o.successes}</td>
        <td style="color:${o.failures?"var(--danger)":"inherit"}">${o.failures}</td>
        <td>${o.rateLimited}</td>
        <td>${o.verifications}</td>
        <td>${n(ne(o.avgLatencyMs))}</td>
        <td>${n(L(o.avgResponseBytes))}</td>
        <td class="small">${n(o.lastEventAt?ee(o.lastEventAt):"—")}<div class="muted small">${n(o.lastOutcome||"—")}${o.lastCode!=null?" · "+n(String(o.lastCode)):""}${o.lastSubtype?" · "+n(o.lastSubtype):""}${o.lastVerifyScene?" · "+n(o.lastVerifyScene):""}</div></td>
        <td>${B?`<button class="btn sm" data-risk-clear="${n(h.key)}">清除冷却</button>`:"—"}</td>
      </tr>`}).join(""):'<tr><td colspan="10"><div class="empty">还没有风控事件记录。新请求会按通道写入延迟与响应字节遥测。</div></td></tr>',j={profile:"线路（账号+通道）",account:"账号",channel:"通道"},p=s.map(o=>{const h=st(o.id),B=o.primary?'<span class="badge brand">主账号 · 兜底</span>':S.routing?.strategy==="balanced"&&h&&h.share!=null?`<span class="badge brand">备用 · 加权 ${h.share}%</span>`:'<span class="badge brand">备用</span>',q=o.accountBlock?' <span class="badge danger">账号级冷却/挂起</span>':"",T=o.accountBlock?.key?`<button class="btn sm" data-risk-clear="${n(o.accountBlock.key)}">清除冷却</button>`:"—";return(o.routes||[]).map(H=>{const _=nt(H),se=H.blocked&&H.block?.key?`<button class="btn sm" data-risk-clear="${n(H.block.key)}">清除冷却</button>`:"—";return`<tr>
          <td>${n(o.label)}<div class="muted small mono">${n(o.id)}</div>${B}${q}</td>
          <td>${n(H.label||H.profile)}</td>
          <td class="mono small">${n(H.channel||H.surface||"")}</td>
          <td><span class="badge ${_.cls}">${n(_.text)}</span></td>
          <td class="small">${o.stats?.requests?`请求 ${o.stats.requests}`:"暂无调用"}${o.stats?.lastUsedAt?" · "+n(ee(o.stats.lastUsedAt)):""}</td>
          <td>${se}${H.blocked&&o.accountBlock?.key?`<div class="muted small">账号：${T}</div>`:""}</td>
        </tr>`}).join("")}).join(""),b=v.length?v.map(o=>{const h=o.requiresManualVerification===!0,B=Number(o.blockedUntil)||0,q=h||B>Date.now(),T=h?"人工确认后恢复":q?ne(B-Date.now()):"已过期";return`<tr>
        <td class="mono small">${n(o.key)}</td>
        <td><span class="badge ${o.scope==="channel"?"warn":""}">${n(j[o.scope]||o.scope||"profile")}</span></td>
        <td><span class="badge ${h?"danger":q?"warn":""}">${h?"需人工验证":q?"冷却中":"已过期"}</span></td>
        <td class="small">${n(o.channel||"—")}</td>
        <td class="small">${n(o.accountId?l[o.accountId]||o.accountId:"—")}</td>
        <td class="small">${n(o.code??"—")}</td>
        <td>${n(T)}</td>
        <td class="small">${n(o.markedAt?ee(new Date(o.markedAt).toISOString()):"—")}</td>
        <td><button class="btn sm" data-risk-clear="${n(o.key)}">${h?"确认恢复":"清除"}</button></td>
      </tr>`}).join(""):'<tr><td colspan="9"><div class="empty">没有账号/通道冷却记录</div></td></tr>',w=20;let x=1;const O=o=>`<tr>
        <td class="small">${n(ee(o.at))}</td>
        <td class="small">${n(o.accountId?l[o.accountId]||o.accountId:"—")}</td>
        <td class="small">${n(o.channel||"—")}<div class="muted small mono">${n(o.endpoint||"")}</div></td>
        <td><span class="badge ${o.outcome==="success"?"ok":o.outcome==="verification"?"danger":"warn"}">${n(o.outcome||"—")}</span></td>
        <td class="small">${n(o.code??"—")}${o.httpStatus?" / HTTP "+n(String(o.httpStatus)):""}</td>
        <td class="small">${n(ne(o.latencyMs))}</td>
        <td class="small">${n(L(o.responseBytes))}</td>
        <td class="small">${n([o.subtype,o.verifyScene,o.decisionFrom].filter(Boolean).join(" · ")||"—")}</td>
      </tr>`;function V(){const o=Math.max(1,Math.ceil(k.length/w));x=Math.min(Math.max(1,x),o);const h=(x-1)*w,B=k.slice(h,h+w),q=a("#riskEventRows",e);if(!q)return;q.innerHTML=B.length?B.map(O).join(""):'<tr><td colspan="8"><div class="empty">没有事件</div></td></tr>';const T=a("#riskEventPager",e);T&&(T.style.display=k.length>w?"":"none");const H=a("#riskEventRange",e);H&&(H.textContent=k.length?`第 ${h+1}–${Math.min(h+w,k.length)} 条 / 共 ${k.length} 条`:"共 0 条");const _=a("#riskEventPageInfo",e);_&&(_.textContent=`第 ${x} / ${o} 页`);const se=a("#riskEventPrev",e),d=a("#riskEventNext",e);se&&(se.disabled=x<=1),d&&(d.disabled=x>=o)}const W=Object.entries(i.codeScopes||{}).map(([o,h])=>`"${o}": "${h}"`).join(`,
  `);e.innerHTML=`<div class="stack">
      ${f}
      <div class="card">
        <div class="card-head"><div><h2>通道状态与流量遥测（24h）</h2><div class="desc">710022004 等按「账号+通道线路」隔离冷却：只停失败线路，同账号其它平台通道与其它账号继续可用，不整号/整池冷却；延迟极短且响应字节很小的失败会记入事件表，用来识别「秒拒不费流量」。</div></div><div class="row"><button class="btn sm danger" id="riskClearChannels">清除全部通道冷却</button><button class="btn sm" id="riskRefresh">${I("refresh","sm")}刷新</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>通道 / 接口</th><th>状态</th><th>成功</th><th>失败</th><th>限流</th><th>验证</th><th>平均耗时</th><th>平均字节</th><th>最近事件</th><th>操作</th></tr></thead><tbody>${M}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>账号线路池（实时分流与冷却状态）</h2><div class="desc">逐账号逐线路展示角色、通道与冷却 / 人工验证挂起状态；活跃线路冷却可直接清除，清除后下一次请求重新参与派发。</div></div></div>
        <div class="table-wrap"><table class="pool-route-table"><thead><tr><th>账号</th><th>线路</th><th>通道</th><th>状态</th><th>最近使用 / 请求</th><th>操作</th></tr></thead><tbody>${p||'<tr><td colspan="6"><div class="empty">暂无账号线路</div></td></tr>'}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>冷却 / 挂起记录</h2><div class="desc">通道键 <span class="mono">channel:场景</span>；线路键 <span class="mono">账号ID:profile</span>；账号键 <span class="mono">账号ID:*</span>；数据持久化在 SQLite：${n("~/.config/doubao-cloud-dispatch/risk-ledger.sqlite3")}</div></div></div>
        <div class="table-wrap"><table><thead><tr><th>条目</th><th>作用域</th><th>状态</th><th>通道</th><th>账号</th><th>错误码</th><th>剩余</th><th>标记时间</th><th>操作</th></tr></thead><tbody>${b}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>动态风控策略</h2><div class="desc">所有参数存在 SQLite 的 risk_policies 表，保存后下一次请求立即生效，无需改代码或重启</div></div></div>
        <form id="riskPolicyForm" class="stack" novalidate>
          <label class="chip-check"><input id="riskEnabled" type="checkbox" ${i.enabled!==!1?"checked":""}> 启用风控记录与通道冷却</label>
          <div class="form-grid">
            <div class="field"><label for="riskWindow">共享失败关联窗口（ms）</label><input id="riskWindow" type="number" min="1000" max="3600000" value="${n(i.correlationWindowMs)}"><div class="help">窗口内不同账号同码/同通道失败达到阈值，自动升级通道冷却并撤销误伤的账号冷却</div></div>
            <div class="field"><label for="riskThreshold">共享失败账号阈值</label><input id="riskThreshold" type="number" min="1" max="100" value="${n(i.sharedFailureThreshold)}"></div>
            <div class="field"><label for="riskAccBase">账号冷却基准（ms）</label><input id="riskAccBase" type="number" min="1000" max="86400000" value="${n(i.accountCooldownBaseMs)}"></div>
            <div class="field"><label for="riskAccMax">账号冷却上限（ms）</label><input id="riskAccMax" type="number" min="1000" max="86400000" value="${n(i.accountCooldownMaxMs)}"></div>
            <div class="field"><label for="riskChBase">通道冷却基准（ms）</label><input id="riskChBase" type="number" min="1000" max="86400000" value="${n(i.channelCooldownBaseMs)}"></div>
            <div class="field"><label for="riskChMax">通道冷却上限（ms）</label><input id="riskChMax" type="number" min="1000" max="86400000" value="${n(i.channelCooldownMaxMs)}"></div>
            <div class="field"><label for="riskMult">连续命中倍率</label><input id="riskMult" type="number" min="1" max="10" step="1" value="${n(i.cooldownMultiplier)}"></div>
            <div class="field"><label for="riskRetention">事件保留天数</label><input id="riskRetention" type="number" min="1" max="365" value="${n(i.eventRetentionDays)}"></div>
            <div class="field"><label for="riskMaxConc">每通道最大并发</label><input id="riskMaxConc" type="number" min="1" max="100" value="${n(i.maxConcurrentPerChannel)}"><div class="help">跨账号共享的通道闸门，建议 1；防止同一出口并发打多个账号触发场景级风控</div></div>
            <div class="field"><label for="riskMinGap">每通道最小请求间隔（ms）</label><input id="riskMinGap" type="number" min="0" max="600000" value="${n(i.channelMinIntervalMs)}"></div>
          </div>
          <div class="field"><label for="riskScopes">错误码作用域映射（JSON）</label><textarea id="riskScopes" spellcheck="false">{
  ${n(W)}
}</textarea><div class="help">profile=账号+通道线路独立冷却（推荐，不整号冷却）；channel=按通道冷却；account=按账号冷却；off=不冷却但仍记录事件</div></div>
          <div class="row"><button class="btn primary" type="submit">保存动态策略</button><span class="muted small">保存后立即生效</span></div>
        </form>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>最近事件（100 条）</h2><div class="desc">包含成功、限流、验证及延迟/响应字节；用来动态验证秒拒与共享风控时段</div></div><div class="row" id="riskEventPager" style="gap:6px"><span class="muted small" id="riskEventRange"></span><button class="btn sm" type="button" id="riskEventPrev">上一页</button><span class="muted small" id="riskEventPageInfo"></span><button class="btn sm" type="button" id="riskEventNext">下一页</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>时间</th><th>账号</th><th>通道</th><th>结果</th><th>错误码</th><th>延迟</th><th>响应字节</th><th>验证信息</th></tr></thead><tbody id="riskEventRows"></tbody></table></div>
      </div>
    </div>`,V(),a("#riskEventPrev").addEventListener("click",()=>{x-=1,V()}),a("#riskEventNext").addEventListener("click",()=>{x+=1,V()}),a("#riskRefresh").addEventListener("click",()=>Z("risk")),a("#riskClearChannels").addEventListener("click",async()=>{if(confirm("确认清除全部通道冷却记录？仅清除本地记录。"))try{const o=await F("/risk/clear",{method:"POST",body:{scope:"channel"}});D("已清除 "+(o.cleared||0)+" 条通道冷却"),await Z("risk")}catch(o){X(o)}}),e.onclick=async o=>{const h=o.target.closest("[data-risk-clear]");if(h){h.disabled=!0;try{await F("/risk/clear",{method:"POST",body:{key:h.dataset.riskClear}}),D("已清除该条记录"),await Z("risk")}catch(B){X(B),h.disabled=!1}}},a("#riskPolicyForm").addEventListener("submit",async o=>{o.preventDefault();let h;try{h=JSON.parse(a("#riskScopes").value||"{}")}catch{D("错误码作用域必须是合法 JSON",!0);return}const B={policy:{enabled:a("#riskEnabled").checked,correlationWindowMs:Number(a("#riskWindow").value),sharedFailureThreshold:Number(a("#riskThreshold").value),accountCooldownBaseMs:Number(a("#riskAccBase").value),accountCooldownMaxMs:Number(a("#riskAccMax").value),channelCooldownBaseMs:Number(a("#riskChBase").value),channelCooldownMaxMs:Number(a("#riskChMax").value),cooldownMultiplier:Number(a("#riskMult").value),eventRetentionDays:Number(a("#riskRetention").value),maxConcurrentPerChannel:Number(a("#riskMaxConc").value),channelMinIntervalMs:Number(a("#riskMinGap").value),codeScopes:h}};try{await F("/risk/policy",{method:"PUT",body:B}),D("风控策略已保存并立即生效"),await Z("risk")}catch(q){X(q)}})}async function Zt(e){const t=await F("/status");S.status=t;const s=Object.entries(t.stats||{}),i=S.accounts.length?S.accounts:(await F("/accounts")).accounts||[];S.accounts=i;const l=Object.fromEntries(i.map(p=>[p.id,p.label])),v=t.accountSummary||{},m=t.routeSummary||{},k=Number(m.usableRoutes??0),$=Number(m.totalRoutes??0),L=Number(m.blockedRoutes??0),y=`<div class="alert ${Number(v.usable)>0?"ok":"danger"}" style="margin-bottom:12px">当前可用账号 <b>${n(String(v.usable??0))}</b> / 启用 <b>${n(String(v.enabled??0))}</b> · 待人工验证 <b>${n(String(v.manualVerification??0))}</b> · 限流冷却 <b>${n(String(v.coolingDown??0))}</b> · 可用线路 <b>${k}/${$}</b> · 线路冷却 <b>${L}</b>${Number(v.allUnavailable)?" · 全部账号不可用，请先确认上游状态后再到后台手动恢复":""}</div>`,f=s.length?s.map(([p,b])=>`<tr><td>${n(l[p]||p)}<div class="muted small mono">${n(p)}</div></td><td>${b.requests}</td><td style="color:var(--ok)">${b.successes}</td><td style="color:${b.failures?"var(--danger)":"inherit"}">${b.failures}</td><td>${n(ne(b.lastDurationMs))}</td><td class="small">${n(ee(b.lastUsedAt))}</td><td class="small">${n(b.lastError||"—")}</td></tr>`).join(""):'<tr><td colspan="7"><div class="empty">暂无账号调用统计</div></td></tr>',M=(t.cooldowns||[]).length?t.cooldowns.map(p=>{const b=ve(p),w=b?"需人工验证":p.active?"限流冷却":"已过期",x=[p.subtype?"subtype="+p.subtype:"",p.verifyScene?"scene="+p.verifyScene:"",p.reason||""].filter(Boolean).join(" · ")||"—";return`<tr><td class="mono small">${n(p.key)}</td><td><span class="badge ${b?"danger":p.active?"warn":""}">${w}</span></td><td class="small" title="${n(p.markedAt||"")}">${n(p.markedAt?ee(p.markedAt):"—")}</td><td class="small" title="${n(p.blockedUntil||"")}">${n(b?"人工确认后恢复":p.blockedUntil?ee(p.blockedUntil):"—")}</td><td>${n(b?"—":ne(p.remainingMs))}</td><td class="small">${n(p.code??"—")}</td><td class="small">${n(x)}</td><td><button class="btn sm" data-clear="${n(p.key)}">${b?"恢复账号":"清除"}</button></td></tr>`}).join(""):'<tr><td colspan="8"><div class="empty">没有冷却记录</div></td></tr>',j=ee(new Date().toISOString());e.innerHTML=`
      <div class="stack">
        ${y}
        <div class="card">
          <div class="card-head"><div><h2>账号调用统计</h2><div class="desc">按账号汇总请求、成功/失败次数与最近错误 · 页面读取时间 ${n(j)}</div></div><button class="btn sm" id="statusRefresh">${I("refresh","sm")}刷新</button></div>
          <div class="table-wrap"><table><thead><tr><th>账号</th><th>请求</th><th>成功</th><th>失败</th><th>上次耗时</th><th>上次使用</th><th>最近错误</th></tr></thead><tbody>${f}</tbody></table></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>通道冷却 / 验证记录</h2><div class="desc">通道条目按 <span class="mono">channel:场景</span> 记录共享风控，线路条目按 <span class="mono">账号ID:profile</span> 记录单号+通道线路冷却，账号条目按 <span class="mono">账号ID:*</span> 记录单号限流/验证；参数与事件在「风控中心」动态维护，清理不会影响正在进行的请求</div></div><button class="btn sm danger" id="clearAllCd">全部清除</button></div>
          <div class="table-wrap"><table><thead><tr><th>条目</th><th>状态</th><th>标记时间</th><th>冷却至</th><th>剩余</th><th>错误码</th><th>原因</th><th>操作</th></tr></thead><tbody>${M}</tbody></table></div>
        </div>
      </div>`,a("#statusRefresh").addEventListener("click",()=>Z("status")),a("#clearAllCd").addEventListener("click",async()=>{if(confirm("确认清除全部冷却/挂起记录？仅清除本地记录。"))try{const p=await F("/status/clear-cooldowns",{method:"POST",body:{all:!0}});D("已清除 "+(p.cleared||[]).length+" 条冷却"),await Z("status")}catch(p){X(p)}}),e.onclick=async p=>{const b=p.target.closest("[data-clear]");if(b){b.disabled=!0;try{await F("/status/clear-cooldowns",{method:"POST",body:{key:b.dataset.clear}}),D("已清除该条记录"),await Z("status")}catch(w){X(w),b.disabled=!1}}}}(function(){const t={explicit:"显式覆盖",env:"环境变量","hot-update":"客户端热更新",bundled:"安装包内置",identity:"账号身份",fallback:"静态基线"};function s(d){return String(d??"").replace(/[&<>"']/g,r=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[r])}function i(d){return!Array.isArray(d)||d.length===0?'<tr><td colspan="7"><div class="empty">暂无桌面适配器信息（服务端可能尚未更新到包含本面板的版本）。</div></td></tr>':d.map(r=>{const c=r.effective||{},g=r.verification==="live-verified"||r.verification==="live-verified-baseline"?`<span class="badge ok">${r.verification==="live-verified"?"实机验证通过":"基线实机验证"}</span>`:r.verification==="resource-inspected"?'<span class="badge warn">资源已核对 · 待实机验收</span>':s(r.verification||"未验证");return`<tr>
        <td><b>${s(r.label||r.surface)}</b><div class="help mono">${s(r.surface)}</div></td>
        <td><span class="mono">${s(r.profile||"—")}</span></td>
        <td><span class="mono">${s(r.channel||"—")}</span><div class="help mono">${s(r.transport||"")}</div></td>
        <td><span class="mono">${s(r.endpoint||"—")}</span></td>
        <td><span class="mono">pc ${s(c.pcVersion||"—")}</span><div class="help mono">runtime ${s(c.runtimeVersion||"—")} · chromium ${s(c.chromiumVersion||"—")}</div></td>
        <td>${s(t[c.runtimeSource]||c.runtimeSource||"—")}<div class="help mono">${s(c.channel||r.baseline?.channel||"")}</div></td>
        <td>${g}</td>
      </tr>`}).join("")}function l(d){const r=document.createElement("div");return r.className="card desktop-adapters-panel",r.dataset.desktopAdaptersPanel="1",r.style.marginTop="16px",r.innerHTML=`
      <div class="card-head"><div><h2>桌面客户端适配器</h2><div class="desc">Windows / Mac 官方客户端按账号绑定的登录端（surface）自动选择通道、协议与动态版本画像；仅新增/升级版本元数据时无需改业务代码。未绑定身份的传统 desktop profile 仍走 <span class="mono">desktop:work</span>。</div></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>平台 / 登录端</th><th>profile</th><th>通道 / transport</th><th>普通聊天接口</th><th>生效版本画像</th><th>来源 / channel</th><th>校验状态</th></tr></thead>
        <tbody>${i(d)}</tbody>
      </table></div>
      <div class="help" style="margin-top:10px">版本画像按端隔离：Mac 优先读取本机 <span class="mono">Doubao 2.app/Contents/Resources/manifest.json</span> 并叠加 hot_fix / gecko / 内置 local_webcontents；Windows 读取 <span class="mono">app/manifest.json</span> 与 local_webcontents / gecko 资源。通用旧文件 <span class="mono">samantha-hotupdate.json</span> 仅兼容 Mac，避免跨端串用。</div>`,r}function v(d,r){const c=Array.isArray(d?.surfaces)?d.surfaces:[],g=new Map(Object.entries(r?.surfaces||{}).map(([u,A])=>[u,A]));return c.length?c.map(u=>{const A=g.get(u.surface)||{},R=u.drift?.isDrifted?`<div class="help mono" style="color:#b45309">drift: ${s((u.drift.fields||[]).map(Y=>Y.field).join(", "))}</div>`:"",U=u.compatibility==="verified"?'<span class="badge ok">已验证</span>':u.compatibility==="candidate_unverified"?'<span class="badge warn">待验证 / 有差异</span>':'<span class="badge">仅基线</span>',P=u.surface==="mac-client"||u.surface==="windows-client"?`runtime ${s(u.runtimeVersion||"—")} <span class="help mono">${s(u.runtimeSource||"")}</span>`:`signer ${s(u.signerProfile||"—")} <span class="help mono">@${s(u.signerVersion||"—")}</span>`,G=A.candidateVersion?`<span class="mono">${s(A.candidateVersion)}</span>`:"—",C=A.activeAccounts!=null?String(A.activeAccounts):"—",z=A.adaptationDuration||(A.adaptationDurationMs!=null?`${A.adaptationDurationMs}ms`:"—"),Q=A.recentEvents&&A.recentEvents[0],K=Q?`<div class="help mono">${s(Q.type)} ${s(Q.at?Q.at.slice(11,16):"")}</div>`:"";return`<tr>
        <td><b>${s(u.label||u.surface)}</b><div class="help mono">${s(u.surface)}</div></td>
        <td><span class="mono">${s(u.appVersion||"—")}</span>${u.versionCode?`<div class="help mono">code ${s(u.versionCode)}</div>`:""}</td>
        <td>${G}</td>
        <td>${P}</td>
        <td>${C}</td>
        <td><span class="mono">${s(z)}</span></td>
        <td><span class="mono">${s(u.protocol?.endpoint||"—")}</span><div class="help mono">${s(u.protocol?.signing||"")}</div></td>
        <td><span class="mono">${s(u.verification||"—")}</span><div class="help mono">${s(u.verifiedAt?`verified ${u.verifiedAt}`:u.lastVerifiedVersion?`last verified ${u.lastVerifiedVersion}`:"")}</div>${K}${R}</td>
        <td>${U}</td>
      </tr>`}).join(""):'<tr><td colspan="9"><div class="empty">暂无跨端版本画像（服务端可能尚未升级到包含版本态势的版本）。</div></td></tr>'}function m(d,r){const c=document.createElement("div");c.className="card client-versions-panel",c.dataset.clientVersionsPanel="1",c.style.marginTop="16px";const g=d?.summary||{};return c.innerHTML=`
      <div class="card-head"><div><h2>跨端版本态势</h2><div class="desc">iOS / Android / Windows / macOS 统一版本画像（schema <span class="mono">dcd.client-version/v1</span>）；仅展示公开版本元数据，不包含 Cookie、device_id 或本机路径。当前共 ${s(g.total??0)} 端，已探测 ${s(g.detected??0)} 端，已验证 ${s(g.verified??0)} 端，待验证 ${s(g.candidateUnverified??0)} 端，漂移 ${s(g.drifted??0)} 端。</div></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>平台</th><th>客户端版本</th><th>待验证版本</th><th>runtime / 签名</th><th>活跃账号</th><th>适配耗时</th><th>协议入口</th><th>验证等级 / 最近事件</th><th>兼容状态</th></tr></thead>
        <tbody>${v(d,r)}</tbody>
      </table></div>
      <div class="help" style="margin-top:10px">新版本会出现 <span class="mono">candidate_unverified</span> 并列出漂移字段；完成真机线上验收后才升级为 <span class="mono">verified</span>。待验证版本、活跃账号数与首次发现→已验证耗时来自本地版本历史。命令行：<span class="mono">npm run versions:status</span>、<span class="mono">npm run versions:history</span>、<span class="mono">npm run check:version -- --client-only</span>。</div>`,c}const k={"mac-client":"macOS","windows-client":"Windows",android:"Android",ios:"iOS"};function $(d){return String(d?.message||d||"操作失败")}async function L(d,r={}){const c=await fetch(d,{credentials:"same-origin",...r});let g=null;try{g=await c.json()}catch{g=null}if(!c.ok){const u=g?.error?.message||`HTTP ${c.status}`;throw new Error(u)}return g||{}}function y(d){return d==="supported"?'<span class="badge ok">supported</span>':d==="deprecated"?'<span class="badge warn">deprecated</span>':`<span class="badge" style="color:#b91c1c;border-color:#fca5a5">${s(d||"blocked")}</span>`}function f(d,r){for(const c of d?.surfaces||[]){const g=(c.packs||[]).find(u=>u.id===r);if(g)return{surface:c,pack:g}}return null}function M(d){return d==="builtin"?'<span class="badge">内置基线</span>':d==="file"?'<span class="badge brand">外部文件</span>':`<span class="badge">${s(d||"—")}</span>`}function j(d){const r=[];d.runtimeVersion&&r.push(`<span class="cp-cell-main mono">runtime ${s(d.runtimeVersion)}</span>`),(d.signerProfile||d.signerVersion)&&r.push(`<span class="${d.runtimeVersion?"cp-cell-sub":"cp-cell-main"} mono">signer ${s(d.signerProfile||"—")}${d.signerVersion?`@${s(d.signerVersion)}`:""}</span>`);const c=[d.chromiumVersion?`Chromium ${d.chromiumVersion}`:"",d.channel||""].filter(Boolean).join(" · ");return c&&r.push(`<span class="cp-cell-sub mono">${s(c)}</span>`),r.length?r.join(""):'<span class="muted">—</span>'}function p(d){const r=d.protocol||{};return!r.endpoint&&!r.transport&&!r.profile?'<span class="muted">—</span>':`<span class="cp-cell-main mono">${s(r.endpoint||"—")}</span><span class="cp-cell-sub mono">${s([r.profile,r.transport,r.signing].filter(Boolean).join(" · "))}</span>`}function b(d){const r=Object.entries(d.capabilities&&typeof d.capabilities=="object"?d.capabilities:{});return r.length?`<div class="cp-cap-list">${r.map(([c,g])=>{let u="cp-cap",A=c;if(g===!0)A=c;else if(g===!1)u+=" off",A=c;else if(g&&typeof g=="object"){const R=g.supported===!1||g.enabled===!1,U=Array.isArray(g.options)?g.options.map(P=>typeof P=="string"?P:P&&(P.key||P.id||P.value)||"").filter(Boolean):[];R&&(u+=" off"),A=`${c}${U.length?` · ${U.join(" / ")}`:""}`}else A=`${c} = ${String(g)}`;return`<span class="${u}" title="${s(A)}">${s(A)}</span>`}).join("")}</div>`:'<span class="muted">—</span>'}function w(d,r=8){const c=d.fingerprint||{},g=d.protocol||{},u=(R,U)=>`<dt>${s(R)}</dt><dd>${U===""||U==null?'<span class="muted">—</span>':`<span class="mono">${s(U)}</span>`}</dd>`,A=R=>JSON.stringify(R??{},null,2);return`<tr class="cp-detail-row" data-pack-detail="${s(d.id)}" hidden>
      <td colspan="${r}">
        <div class="cp-detail-panel">
          <div class="cp-detail-head">
            <div><b class="mono">${s(d.id)}</b> <span class="muted small">${s(d.label||"")}</span></div>
            <div class="cp-detail-tags">${y(d.state)}${M(d.source)}${d.stateReason?`<span class="badge warn">${s(d.stateReason)}</span>`:""}</div>
          </div>
          <div class="cp-detail-grid">
            <section><h4>版本与文件</h4><dl class="cp-kv">
              ${u("appVersion",d.appVersion)}
              ${u("build",d.build)}
              ${u("versionCode",d.versionCode)}
              ${u("packageName",d.packageName)}
              ${u("runtimeVersion",d.runtimeVersion)}
              ${u("chromiumVersion",d.chromiumVersion)}
              ${u("channel",d.channel)}
              ${u("sourceRef",d.sourceRef)}
            </dl></section>
            <section><h4>协议与签名</h4><dl class="cp-kv">
              ${u("signerProfile",d.signerProfile)}
              ${u("signerVersion",d.signerVersion)}
              ${u("protocol.profile",g.profile)}
              ${u("protocol.endpoint",g.endpoint)}
              ${u("protocol.transport",g.transport)}
              ${u("protocol.signing",g.signing)}
            </dl></section>
            <section><h4>校验信息</h4><dl class="cp-kv">
              ${u("verification",d.verification)}
              ${u("verifiedAt",d.verifiedAt)}
              ${u("lastVerifiedVersion",d.lastVerifiedVersion)}
              ${u("lastVerifiedAt",d.lastVerifiedAt)}
              ${u("stateReason",d.stateReason)}
            </dl></section>
            <section><h4>公开指纹</h4><dl class="cp-kv">
              ${u("fingerprint",d.fingerprintId||c.id||"")}
              ${u("algorithm",c.algorithm||"")}
            </dl></section>
          </div>
          <div class="cp-detail-json">
            <section><h4>capabilities</h4><pre class="cp-pre">${s(A(d.capabilities))}</pre></section>
            <section><h4>requires</h4><pre class="cp-pre">${s(A(d.requires))}</pre></section>
          </div>
          <details class="cp-detail-fold">
            <summary>userAgent · 指纹组件 · 完整 JSON</summary>
            <div class="cp-detail-fold-body">
              <div class="cp-kv-label">userAgent</div>
              <pre class="cp-pre">${s(d.userAgent||"—")}</pre>
              <div class="cp-kv-label">fingerprint.components</div>
              <pre class="cp-pre">${s(A(c.components||{}))}</pre>
              <div class="cp-kv-label">完整 pack JSON</div>
              <pre class="cp-pre">${s(A(d))}</pre>
            </div>
          </details>
        </div>
      </td>
    </tr>`}function x(d){const r=Array.isArray(d?.surfaces)?d.surfaces:[];return r.length?r.map(c=>{const g=c.activeFingerprint||{},u=[...Array.isArray(c.packs)?c.packs:[]].sort((C,z)=>String(z.appVersion||"").localeCompare(String(C.appVersion||""),void 0,{numeric:!0})),A=u.map(C=>{const z=C.id===c.activePackId,Q=c.canary&&c.canary.packId===C.id?c.canary:null,K=C.source==="file",Y=[`<button class="btn-link" type="button" data-pack-action="detail" data-pack-id="${s(C.id)}">查看详情</button>`,C.state==="supported"&&!z?`<button class="btn sm soft" type="button" data-pack-action="activate" data-pack-id="${s(C.id)}" data-surface="${s(c.surface)}">设为当前</button>`:"",C.state==="supported"&&!z?`<button class="btn sm" type="button" data-pack-action="canary" data-pack-id="${s(C.id)}" data-surface="${s(c.surface)}">灰度</button>`:"",K?`<button class="btn sm" type="button" data-pack-action="edit" data-pack-id="${s(C.id)}">编辑</button>`:"",K?`<button class="btn sm danger" type="button" data-pack-action="delete" data-pack-id="${s(C.id)}">删除</button>`:""].filter(Boolean).join("");return`<tr class="${z?"cp-row-active":""}" data-pack-row="${s(C.id)}">
          <td>
            <div class="cp-ver"><span class="cp-ver-num mono">${s(C.appVersion)}</span>${z?'<span class="badge brand">当前</span>':""}${Q?`<span class="badge">灰度 ${s(Q.percent)}%</span>`:""}</div>
            <div class="cp-cell-sub">${s(C.label||C.id)}</div>
          </td>
          <td>${y(C.state)}${C.stateReason?`<div class="cp-cell-sub">${s(C.stateReason)}</div>`:""}</td>
          <td>${M(C.source)}</td>
          <td>${j(C)}</td>
          <td>${p(C)}</td>
          <td>${b(C)}</td>
          <td><span class="mono cp-fp">${s(C.fingerprintId||C.fingerprint&&C.fingerprint.id||"")}</span></td>
          <td><div class="cp-actions">${Y}</div></td>
        </tr>${w(C)}`}).join(""),R=c.activeSource==="fallback"?`<span class="cp-note cp-note-warn">active 指针 ${s(c.activeRequestedPackId||"—")} 不可用（${s(c.activeFallbackReason||"fallback")}），已回退到 ${s(c.activePackId||"—")}</span>`:c.activeSource==="active"?'<span class="cp-note">当前来源：active.json 指针</span>':'<span class="cp-note">当前来源：内置基线（未设置 active 指针）</span>',U=c.canary?`<span class="cp-note cp-note-info">灰度：${s(c.canary.packId)} · ${s(c.canary.percent)}%${c.canary.eligible?"":"（目标不可用，自动忽略）"}</span>`:"",P=Array.isArray(c.rollbackHistory)?c.rollbackHistory:[],G=P.length?P.slice(0,10).map((C,z)=>{const Q=u.find(ce=>ce.id===C.id),Y=`${z===0?"上一版":`#${z+1}`} · ${C.id}${C.state?` · ${C.state}`:""}`;return Q?`<button class="cp-chip cp-chip-btn" type="button" data-pack-action="focus" data-pack-id="${s(C.id)}" title="展开该历史版本详情">${s(Y)}</button>`:`<span class="cp-chip cp-chip-missing">${s(Y)}${C.state==="missing"?"（文件已删除）":""}</span>`}).join(""):'<span class="cp-note">暂无切换记录</span>';return`<section class="cp-surface" data-pack-surface="${s(c.surface)}">
        <div class="cp-surface-head">
          <div class="cp-surface-title">
            <span class="cp-surface-badge">${s(c.platform||c.surface)}</span>
            <div>
              <div class="cp-surface-name">${s(c.label||c.surface)}<span class="cp-surface-code mono">${s(c.surface)}</span></div>
              <div class="cp-surface-meta">
                <span>当前 <b class="mono">${s(c.activePackId||"—")}</b></span>
                <span>·</span>
                <span>指纹 <b class="mono">${s(g.id||"—")}</b></span>
                <span>·</span>
                <span>${u.length} 个版本</span>
              </div>
            </div>
          </div>
          <div class="cp-surface-actions">
            <button class="btn sm soft" type="button" data-pack-add="1" data-surface="${s(c.surface)}">＋ 新增版本</button>
            <button class="btn sm" type="button" data-pack-action="rollback" data-surface="${s(c.surface)}">回滚上一版</button>
          </div>
        </div>
        <div class="cp-surface-notes">${R}${U?`<span class="cp-note-sep">·</span>${U}`:""}</div>
        <div class="cp-history-row"><span class="cp-note-label">历史回滚栈</span>${G}</div>
        <div class="table-wrap cp-table-wrap">
          <table class="cp-table">
            <thead><tr><th>版本</th><th>状态</th><th>来源</th><th>运行时 / 签名</th><th>协议</th><th>能力</th><th>指纹</th><th>操作</th></tr></thead>
            <tbody>${A||'<tr><td colspan="8"><div class="empty">该端暂无画像包。</div></td></tr>'}</tbody>
          </table>
        </div>
      </section>`}).join(""):'<div class="empty">暂无客户端画像包目录。</div>'}function O(d){const c=(Array.isArray(d?.surfaces)&&d.surfaces.length?d.surfaces:Object.keys(k).map(u=>({surface:u,label:k[u]}))).map(u=>`<option value="${s(u.surface)}">${s(u.label||k[u.surface]||u.surface)} (${s(u.surface)})</option>`).join(""),g=(u,A,R="")=>`<label class="cp-field"><span>${s(A)}</span><input type="text" name="${s(u)}" ${R}></label>`;return`
      <div data-pack-form-wrap="1" class="cp-form-panel" hidden>
        <div class="cp-form-head">
          <div><b data-pack-form-title="1">新增版本画像</b><div class="cp-form-desc">写入 <span class="mono">config-dir/client-packs/&lt;surface&gt;/&lt;version&gt;.json</span>；仅保存公开版本元数据，禁止 Cookie / device_id / iid / fp / token 等凭据字段。</div></div>
          <button class="btn sm" type="button" data-pack-form-cancel="1">收起</button>
        </div>
        <form data-pack-form="1" class="cp-form">
          <input type="hidden" name="mode" value="create"><input type="hidden" name="originalId" value="">
          <div class="cp-form-section">基本信息</div>
          <div class="cp-form-grid">
            <label class="cp-field"><span>平台</span><select name="surface">${c}</select></label>
            ${g("appVersion","版本号（如 2.42.13）",'required placeholder="2.42.13"')}
            <label class="cp-field"><span>状态</span><select name="state"><option value="supported">supported</option><option value="deprecated">deprecated</option><option value="blocked">blocked</option></select></label>
            ${g("label","显示名")}
            ${g("stateReason","状态原因（blocked/deprecated 时填写）")}
          </div>
          <div class="cp-form-section">版本与文件</div>
          <div class="cp-form-grid">
            ${g("build","build")}
            ${g("versionCode","versionCode")}
            ${g("packageName","packageName")}
            ${g("runtimeVersion","runtimeVersion")}
            ${g("chromiumVersion","chromiumVersion")}
            ${g("channel","channel")}
            ${g("signerProfile","signerProfile")}
            ${g("signerVersion","signerVersion")}
          </div>
          <div class="cp-form-section">校验信息</div>
          <div class="cp-form-grid">
            ${g("verification","verification（如 live-verified）")}
            ${g("verifiedAt","verifiedAt")}
            ${g("lastVerifiedVersion","lastVerifiedVersion")}
            ${g("lastVerifiedAt","lastVerifiedAt")}
          </div>
          <div class="cp-form-section">协议</div>
          <div class="cp-form-grid">
            ${g("protocol.profile","protocol.profile")}
            ${g("protocol.endpoint","protocol.endpoint")}
            ${g("protocol.transport","protocol.transport")}
            ${g("protocol.signing","protocol.signing")}
          </div>
          <div class="cp-form-section">请求头与能力</div>
          <label class="cp-field"><span>userAgent</span><textarea name="userAgent" rows="2" class="cp-mono"></textarea></label>
          <div class="cp-form-grid">
            <label class="cp-field"><span>capabilities（JSON，如 {"context_length":{"supported":true,"options":["256k","1m"]}}）</span><textarea name="capabilities" rows="6" class="cp-mono"></textarea></label>
            <label class="cp-field"><span>requires（JSON 依赖约束）</span><textarea name="requires" rows="6" class="cp-mono"></textarea></label>
          </div>
          <div class="cp-form-actions">
            <button class="btn primary" type="submit" data-pack-submit="1">保存</button>
            <button class="btn" type="button" data-pack-form-cancel="1">取消</button>
            <span class="help" data-pack-form-msg="1"></span>
          </div>
        </form>
      </div>`}function V(d,{mode:r,surface:c,pack:g,catalog:u}){const A=d.querySelector("[data-pack-form-wrap]"),R=d.querySelector("[data-pack-form]");if(!A||!R)return;const U=c||g?.surface||u?.surfaces?.[0]?.surface||"mac-client",P=(u?.surfaces||[]).find(Q=>Q.surface===U),G=g||(P?.packs||[]).find(Q=>Q.id===P.activePackId)||P?.packs?.[0]||{};R.reset(),R.elements.mode.value=r,R.elements.originalId.value=g?.id||"",R.elements.surface.value=G.surface||U,R.elements.surface.disabled=r==="edit",R.elements.appVersion.value=g?.appVersion||"",R.elements.appVersion.disabled=r==="edit",R.elements.state.value=G.state||"supported",R.elements.label.value=g?.label||(r==="create"?"":G.label||"");for(const Q of["build","versionCode","packageName","runtimeVersion","chromiumVersion","channel","signerProfile","signerVersion","verification","verifiedAt","lastVerifiedVersion","lastVerifiedAt","stateReason","userAgent"])R.elements[Q]&&(R.elements[Q].value=G[Q]||"");const C=G.protocol||{};for(const Q of["profile","endpoint","transport","signing"])R.elements[`protocol.${Q}`]&&(R.elements[`protocol.${Q}`].value=C[Q]||"");R.elements.capabilities.value=JSON.stringify(G.capabilities||{},null,2),R.elements.requires.value=JSON.stringify(G.requires||{},null,2),A.querySelector("[data-pack-form-title]").textContent=r==="edit"?`编辑版本画像：${g.id}`:"新增版本画像";const z=A.querySelector("[data-pack-form-msg]");z&&(z.textContent=""),A.hidden=!1,r==="create"&&(R.elements.appVersion.value="",R.elements.label.value="",R.elements.stateReason.value="",R.elements.appVersion.focus())}function W(d,r){const c=String(d.elements[r]?.value||"").trim();if(!c)return{};try{const g=JSON.parse(c);if(!g||typeof g!="object"||Array.isArray(g))throw new Error("必须是 JSON 对象");return g}catch(g){throw new Error(`${r} 不是合法 JSON 对象：${g?.message||g}`)}}function o(d){const r=c=>String(d.elements[c]?.value||"").trim();return{surface:r("surface"),appVersion:r("appVersion"),state:r("state"),label:r("label"),build:r("build"),versionCode:r("versionCode"),packageName:r("packageName"),runtimeVersion:r("runtimeVersion"),chromiumVersion:r("chromiumVersion"),channel:r("channel"),signerProfile:r("signerProfile"),signerVersion:r("signerVersion"),verification:r("verification"),verifiedAt:r("verifiedAt"),lastVerifiedVersion:r("lastVerifiedVersion"),lastVerifiedAt:r("lastVerifiedAt"),stateReason:r("stateReason"),userAgent:r("userAgent"),protocol:{profile:r("protocol.profile"),endpoint:r("protocol.endpoint"),transport:r("protocol.transport"),signing:r("protocol.signing")},capabilities:W(d,"capabilities"),requires:W(d,"requires")}}let h=null;function B(d){const r=document.createElement("div");r.className="card client-packs-panel",r.dataset.clientPacksPanel="1",r.style.marginTop="16px";const c=d?.summary||{},g=h;h=null,r.innerHTML=`
      <div class="card-head cp-head">
        <div>
          <h2>客户端画像包</h2>
          <div class="cp-desc">同一登录端多版本共存，每个版本是一份公开画像包（版本字段、协议入口、能力档位、依赖、状态与指纹）。配置目录 <span class="mono">client-packs/</span> 热加载，可新增/编辑/删除外部版本、设为当前、灰度与回滚，无需重启服务。</div>
        </div>
        <div class="cp-head-side">
          <div class="cp-stats">
            <span class="cp-stat"><b>${s(c.total??0)}</b>版本</span>
            <span class="cp-stat ok"><b>${s(c.supported??0)}</b>可用</span>
            <span class="cp-stat warn"><b>${s(c.deprecated??0)}</b>弃用</span>
            <span class="cp-stat danger"><b>${s(c.blocked??0)}</b>禁用</span>
            ${c.warnings?`<span class="cp-stat warn"><b>${s(c.warnings)}</b>告警</span>`:""}
          </div>
          <button class="btn primary sm" type="button" data-pack-add="1">＋ 新增版本</button>
        </div>
      </div>
      <div data-pack-msg="1">${g?`<div class="alert ${g.type==="error"?"danger":"ok"}" style="margin-bottom:12px">${s(g.text)}</div>`:""}</div>
      <div class="cp-surface-list">${x(d)}</div>
      ${O(d)}
      <div class="help" style="margin-top:12px">内置基线 pack 只读；外部 pack 位于配置目录，可直接编辑、设为当前、灰度、删除与回滚。版本表格每行可展开「查看详情」，包括版本字段、协议、校验、指纹组件、userAgent 与 capabilities/requires 完整 JSON。pack 只保存公开元数据，Cookie、device_id、iid、fp 等凭据仍由账号身份独立保存。</div>`;const u=(R,U)=>{const P=r.querySelector("[data-pack-msg]");P&&(P.innerHTML=`<div class="alert danger" style="margin-bottom:12px">${s(U)}</div>`)},A=(R,U)=>{if(!R)return;h=U?{type:"ok",text:U}:null;const P=B(R);r.isConnected&&r.replaceWith(P)};return r.addEventListener("click",async R=>{const U=R.target.closest("[data-pack-add]"),P=R.target.closest("[data-pack-action]");if(R.target.closest("[data-pack-form-cancel]")){const K=r.querySelector("[data-pack-form-wrap]");K&&(K.hidden=!0);return}if(U){V(r,{mode:"create",surface:U.dataset.surface||"",pack:null,catalog:d});return}if(!P)return;const C=P.dataset.packAction,z=P.dataset.packId||"",Q=P.dataset.surface||"";if(C==="detail"||C==="focus"){const K=[...r.querySelectorAll("[data-pack-detail]")],Y=K.find(ge=>ge.dataset.packDetail===z);if(!Y){u("error",`未找到历史版本 ${z}（可能已删除）`);return}const ce=C==="focus"||Y.hasAttribute("hidden");C==="focus"&&K.forEach(ge=>{ge!==Y&&ge.setAttribute("hidden","")}),ce?Y.removeAttribute("hidden"):Y.setAttribute("hidden",""),C==="focus"&&Y.scrollIntoView&&Y.scrollIntoView({behavior:"smooth",block:"nearest"});return}if(C==="edit"){const K=f(d,z);if(!K){u("error",`未找到 pack：${z}`);return}V(r,{mode:"edit",surface:K.surface.surface,pack:{...K.pack,surface:K.surface.surface},catalog:d});return}P.disabled=!0;try{if(C==="delete"){if(!window.confirm(`确认删除外部画像包 ${z}？删除后不可恢复，若它正被 active/灰度引用会自动回退。`)){P.disabled=!1;return}const K=await L(`/api/admin/client-packs/${encodeURIComponent(z)}${Q?`?surface=${encodeURIComponent(Q)}`:""}`,{method:"DELETE"});A(K.catalog,`已删除 ${z}`)}else if(C==="activate"){const K=await L("/api/admin/client-packs/activate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({surface:Q,packId:z})});A(K.catalog,`已切换当前版本为 ${z}`)}else if(C==="canary"){const K=window.prompt(`设置 ${z} 的灰度百分比（0-100，0 表示清除）`,"20");if(K===null){P.disabled=!1;return}const Y=Number(K);if(!Number.isFinite(Y)||Y<0||Y>100)throw new Error("灰度百分比必须是 0-100 的数字");const ce=await L("/api/admin/client-packs/canary",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({surface:Q,packId:z,percent:Y})});A(ce.catalog,Y===0?`已清除 ${Q} 灰度`:`已设置 ${z} 灰度 ${Math.round(Y)}%`)}else if(C==="rollback"){const K=await L("/api/admin/client-packs/rollback",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({surface:Q})});A(K.catalog,`已回滚 ${Q} 到 ${K.activePackId}`)}}catch(K){u("error",`${C} 失败：${$(K)}`),P.disabled=!1}}),r.addEventListener("submit",async R=>{const U=R.target.closest("[data-pack-form]");if(!U)return;R.preventDefault();const P=r.querySelector("[data-pack-form-msg]"),G=U.querySelector("[data-pack-submit]");try{const C=o(U);if(U.elements.mode.value==="edit"){const Q=U.elements.originalId.value,K=await L(`/api/admin/client-packs/${encodeURIComponent(Q)}`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(C)});A(K.catalog,`已更新 ${Q}`)}else{const Q=await L("/api/admin/client-packs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(C)});A(Q.catalog,`已创建 ${Q.pack?.id||C.appVersion}`)}}catch(C){P&&(P.textContent=`保存失败：${$(C)}`),G&&(G.disabled=!1)}}),r}let q=0,T=null;async function H(){const d=document.getElementById("content");if(!d)return;const r=d.querySelector("[data-version-center]");if(!r||r.querySelector("[data-desktop-adapters-panel]")||r.querySelector("[data-desktop-adapters-anchor]"))return;const c=document.createElement("div");c.dataset.desktopAdaptersAnchor="1",r.appendChild(c);try{!T&&Date.now()-q>1500&&(T=fetch("/api/admin/overview",{credentials:"same-origin"}).then(G=>G.ok?G.json():null).finally(()=>{T=null,q=Date.now()}));const g=await(T||fetch("/api/admin/overview",{credentials:"same-origin"}).then(G=>G.ok?G.json():null)),u=Array.isArray(g?.desktopAdapters?.adapters)?g.desktopAdapters.adapters:[],A=l(u),R=m(g?.clientVersions,g?.clientVersionTimeline),U=g?.clientVersionPacks||g?.clientVersions?.clientProfilePacks,P=B(U);c.isConnected&&r.contains(c)?c.replaceWith(A,R,P):c.remove()}catch{c.remove()}}const _=new MutationObserver(()=>{H()});function se(){const d=document.getElementById("content");d&&(_.observe(d,{childList:!0,subtree:!0}),H())}document.readyState==="loading"?document.addEventListener("DOMContentLoaded",se,{once:!0}):se()})();(function(){function t(b){return String(b??"").replace(/[&<>"']/g,w=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[w])}function s(b){if(!b)return"—";const w=new Date(b);return Number.isNaN(w.getTime())?String(b):w.toLocaleString("zh-CN",{hour12:!1})}function i(b){return`<span class="badge ${b==="danger"?"danger":b==="warn"?"warn":"ok"}">${b==="danger"?"严重":b==="warn"?"警告":"提示"}</span>`}function l(b){const w=Array.isArray(b?.adapters)?b.adapters:[];return w.length?`<div class="table-wrap"><table>
      <thead><tr><th>平台</th><th>基线版本</th><th>当前清单</th><th>本机/客户端上报</th></tr></thead>
      <tbody>${w.map(x=>{const O=x.baseline||{},V=x.effective||{},W=x.localBuild||null,o=b?.clientReports?.[x.surface]||null,h=[];return W&&h.push(`本机 pc ${t(W.pcVersion||"—")} · runtime ${t(W.hotUpdateRuntimeVersion||W.bundledRuntimeVersion||"—")}`),o&&h.push(`上报 pc ${t(o.pcVersion||"—")} · runtime ${t(o.runtimeVersion||"—")} · ${t(s(o.reportedAt))}`),`<tr>
          <td><b>${t(x.label||x.surface)}</b><div class="help mono">${t(x.surface)}</div></td>
          <td class="mono">pc ${t(O.pcVersion||"—")}<div class="help mono">runtime ${t(O.runtimeVersion||"—")} · chromium ${t(O.chromiumVersion||"—")}</div></td>
          <td class="mono">pc ${t(V.pcVersion||"—")}<div class="help mono">runtime ${t(V.runtimeVersion||"—")} · chromium ${t(V.chromiumVersion||"—")}</div></td>
          <td>${h.length?h.map(B=>`<div class="help mono">${B}</div>`).join(""):'<span class="help">—</span>'}</td>
        </tr>`}).join("")}</tbody>
    </table></div>`:'<div class="empty">暂无桌面适配器版本快照。</div>'}function v(b){const w=b?.lastCheck||{},x=b?.snapshot||null,O=b?.config||{},V=x?.gateway||{},W=x?.accounts||{},o=Array.isArray(b?.drifts)?b.drifts:[],h=Array.isArray(b?.changes)?b.changes:[],B=Array.isArray(b?.alerts?.active)?b.alerts.active:[],q=Array.isArray(b?.alerts?.recent)?b.alerts.recent:[],T=B.length?B:q.slice(0,5),H=x?V.ok===!0?'<span class="badge ok">正常</span>':`<span class="badge danger">${t(V.status||"异常")}</span>`:'<span class="badge">未检查</span>';return`
      <div class="kv" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));display:grid;gap:10px;margin-bottom:12px">
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">上次检查</div>
          <div style="font-weight:600;margin-top:2px">${t(s(w.at))}</div>
          <div class="help mono">${t(w.reason||"—")} · 第 ${t(w.checkCount||0)} 次 · ${t(w.durationMs||0)}ms</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">巡检调度</div>
          <div style="font-weight:600;margin-top:2px">${b.running?"运行中":"未运行"} ${O.enabled===!1?"（已禁用）":""}</div>
          <div class="help mono">间隔 ${t(O.intervalSec)}s · 抖动 ${t(O.jitterSec)}s · 冷却 ${t(O.cooldownSec)}s</div>
          <div class="help mono">下次 ${t(s(b.nextCheckAt))}</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">网关健康 / 版本</div>
          <div style="font-weight:600;margin-top:2px">${H} <span class="mono">v${t(x?.gatewayVersion||"—")}</span></div>
          <div class="help mono">账号可用 ${t(W.usable??"—")}/${t(W.total??"—")} · 冷却 ${t(W.coolingDown??"—")} · 验证 ${t(W.manualVerification??"—")}</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">漂移 / 告警</div>
          <div style="font-weight:600;margin-top:2px">漂移 ${t(o.length)} · 活跃告警 ${t(B.length)}</div>
          <div class="help mono">最近告警 ${t(s(b?.alerts?.lastAlertAt))}</div>
        </div>
      </div>
      ${l(x)}
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">版本漂移</div>
        ${o.length?`<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${o.map(_=>`<li>${i(_.severity)} <span class="mono">${t(_.key)}</span> — ${t(_.message)}</li>`).join("")}</ul>`:'<div class="help">未发现版本漂移。</div>'}
      </div>
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">版本变化</div>
        ${h.length?`<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${h.map(_=>`<li><span class="mono">${t(_.key)}</span>: ${t(_.from??"—")} → ${t(_.to??"—")}</li>`).join("")}</ul>`:'<div class="help">本次检查未发现版本变化。</div>'}
      </div>
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">告警状态（相同告警冷却去重）</div>
        ${T.length?`<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${T.map(_=>`<li>${i(_.severity)} ${_.active?'<span class="badge warn">活跃</span>':'<span class="badge">已恢复</span>'} <span class="mono">${t(_.key)}</span> — ${t(_.message)} <span class="help">触发 ${t(_.alertCount||0)} 次 · 抑制 ${t(_.suppressedCount||0)} 次 · 上次 ${t(s(_.lastAlertedAt))}</span></li>`).join("")}</ul>`:'<div class="help">暂无告警记录。</div>'}
      </div>`}async function m(){const b=await fetch("/api/admin/version-monitor",{credentials:"same-origin"});if(!b.ok)throw new Error("HTTP "+b.status);return b.json()}function k(){const b=document.createElement("div");return b.className="card version-monitor-panel",b.dataset.versionMonitorPanel="1",b.style.marginTop="16px",b.innerHTML=`
      <div class="card-head">
        <div><h2>版本巡检</h2><div class="desc">网关进程内定时对比 Windows / Mac 清单、网关健康与账号池状态、客户端版本上报；相同告警按冷却时间去重。不依赖系统 cron。</div></div>
        <button class="btn sm" type="button" data-version-monitor-check="1">立即检查</button>
      </div>
      <div data-version-monitor-body="1"><div class="help">正在加载版本巡检状态…</div></div>`,b}async function $(b){const w=b.querySelector("[data-version-monitor-body]");try{const x=await m();w&&(w.innerHTML=v(x))}catch(x){w&&(w.innerHTML=`<div class="alert danger">版本巡检查询失败：${t(x?.message||x)}</div>`)}}async function L(b,w){b.disabled=!0,b.textContent="检查中…";try{const x=await fetch("/api/admin/version-monitor/check",{method:"POST",credentials:"same-origin"});if(!x.ok)throw new Error("HTTP "+x.status);await $(w)}catch(x){const O=w.querySelector("[data-version-monitor-body]");O&&(O.innerHTML=`<div class="alert danger">立即检查失败：${t(x?.message||x)}</div>`)}finally{b.disabled=!1,b.textContent="立即检查"}}let y=null,f=!1;async function M(){const b=document.getElementById("content");if(!b)return;const w=b.querySelector("[data-version-center]");if(!(!w||w.querySelector("[data-version-monitor-panel]"))&&!f){(!y||!y.isConnected)&&(y=document.createElement("div"),y.dataset.versionMonitorAnchor="1",w.appendChild(y)),f=!0;try{const x=k(),O=x.querySelector("[data-version-monitor-check]");if(O?.addEventListener("click",()=>L(O,x)),y.isConnected&&w.contains(y))y.replaceWith(x);else{f=!1;return}$(x)}finally{f=!1}}}const j=new MutationObserver(()=>{M()});function p(){const b=document.getElementById("content");b&&(j.observe(b,{childList:!0,subtree:!0}),M())}document.readyState==="loading"?document.addEventListener("DOMContentLoaded",p,{once:!0}):p()})();function xe(){pe(),a("#appView").classList.add("hidden"),a("#loginView").classList.remove("hidden")}function lt(){a("#loginView").classList.add("hidden"),a("#appView").classList.remove("hidden")}function Gt(e){te("#nav button").forEach(t=>t.classList.toggle("active",t.dataset.tab===e))}async function re(e,t=!1){S.tab=e,Gt(e);const[s,i]=Oe[e]||Oe.overview;a("#pageTitle").textContent=s,a("#pageSub").textContent=i;const l=a("#content");l.innerHTML='<div class="loading-block"><span class="spinner"></span> 加载中…</div>';try{e==="overview"?await Bt(l):e==="versions"?Rt(l):e==="accounts"?await Ut(l):e==="keys"?await Wt(l):e==="config"?await Qt(l):e==="models"?await Jt(l,t):e==="test"?await Kt(l):e==="risk"?await zt(l):e==="status"&&await Zt(l)}catch(v){l.innerHTML='<div class="alert danger">加载失败：'+String(v?.message||v)+"</div>"}}function Te(){const e=a("#themeBtn");e&&(e.innerHTML=I(document.documentElement.dataset.theme==="dark"?"sun":"moon","sm"))}function Yt(){ut(re),pt(xe),a("#nav").innerHTML=vt.map(([e,t,s])=>`<button data-tab="${e}" class="${e===S.tab?"active":""}">${I(s)}<span>${t}</span><span class="nav-dot"></span></button>`).join(""),a("#loginLogo").innerHTML=I("shield","lg"),a("#appLogo").innerHTML=I("layers","lg"),a("#menuBtn").innerHTML=I("menu"),a("#qrCloseBtn").innerHTML=I("close","sm"),a("#cookieCloseBtn").innerHTML=I("close","sm"),a("#accountEditCloseBtn").innerHTML=I("close","sm"),a("#refreshBtn").innerHTML=I("refresh","sm")+"刷新",a("#logoutBtn").innerHTML=I("logout","sm")+"退出登录",kt(),Te(),window.addEventListener("dcd:theme-change",Te),a("#themeBtn").addEventListener("click",()=>{yt(),Te()}),a("#loginForm").addEventListener("submit",async e=>{e.preventDefault();const t=a("#loginBtn");t.disabled=!0,t.innerHTML='<span class="spinner"></span> 登录中';try{await F("/login",{method:"POST",body:{token:a("#adminToken").value.trim()}}),a("#adminToken").value="",a("#loginError").classList.add("hidden"),lt(),await re(S.tab)}catch(s){const i=a("#loginError");i.textContent=String(s?.message||s),i.classList.remove("hidden")}finally{t.disabled=!1,t.textContent="登录"}}),a("#copySetupBtn").addEventListener("click",()=>$e("dcd setup")),a("#setupRefreshBtn").addEventListener("click",()=>ct()),a("#logoutBtn").addEventListener("click",async()=>{try{await F("/logout",{method:"POST"})}catch{}xe()}),a("#refreshBtn").addEventListener("click",()=>re(S.tab,!0)),a("#menuBtn").addEventListener("click",()=>a("#side").classList.toggle("open")),a("#nav").addEventListener("click",e=>{const t=e.target.closest("button[data-tab]");t&&(a("#side").classList.remove("open"),re(t.dataset.tab))}),document.addEventListener("click",e=>{const t=e.target.closest("[data-goto-tab]");if(t){re(t.dataset.gotoTab);return}const s=e.target.closest("[data-copy]");s&&$e(s.dataset.copy),e.target.closest("[data-combobox]")||te(".combobox.open").forEach(i=>{i.classList.remove("open"),a(".combobox-menu",i)?.classList.add("hidden")})})}async function ct(){try{const e=await F("/session");if(e.setupRequired?(a("#loginSetup").classList.remove("hidden"),a("#loginForm").classList.add("hidden")):(a("#loginSetup").classList.add("hidden"),a("#loginForm").classList.remove("hidden")),!e.authenticated)return xe();lt(),await re(S.tab)}catch(e){xe();const t=a("#loginError");t.textContent=String(e?.message||e),t.classList.remove("hidden")}}Yt();ct();
