function i(e){return String(e??"").replace(/[&<>"']/g,t=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[t])}function qe(e){const t=String(e||"");return t.length<=12?t?"••••":"":t.slice(0,10)+"…"+t.slice(-4)}function ee(e){if(!e)return"—";const t=new Date(e);return Number.isNaN(t.getTime())?"—":t.toLocaleString("zh-CN",{hour12:!1})}function Q(e){return Math.round(Number(e)||0).toLocaleString("zh-CN")}function ne(e){const t=Number(e);return!Number.isFinite(t)||t<=0?"—":t<1e3?t+" ms":t<6e4?(t/1e3).toFixed(1)+" s":Math.floor(t/6e4)+" 分 "+Math.round(t%6e4/1e3)+" 秒"}function $t(e){const t=String(e??"");return t===""?"''":/^[A-Za-z0-9_.:\/-]+$/.test(t)?t:"'"+t.replace(/'/g,"'\\''")+"'"}const wt={overview:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',accounts:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',keys:'<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 7.8-7.8"/><path d="m16 7 3 3"/><path d="m19 4 3 3"/>',config:'<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',models:'<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',test:'<circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8"/>',status:'<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',refresh:'<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5"/>',logout:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',menu:'<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>',qr:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M20 14v3"/><path d="M14 20h3"/><path d="M20 20h1"/>',plus:'<path d="M12 5v14"/><path d="M5 12h14"/>',close:'<path d="M6 6l12 12"/><path d="M18 6 6 18"/>',copy:'<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',chevron:'<path d="m6 9 6 6 6-6"/>',check:'<path d="m5 12 4.5 4.5L19 7"/>',trash:'<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',server:'<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01"/><path d="M6 17h.01"/>',shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',manual:'<path d="M4 5h16v14H4z"/><path d="M8 9h8"/><path d="M8 13h5"/>',up:'<path d="m18 15-6-6-6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',route:'<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',stream:'<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',chart:'<path d="M3 3v18h18"/><path d="M7 16v-5"/><path d="M12 16V7"/><path d="M17 16v-8"/>',layers:'<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',monitor:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/><path d="M12 16v4"/>'};function I(e,t=""){return'<svg class="icon '+t+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(wt[e]||"")+"</svg>"}const a=(e,t=document)=>t.querySelector(e),ae=(e,t=document)=>Array.from(t.querySelectorAll(e));function F(e,t=!1){const s=document.createElement("div");t&&(s.className="err"),s.innerHTML=I(t?"close":"check","sm")+"<span>"+i(e)+"</span>",a("#toast").appendChild(s),setTimeout(()=>s.remove(),3200)}function X(e){F(String(e?.message||e||"操作失败"),!0)}function Ue(e){const t=document.createElement("textarea");t.value=e,document.body.appendChild(t),t.select();try{document.execCommand("copy"),F("已复制")}catch{F("复制失败，请手动选择复制",!0)}t.remove()}function me(e){if(navigator.clipboard?.writeText)return navigator.clipboard.writeText(e).then(()=>F("已复制到剪贴板")).catch(()=>Ue(e));Ue(e)}let Ie=null;function xt(e){Ie=e}function Z(e,t=!1){return Ie?Ie(e,t):Promise.resolve()}let Re=null;function St(e){Re=e}function Ye(){Re&&Re()}async function _(e,t={}){const s={method:t.method||"GET",headers:{}};t.body!==void 0&&(s.headers["content-type"]="application/json",s.body=JSON.stringify(t.body));const n=await fetch("/api/admin"+e,s);let o=null;try{o=await n.json()}catch{o=null}if(n.status===401&&e!=="/session"&&e!=="/login")throw Ye(),new Error("登录已过期，请重新登录");if(!n.ok)throw new Error(o?.error?.message||o?.message||"HTTP "+n.status);return o}const L={tab:"overview",overview:null,config:null,models:null,modelError:"",accounts:[],keys:null,status:null,busy:!1,accQuery:"",accFilter:"all",accSelected:new Set,configMode:"basic",editingAccountId:"",routing:null,routeSummary:null},be={overview:["概览","管理本机网关的账号、密钥和运行参数"],versions:["版本中心","桌面适配器、客户端版本态势、版本巡检与客户端画像包"],accounts:["账号池","多账号池实时分流、线路冷却状态与自动签到"],keys:["API 密钥","为不同客户端生成独立网关密钥"],config:["网关配置","基础设置与高级设置：模型、通道、流式、路由与协议端点"],models:["模型目录","从当前账号实时读取豆包动态模型列表"],test:["快速测试","用选定模型发一条真实测试消息"],risk:["风控中心","账号+通道线路隔离、动态策略与延迟/流量事件记录"],status:["运行状态","账号调用统计与通道冷却记录"]},Xe=[["overview","概览","overview"],["versions","版本中心","layers"],["accounts","账号池","accounts"],["keys","API 密钥","keys"],["config","网关配置","config"],["models","模型目录","models"],["test","快速测试","test"],["risk","风控中心","shield"],["status","运行状态","status"]];function Lt(e,t){const s=String(e?.currentVersion||t||"").replace(/^v/i,""),n=String(e?.latestVersion||"").replace(/^v/i,"");if(!n)return e?.error?{cls:"err",latestText:"最新版本获取失败",detail:e.error,alert:""}:{cls:"",latestText:"最新版本检查中…",detail:"",alert:""};if(e.status==="update_available"||e.updateAvailable===!0){const p=e.releaseUrl?`<a href="${i(e.releaseUrl)}" target="_blank" rel="noopener noreferrer" style="margin-left:6px;text-decoration:underline">查看 Release</a>`:"";return{cls:"warn",latestText:`最新 v${n} · 未升级`,detail:e.error||"",alert:`网关有新版本：当前 v${i(s)} → 最新 v${i(n)}，尚未升级。${p}`}}const o=e.ahead===!0;return{cls:"ok",latestText:`最新 v${n} · 已是最新${o?"（当前高于公开版）":""}`,detail:e.error||"",alert:""}}function et(e,t){const s=String(e?.version||t?.currentVersion||"").replace(/^v/i,""),n=Lt(t,s),o=a("#sideVersion");o&&(o.textContent="当前 v"+s+" · 已运行 "+ne((e?.uptimeSec||0)*1e3));const p=a("#sideReleaseVersion");p&&(p.textContent=n.latestText,p.className="release "+n.cls,n.detail?p.title=n.detail:p.removeAttribute("title"));const d=a("#versionHint");d&&(d.textContent=`当前 v${s} · ${n.latestText}`);const k=a("#versionBadge");k&&(k.className="badge "+(n.cls==="warn"?"warn":n.cls==="ok"?"ok":""),k.textContent=n.cls==="warn"?"未升级":n.cls==="ok"?"已是最新":"待检查");const x=a("#releaseAlert");x&&(x.innerHTML=n.alert?`<div class="alert warn" style="margin-bottom:14px">${n.alert}</div>`:"")}async function Ct(e){try{const t=await _("/release-version");t?.releaseVersion&&(L.overview&&L.overview===e&&(L.overview.releaseVersion=t.releaseVersion),et(e,t.releaseVersion))}catch(t){const s=a("#sideReleaseVersion");s&&!String(s.textContent||"").includes("失败")&&(s.textContent="最新版本获取失败",s.className="release err",s.title=String(t?.message||t||""))}}function he(e){return e?.requiresManualVerification===!0}function Mt(e){return he(e)?"需人工验证"+(e.subtype?" · "+e.subtype:""):"冷却 "+ne(e.remainingMs)}const tt="dcd_admin_theme",at=["light","dark","system"],Ke={light:"浅色",dark:"深色",system:"跟随系统"};let We=!1;function Tt(){try{return window.matchMedia?.("(prefers-color-scheme: dark)").matches?"dark":"light"}catch{return"light"}}function Qe(){try{const e=localStorage.getItem(tt);if(at.includes(e))return e}catch{}return"system"}function At(e){return e==="system"?Tt():e}function Et(e,t){const s=document.getElementById("themeBtn");s&&(s.innerHTML=I(t==="system"?"monitor":e==="dark"?"sun":"moon","sm"),s.dataset.theme=e,s.title=`主题：${Ke[t]}`,s.setAttribute("aria-label",`主题：${Ke[t]}，打开主题菜单`)),document.querySelectorAll("[data-theme-choice]").forEach(n=>{const o=n.dataset.themeChoice===t;n.classList.toggle("active",o),n.setAttribute("aria-checked",o?"true":"false")})}function Pe(e,{persist:t=!0}={}){const s=at.includes(e)?e:"light";if(t)try{localStorage.setItem(tt,s)}catch{}const n=At(s),o=document.documentElement;return o.dataset.theme=n,o.dataset.themePreference=s,o.style.colorScheme=n,Et(n,s),window.dispatchEvent(new CustomEvent("dcd:theme-change",{detail:{theme:n,preference:s}})),n}function Se(e){return Pe(e)}function qt(){const e=Qe(),t=Pe(e,{persist:!1});if(!We){We=!0;try{window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change",()=>{Qe()==="system"&&Pe("system",{persist:!1})})}catch{}}return t}function st(e){if(e)try{requestAnimationFrame(()=>e.focus())}catch{e.focus()}}function nt(e,t,s){e.addEventListener("cancel",n=>{n.preventDefault(),t(s)}),e.addEventListener("click",n=>{n.target===e&&t(s)})}function ue({title:e="确认操作",message:t="",confirmText:s="确认",cancelText:n="取消",danger:o=!1}={}){return new Promise(p=>{const d=document.createElement("dialog");d.innerHTML=`<div class="modal-card">
      <div class="modal-head"><h2></h2></div>
      <div class="modal-body"><div class="confirm-message"></div></div>
      <div class="modal-foot">
        <button class="btn" type="button" data-dialog-cancel></button>
        <button class="btn ${o?"danger-solid":"primary"}" type="button" data-dialog-ok></button>
      </div>
    </div>`,d.querySelector("h2").textContent=e,d.querySelector(".confirm-message").textContent=t;const k=d.querySelector("[data-dialog-cancel]"),x=d.querySelector("[data-dialog-ok]");k.textContent=n,x.textContent=s;let S=!1;const h=v=>{S||(S=!0,p(v),d.open&&d.close(),d.remove())};k.addEventListener("click",()=>h(!1)),x.addEventListener("click",()=>h(!0)),nt(d,h,!1),document.body.appendChild(d),d.showModal(),st(x)})}function it({title:e="请输入",label:t="",message:s="",value:n="",placeholder:o="",confirmText:p="保存",cancelText:d="取消",maxLength:k=120}={}){return new Promise(x=>{const S=document.createElement("dialog");S.innerHTML=`<form method="dialog" class="modal-card">
      <div class="modal-head"><h2></h2></div>
      <div class="modal-body">
        <div class="field">
          <label></label>
          <input type="text" autocomplete="off">
          <div class="help"></div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn" type="button" data-dialog-cancel></button>
        <button class="btn primary" type="submit"></button>
      </div>
    </form>`;const h=S.querySelector("form"),v=S.querySelector("input");S.querySelector("h2").textContent=e,S.querySelector("label").textContent=t;const C=S.querySelector(".help");s?C.textContent=s:C.remove(),v.value=n,v.placeholder=o,k>0&&(v.maxLength=k);const P=S.querySelector("[data-dialog-cancel]"),w=S.querySelector('button[type="submit"]');P.textContent=d,w.textContent=p;let l=!1;const m=y=>{l||(l=!0,x(y),S.open&&S.close(),S.remove())};h.addEventListener("submit",y=>{y.preventDefault(),m(v.value)}),P.addEventListener("click",()=>m(null)),nt(S,m,null),document.body.appendChild(S),S.showModal(),st(v);try{v.select()}catch{}})}function oe(e,t=""){return`<div class="skeleton-line w${e}${t?" "+t:""}"></div>`}function Bt(e="overview"){const t=e==="overview"?`<div class="skeleton-stats">${Array.from({length:4},()=>`<div class="skeleton-card">${oe(45)}${oe(65,"tall")}${oe(80)}</div>`).join("")}</div>`:"",s=Array.from({length:5},()=>`<div class="skeleton-row">${oe(24)}${oe(30)}${oe(18)}</div>`).join("");return`<div class="skeleton-page" aria-busy="true" aria-label="加载中">
    <div class="skeleton-toolbar">${oe(18)}${oe(14)}</div>
    ${t}
    <div class="skeleton-panel">
      <div class="skeleton-panel-head">${oe(28,"tall")}${oe(16)}</div>
      <div class="skeleton-rows">${s}</div>
    </div>
  </div>`}function It({getCommands:e}){const t=a("#commandDialog"),s=a("#commandInput"),n=a("#commandList"),o=a("#commandBtn");if(!t||!s||!n||typeof e!="function")return{open(){},close(){}};let p=[],d=0;function k(){return(e()||[]).filter(m=>m&&m.label&&typeof m.action=="function")}function x(){const l=s.value.trim().toLowerCase(),m=k();if(!l)return m;const y=l.split(/\s+/).filter(Boolean);return m.filter(D=>{const N=[D.label,D.hint||"",D.group||"",...D.keywords||[]].join(" ").toLowerCase();return y.every(W=>N.includes(W))})}function S(){ae(".command-item",n).forEach(l=>{const m=Number(l.dataset.commandIndex)===d;l.classList.toggle("active",m),l.setAttribute("aria-selected",m?"true":"false"),m&&l.scrollIntoView&&l.scrollIntoView({block:"nearest"})})}function h(){if(p=x(),d>=p.length&&(d=Math.max(0,p.length-1)),!p.length){n.innerHTML='<div class="command-empty">没有找到匹配的页面或操作</div>';return}let l="",m="";p.forEach((y,D)=>{y.group&&y.group!==m&&(l+=`<div class="command-group">${i(y.group)}</div>`,m=y.group);const N=D===d;l+=`<button type="button" class="command-item${N?" active":""}" data-command-index="${D}" role="option" aria-selected="${N?"true":"false"}">
        <span class="command-item-icon">${I(y.icon||"chevron","sm")}</span>
        <span class="command-item-main"><span class="command-item-label">${i(y.label)}</span>${y.hint?`<span class="command-item-hint">${i(y.hint)}</span>`:""}</span>
        <span class="command-item-enter">↵</span>
      </button>`}),n.innerHTML=l}function v(l){o?.setAttribute("aria-expanded",l?"true":"false")}function C(){s.value="",d=0,h(),t.open||t.showModal(),v(!0),requestAnimationFrame(()=>s.focus())}function P(){t.open&&t.close(),v(!1)}function w(l){const m=p[l];m&&(P(),Promise.resolve(m.action()).catch(y=>X(y)))}return s.addEventListener("input",()=>{d=0,h()}),s.addEventListener("keydown",l=>{l.key==="ArrowDown"?(l.preventDefault(),p.length&&(d=(d+1)%p.length,S())):l.key==="ArrowUp"?(l.preventDefault(),p.length&&(d=(d-1+p.length)%p.length,S())):l.key==="Enter"&&(l.preventDefault(),w(d))}),n.addEventListener("click",l=>{const m=l.target.closest("[data-command-index]");m&&w(Number(m.dataset.commandIndex))}),n.addEventListener("mousemove",l=>{const m=l.target.closest("[data-command-index]");if(!m)return;const y=Number(m.dataset.commandIndex);y!==d&&(d=y,S())}),t.addEventListener("close",()=>v(!1)),t.addEventListener("click",l=>{l.target===t&&P()}),t.addEventListener("cancel",l=>{l.preventDefault(),P()}),document.addEventListener("keydown",l=>{(l.metaKey||l.ctrlKey)&&!l.altKey&&String(l.key||"").toLowerCase()==="k"&&(l.preventDefault(),t.open?P():C())}),o?.addEventListener("click",C),{open:C,close:P}}const Rt=5e4,q={id:"",targetId:"",targetLabel:"",label:"",surface:"mac-client",timer:null,refreshTimer:null,active:!1,payload:null},j={id:"",targetId:"",targetLabel:"",label:"",surface:"mac-client",active:!1,cooldownTimer:null,cooldownUntil:0};function ie(){return a("#qrSurface")?.value||"mac-client"}function He(e){const t=e==="windows-client"?"windows-client":"mac-client",s=a("#qrSurface");s&&(s.value=t),ae("#qrSurfaceSeg .seg-btn",se).forEach(n=>{const o=n.dataset.surface===t;n.classList.toggle("active",o),n.setAttribute("aria-checked",o?"true":"false")}),q.surface=t,j.surface=t}let ce="qr";const se=a("#qrDialog");function Le(e){const t=["scan","confirm","done"];ae(".qr-step",se).forEach(s=>{if(!s.dataset.step)return;const n=t.indexOf(s.dataset.step),o=t.indexOf(e);s.classList.toggle("active",n===o)})}function Ce(e){const t=["send","verify","done"];ae("[data-sms-step]",se).forEach(s=>{const n=t.indexOf(s.dataset.smsStep),o=t.indexOf(e);s.classList.toggle("active",n===o)})}function $e(e){if(ce=e==="sms"?"sms":"qr",ae("#loginModeSeg .seg-btn",se).forEach(s=>{const n=s.dataset.mode===ce;s.classList.toggle("active",n),s.setAttribute("aria-selected",n?"true":"false")}),a("#qrSetupQr").classList.toggle("hidden",ce!=="qr"),a("#smsSetup").classList.toggle("hidden",ce!=="sms"),a("#qrSetupHint").textContent=ce==="qr"?"使用豆包 App 扫一扫完成登录，按所选登录端生成独立身份并自动写入账号池；服务端保存登录态，浏览器不会接触 Cookie 明文。":"输入中国大陆手机号，接收短信验证码完成登录；按所选登录端生成独立身份并写入账号池，Cookie 只留存在服务端。",!a("#qrStage").classList.contains("hidden")||!a("#smsStage").classList.contains("hidden"))return;const t=q.targetId||j.targetId;a("#qrTitle").textContent=(t?"更新登录态 · "+(q.targetLabel||j.targetLabel):"")||(ce==="qr"?"扫码登录豆包账号":"手机号登录豆包账号")}function fe(){q.timer&&(clearTimeout(q.timer),q.timer=null)}function ve(){q.refreshTimer&&(clearTimeout(q.refreshTimer),q.refreshTimer=null)}function Ve(){fe(),ve(),q.id="",q.active=!1,q.payload=null,a("#qrImage").removeAttribute("src"),ot(),a("#qrMask").classList.add("hidden"),a("#qrLoading").classList.add("hidden"),a("#qrRegenerateBtn").style.display="none",a("#qrStartBtn").disabled=!1,a("#qrStartBtn").textContent="生成登录二维码"}function ot(){const e=a("#qrCanvas");if(e){const s=e.getContext("2d");s&&s.clearRect(0,0,e.width,e.height),e.classList.add("hidden")}const t=a("#qrLogo");t&&t.classList.add("hidden")}function Je(e){const t=a("#qrCanvas"),s=a("#qrLogo");if(!t||!e||!e.naturalWidth)return;const n=e.naturalWidth,o=e.naturalHeight,p=document.createElement("canvas");p.width=n,p.height=o;const d=p.getContext("2d",{willReadFrequently:!0});d.drawImage(e,0,0);let k;try{k=d.getImageData(0,0,n,o).data}catch{return}const x=(b,E)=>{const R=(E*n+b)*4;return k[R]+k[R+1]+k[R+2]<384};let S=n,h=o,v=-1,C=-1;for(let b=0;b<o;b++)for(let E=0;E<n;E++)x(E,b)&&(E<S&&(S=E),E>v&&(v=E),b<h&&(h=b),b>C&&(C=b));if(v<0)return;let P=0;for(;S+P<=v&&x(S+P,h);)P++;const w=P/7,l=v-S+1,m=C-h+1,y=Math.round(l/w);if(y<21||y>177||Math.abs(y-l/w)>1.5)return;const D=l/y,N=m/y,W=Array.from({length:y},()=>new Uint8Array(y));for(let b=0;b<y;b++)for(let E=0;E<y;E++){const R=Math.min(n-1,Math.max(0,Math.floor(S+(E+.5)*D))),U=Math.min(o-1,Math.max(0,Math.floor(h+(b+.5)*N)));W[b][E]=x(R,U)?1:0}const g=3,f=y+g*2,M=720;t.width=M,t.height=M;const B=t.getContext("2d");B.fillStyle="#fff",B.fillRect(0,0,M,M);const T=M/f,O=g*T,H=g*T,te=(b,E)=>b<7&&E<7||b<7&&E>=y-7||b>=y-7&&E<7,r=Math.max(2,Math.floor(y*.11)),u=Math.floor((y-1)/2),c=(b,E)=>Math.abs(b-u)<=r&&Math.abs(E-u)<=r;B.fillStyle="#0f172a";for(let b=0;b<y;b++)for(let E=0;E<y;E++){if(!W[b][E]||te(b,E)||c(b,E))continue;const R=O+E*T,U=H+b*T,V=T*.07,G=T-V*2;B.beginPath(),B.roundRect(R+V,U+V,G,G,G*.44),B.fill()}const $=(b,E)=>{const R=O+E*T,U=H+b*T,V=7*T;B.fillStyle="#0f172a",B.beginPath(),B.roundRect(R,U,V,V,T*2.1),B.fill(),B.fillStyle="#fff",B.beginPath(),B.roundRect(R+T,U+T,V-2*T,V-2*T,T*1.4),B.fill(),B.fillStyle="#0f172a",B.beginPath(),B.roundRect(R+2*T,U+2*T,V-4*T,V-4*T,T*.75),B.fill()};$(0,0),$(0,y-7),$(y-7,0),t.classList.remove("hidden"),s.classList.remove("hidden")}async function De(){const e=q.id,t=q.active;if(fe(),ve(),q.id="",q.active=!1,q.payload=null,e&&t)try{await _("/accounts/qr/"+encodeURIComponent(e),{method:"DELETE"})}catch{}}function Me(){j.cooldownTimer&&(clearInterval(j.cooldownTimer),j.cooldownTimer=null);const e=a("#smsResendBtn");e&&(e.disabled=!1,e.textContent="重新发送验证码")}function Ne(){const e=a("#smsResendBtn");if(!e)return;const t=Math.ceil((j.cooldownUntil-Date.now())/1e3);t>0?(e.disabled=!0,e.textContent="重新发送验证码（"+t+"s）"):Me()}function Pt(e=60){j.cooldownTimer&&(clearInterval(j.cooldownTimer),j.cooldownTimer=null),j.cooldownUntil=Date.now()+e*1e3,Ne(),j.cooldownUntil>Date.now()&&(j.cooldownTimer=setInterval(Ne,1e3))}function Ae(){Me();const e=j.id,t=j.active;if(j.id="",j.active=!1,j.cooldownUntil=0,e&&t)try{_("/accounts/sms/"+encodeURIComponent(e),{method:"DELETE"}).catch(()=>{})}catch{}}function je(){Ae(),a("#smsStage").classList.add("hidden"),a("#smsCode").value="",a("#smsCode").disabled=!1,a("#smsVerifyBtn").disabled=!1,a("#smsVerifyBtn").textContent="验证并登录",a("#smsResendBtn").disabled=!1,a("#smsResendBtn").textContent="重新发送验证码"}function lt(e){j.id=e.id||j.id;const t=e.status||"code_sent",s=a("#smsStatusText");if(s.textContent=e.message||"验证码已发送",t==="confirmed"){Me(),j.active=!1,j.id="",Ce("done"),a("#smsVerifyBtn").disabled=!0,a("#smsVerifyBtn").textContent="登录成功";const n=e.account?.label||j.targetLabel||a("#qrLabel").value.trim()||"账号";setTimeout(async()=>{se.open&&se.close(),F("登录成功，已保存账号「"+n+"」"),await Z("accounts")},700);return}if(t==="code_sent"){j.active=!0,Ce("verify"),a("#smsCode").disabled=!1,a("#smsCode").focus(),a("#smsVerifyBtn").disabled=!1,a("#smsVerifyBtn").textContent="验证并登录",(j.cooldownTimer||Date.now()<j.cooldownUntil)&&Ne();return}Me(),j.active=!1,j.id="",Ce("send"),a("#smsVerifyBtn").disabled=!0,a("#smsVerifyBtn").textContent="验证并登录",a("#smsResendBtn").disabled=!1,a("#smsResendBtn").textContent="重新发送验证码",F(e.message||"验证码登录失败，请重新发送",!0)}async function ct(e){Ae(),e={...e,surface:e.surface||j.surface||ie()},j.surface=e.surface,j.active=!0,j.id="",j.label=e.label||"",j.targetId=e.accountId||"",j.targetLabel=e.label||"",j.mobileRaw=e.mobile||"",a("#qrSetup").classList.add("hidden"),a("#qrStage").classList.add("hidden"),a("#smsStage").classList.remove("hidden"),a("#qrTitle").textContent=e.accountId?"手机号登录更新账号 · "+(e.label||""):"手机号登录豆包账号",a("#smsStatusText").textContent="正在发送验证码…",a("#smsCode").value="",a("#smsCode").disabled=!0,a("#smsVerifyBtn").disabled=!0,a("#smsVerifyBtn").textContent="验证并登录",a("#smsResendBtn").disabled=!0,a("#smsResendBtn").textContent="重新发送验证码",Ce("send");try{const t=await _("/accounts/sms",{method:"POST",body:e});lt(t),t.status==="code_sent"&&Pt(60)}catch(t){j.active=!1,j.id="",a("#smsStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),$e("sms"),F(String(t?.message||t),!0)}}async function dt(){const e=j.id;if(!e){F("请先发送验证码",!0);return}const t=a("#smsCode").value.replace(/\s+/g,"");if(!/^\d{4,8}$/.test(t)){F("请输入正确的短信验证码",!0),a("#smsCode").focus();return}const s=a("#smsVerifyBtn");s.disabled=!0,s.textContent="验证中…";try{const n=await _("/accounts/sms/"+encodeURIComponent(e)+"/verify",{method:"POST",body:{code:t}});lt(n)}catch(n){F(String(n?.message||n),!0),s.disabled=!1,s.textContent="验证并登录",a("#smsCode").focus(),a("#smsCode").select()}}function Nt({accountId:e="",label:t="",surface:s=""}={}){De(),Ve(),je(),He(s||ie()),q.targetId=e,q.targetLabel=t,q.label=t,j.targetId=e,j.targetLabel=t,j.label=t,a("#qrStage").classList.add("hidden"),a("#smsStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),a("#qrLabel").value=t||"",$e("sms"),a("#qrTitle").textContent=e?"手机号登录更新账号 · "+t:"手机号登录豆包账号",a("#smsMobile").focus()}function Oe(e){q.id=e.id||q.id;const t=a("#qrStatusBadge"),s=a("#qrStatusText"),n=a("#qrMask"),o=a("#qrLoading"),p=a("#qrImage");if(o.classList.add("hidden"),e.qrImage&&p.getAttribute("src")!==e.qrImage&&(p.onload=()=>{try{Je(p)}catch{}},p.src=e.qrImage,p.complete&&p.naturalWidth))try{Je(p)}catch{}const d=e.status||"waiting_scan";if(t.className="status-pill "+({waiting_scan:"waiting",scanned:"scanned",confirmed:"ok",expired:"expired",error:"danger"}[d]||"waiting"),t.textContent={waiting_scan:"等待扫码",scanned:"已扫码",confirmed:"登录成功",expired:"二维码已过期",error:"生成失败"}[d]||"等待扫码",s.textContent=e.message||"请使用豆包 App 扫码登录",n.classList.toggle("hidden",!(d==="expired"||d==="error"||d==="confirmed")),(d==="expired"||d==="error")&&(a("#qrMaskText").textContent=e.message||"二维码已过期"),d==="confirmed"&&(a("#qrMaskText").textContent="登录成功"),a("#qrRegenerateBtn").style.display=d==="expired"||d==="error"?"inline":"none",d==="waiting_scan"?Le("scan"):d==="scanned"?Le("confirm"):d==="confirmed"&&Le("done"),d==="waiting_scan"?(s.textContent=(e.message||"请使用豆包 App 扫码登录")+" · 约 50 秒后自动刷新",Ht()):(d==="scanned"||d==="confirmed"||d==="expired"||d==="error")&&ve(),d==="confirmed"){fe(),ve(),q.active=!1,q.id="";const k=e.account?.label||q.targetLabel||"账号";setTimeout(async()=>{se.open&&se.close(),F("登录成功，已保存账号「"+k+"」"),await Z("accounts")},700)}else(d==="waiting_scan"||d==="scanned")&&rt()}function Ht(){if(q.refreshTimer)return;const e=q.id;!e||!q.payload||(q.refreshTimer=setTimeout(async()=>{if(q.refreshTimer=null,!(!se.open||q.id!==e||!q.active))try{const t=await _("/accounts/qr/"+encodeURIComponent(e));if(!se.open||q.id!==e||!q.active)return;if(t.status==="waiting_scan"){const s={...q.payload||{},surface:q.payload?.surface||q.surface||ie()};await pe(s,{autoRefresh:!0})}else Oe(t)}catch{}},Rt))}function rt(e=2e3){fe();const t=q.id;t&&(q.timer=setTimeout(async()=>{if(q.timer=null,!(!se.open||q.id!==t))try{const s=await _("/accounts/qr/"+encodeURIComponent(t));if(q.id!==t)return;Oe(s)}catch{if(q.id!==t)return;a("#qrStatusText").textContent="网络异常，重试中…",rt(2500)}},e))}async function pe(e,{autoRefresh:t=!1}={}){if(fe(),ve(),Ae(),e={...e,surface:e.surface||q.surface||ie()},q.surface=e.surface,q.payload={...e},q.id&&q.active){const s=q.id;q.id="",_("/accounts/qr/"+encodeURIComponent(s),{method:"DELETE"}).catch(()=>{})}q.active=!0,a("#qrSetup").classList.add("hidden"),a("#smsStage").classList.add("hidden"),a("#qrStage").classList.remove("hidden"),a("#qrMask").classList.add("hidden"),a("#qrLoading").classList.remove("hidden"),a("#qrRegenerateBtn").style.display="none",a("#qrStatusBadge").className="status-pill waiting",a("#qrStatusBadge").textContent=t?"刷新中":"生成中",a("#qrStatusText").textContent=t?"二维码即将过期，正在自动刷新…":"正在获取二维码…",t||(a("#qrImage").removeAttribute("src"),ot()),Le("scan");try{const s=await _("/accounts/qr",{method:"POST",body:e});Oe(s)}catch(s){q.active=!1,ve(),a("#qrLoading").classList.add("hidden"),a("#qrMask").classList.remove("hidden"),a("#qrMaskText").textContent="生成二维码失败",a("#qrStatusBadge").className="status-pill danger",a("#qrStatusBadge").textContent="生成失败",a("#qrStatusText").textContent=String(s?.message||s),a("#qrRegenerateBtn").style.display="inline"}}function Be({accountId:e="",label:t="",surface:s="",profile:n=""}={}){De(),je(),He(s||(n==="desktop"?"windows-client":"mac-client")),q.targetId=e,q.targetLabel=t,q.label=t,j.targetId=e,j.targetLabel=t,j.label=t,a("#smsMobile").value="",a("#qrTitle").textContent=e?"扫码更新登录态 · "+t:"扫码登录豆包账号",a("#qrSetup").classList.add("hidden"),a("#smsStage").classList.add("hidden"),a("#qrStage").classList.remove("hidden"),a("#qrManualBtn").textContent=e?"改用 Cookie 手动更新":"改用 Cookie 手动导入",se.open||se.showModal(),e?pe({accountId:e,label:t,enabled:!0,surface:ie()}):(Ve(),a("#qrStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),$e("qr"),a("#qrTitle").textContent="扫码登录豆包账号",a("#qrLabel").value="",a("#qrLabel").focus())}a("#qrStartBtn").addEventListener("click",()=>{const e=a("#qrLabel").value.trim();q.label=e,a("#qrLabel").value=e,pe({label:e,enabled:!0,surface:ie()})});a("#qrSurfaceSeg").addEventListener("click",e=>{const t=e.target.closest("[data-surface]");t&&He(t.dataset.surface)});a("#loginModeSeg").addEventListener("click",e=>{const t=e.target.closest("[data-mode]");t&&($e(t.dataset.mode),a("#qrTitle").textContent=q.targetId||j.targetId?(ce==="qr"?"扫码更新登录态 · ":"手机号登录更新账号 · ")+(q.targetLabel||j.targetLabel):ce==="qr"?"扫码登录豆包账号":"手机号登录豆包账号",ce==="sms"?a("#smsMobile").focus():a("#qrLabel").focus())});a("#smsSendBtn").addEventListener("click",async()=>{const e=a("#smsMobile").value.trim(),t=a("#qrLabel").value.trim();if(!/^(\+?86[\s-]?)?1\d{10}$/.test(e.replace(/[\s-]/g,""))){F("请输入正确的中国大陆 11 位手机号",!0),a("#smsMobile").focus();return}const s=a("#smsSendBtn");s.disabled=!0,s.textContent="发送中…";const n={label:t,mobile:e,enabled:!0};j.targetId&&(n.accountId=j.targetId);try{await ct(n)}finally{s.disabled=!1,s.textContent="发送验证码"}});a("#smsVerifyBtn").addEventListener("click",dt);a("#smsCode").addEventListener("keydown",e=>{e.key==="Enter"&&(e.preventDefault(),dt())});a("#smsResendBtn").addEventListener("click",async()=>{const e=j.mobileRaw||a("#smsMobile").value.trim();if(!e){F("请先填写手机号",!0);return}const t={label:j.label||a("#qrLabel").value.trim(),mobile:e,enabled:!0};j.targetId&&(t.accountId=j.targetId),a("#smsResendBtn").disabled=!0,a("#smsResendBtn").textContent="发送中…",await ct(t)});a("#smsBackBtn").addEventListener("click",()=>{const e=j.targetId,t=j.targetLabel;je(),a("#smsStage").classList.add("hidden"),a("#qrSetup").classList.remove("hidden"),a("#qrTitle").textContent=e?"手机号登录更新账号 · "+t:"手机号登录豆包账号",$e("sms"),a("#smsMobile").focus()});a("#qrUseSmsBtn").addEventListener("click",()=>{const e=q.targetId||"",t=q.targetLabel||q.label||a("#qrLabel").value.trim();Nt({accountId:e,label:t,surface:ie()})});a("#qrRefreshBtn").addEventListener("click",()=>{q.targetId?pe({accountId:q.targetId,label:q.targetLabel,enabled:!0,surface:q.surface||ie()}):pe({label:q.label||a("#qrLabel").value.trim(),enabled:!0,surface:q.surface||ie()})});a("#qrRegenerateBtn").addEventListener("click",()=>{q.targetId?pe({accountId:q.targetId,label:q.targetLabel,enabled:!0,surface:q.surface||ie()}):pe({label:q.label||a("#qrLabel").value.trim(),enabled:!0,surface:q.surface||ie()})});function Ee(){De(),Ae(),Ve(),se.open&&se.close()}a("#qrCloseBtn").addEventListener("click",Ee);a("#qrCancelBtn").addEventListener("click",Ee);se.addEventListener("cancel",Ee);a("#qrManualBtn").addEventListener("click",()=>{const e=q.targetId,t=q.targetLabel;if(Ee(),e)Vt(e,t);else{const s=a("#accountForm")?.closest("details");s&&(s.open=!0,s.scrollIntoView({behavior:"smooth",block:"center"}),a("#accLabel")?.focus())}});const ge=a("#cookieDialog");function Vt(e,t){a("#cookieUpdateInput").value="",a("#cookieForm").dataset.id=e,a("#cookieDialogTitle").textContent="更新登录态 · "+(t||e),ge.open||ge.showModal()}a("#cookieCloseBtn").addEventListener("click",()=>ge.close());a("#cookieCancelBtn").addEventListener("click",()=>ge.close());a("#cookieForm").addEventListener("submit",async e=>{e.preventDefault();const t=e.currentTarget.dataset.id,s=a("#cookieUpdateInput").value.trim();if(!s)return;const n=a("#cookieSaveBtn");n.disabled=!0,n.innerHTML='<span class="spinner"></span> 保存中';try{await _("/accounts/"+encodeURIComponent(t),{method:"PATCH",body:{cookie:s}}),ge.close(),F("登录态已更新"),await Z("accounts")}catch(o){X(o)}finally{n.disabled=!1,n.textContent="保存登录态"}});const we=a("#accountEditDialog");function ut(){const e=a("#editAccountProfile").value;ae("#editProfileSeg .seg-btn",we).forEach(t=>{const s=(t.dataset.profile||"")===(e||""),n=!!(L.editingBoundProfile&&(t.dataset.profile||"")!==L.editingBoundProfile);t.disabled=n,t.classList.toggle("active",s),t.setAttribute("aria-checked",s?"true":"false")})}function Dt(e){L.editingAccountId=e.id,a("#accountEditTitle").textContent="编辑账号 · "+e.label,a("#editAccountLabel").value=e.label||"",a("#editAccountNickHelp").textContent=e.nickname?`已读取豆包昵称：${e.nickname}。留空保存会使用该昵称；昵称仅在手动刷新资料时读取。`:"留空保存会使用账号标签；需要更新昵称请点卡片刷新。",a("#editAccountPriority").value=e.priority!=null?e.priority:0,a("#editAccountProfile").value=e.profile||"",a("#editAccountEnabled").checked=!!e.enabled;const t=a("#editAccountPrimary");t.checked=!!e.primary,t.disabled=!!e.primary,a("#editAccountMeta").textContent=(e.nickname?"豆包昵称："+e.nickname+" · ":"")+"账号 ID："+e.id+" · 登录态："+(e.hasSession?"有效":"缺少 sessionid")+" · Cookie 字段 "+e.cookieCount+" 个"+(e.identity?" · 登录端："+(e.identity.label||e.surface)+"（"+e.identity.deviceIdMasked+"）":" · 身份未绑定"),L.editingBoundProfile=e.identity?.profile||"",ut(),we.showModal()}a("#accountEditCloseBtn").addEventListener("click",()=>we.close());a("#accountEditCancelBtn").addEventListener("click",()=>we.close());a("#editProfileSeg").addEventListener("click",e=>{const t=e.target.closest("[data-profile]");!t||t.disabled||(a("#editAccountProfile").value=t.dataset.profile||"",ut())});a("#accountEditForm").addEventListener("submit",async e=>{e.preventDefault();const t=L.editingAccountId,s=L.accounts.find(d=>d.id===t);if(!t||!s)return;const o={label:a("#editAccountLabel").value.trim(),priority:Number(a("#editAccountPriority").value),profile:a("#editAccountProfile").value,enabled:a("#editAccountEnabled").checked};a("#editAccountPrimary").checked&&!s.primary&&(o.primary=!0);const p=a("#accountEditSaveBtn");p.disabled=!0,p.innerHTML='<span class="spinner"></span> 保存中';try{await _("/accounts/"+encodeURIComponent(t),{method:"PATCH",body:o}),we.close(),F("账号设置已更新"),await Z("accounts")}catch(d){X(d),p.disabled=!1,p.textContent="保存修改"}});function pt(e){const t=e?.quotaOverview||null,s=t?.checkin||null,n=t?.checkinAuto||null,o=t?.checkinPending===!0,p=t?.checkinPausedReason||"",d=n?.nextAttemptAt||t?.checkinNextAttemptAt||"",k=n?.rewardAmount??s?.rewardAmount??null,x=s?.continuousDays??null,S=s?.totalRewardAmount??null,h=n?.at||t?.fetchedAt||"",v=n?.reason||p||"",C=n?.error||s?.error||"",w={o:t,ck:s,auto:n,pending:o,pausedReason:p,nextAttemptAt:d,rewardAmount:k,continuousDays:x,totalRewardAmount:S,at:h,reason:v,error:C,reasonLabel:v?{account_cooling:"账号冷却中",checkin_driver_unavailable:"脱机签到未启用",checkin_inflight:"读取中"}[v]||v:"",status:"unknown",pillText:"等待读取签到状态",pillTitle:"",noTask:s?.noTask===!0,authInvalid:s?.authInvalid===!0,claimable:s?.claimable===!0?!0:s?.claimable===!1?!1:null},l=n?.state||"",m=s?.ok===!0&&s?.checkedInToday!==!0&&!w.noTask&&!w.authInvalid;if(l==="no_activity"||s?.noTask===!0)w.status="none",w.pillText="无签到活动";else if(s?.checkedInToday===!0||l==="already"||n?.ok===!0)w.status="done",w.pillText="今日已签到"+(x?" · 连续"+x+"天":"");else if(l==="auth_invalid"||s?.authInvalid===!0)w.status="error",w.pillText="登录态失效",w.pillTitle=C||"请重新扫码续期恢复登录态";else if(l==="driver_unavailable")w.status="error",w.pillText="脱机签到未启用",w.pillTitle=C||"纯 HTTP 脱机签到驱动未启用，无法自动领取";else if(l==="claim_rejected")w.status="error",w.pillText="签到提交被拒",w.pillTitle=[C||"上游拒绝了本次签到提交","今日不再重试，明天自动重试"].join(" · ");else if(l==="claim_capped")w.status="todo",w.pillText="今日提交已达上限",w.pillTitle=[C||"今日签到提交已达 2 次上限，明天自动重试",d?"下次自动检查："+new Date(d).toLocaleString():""].filter(Boolean).join(" · ");else if(l==="failed")w.status="error",w.pillText="签到失败 · 待重试",w.pillTitle=[C||"签到失败",d?"下次重试："+new Date(d).toLocaleString():""].filter(Boolean).join(" · ");else if(o||l==="paused"){w.status="todo";const y={account_cooling:"账号冷却中 · 稍后重试",checkin_driver_unavailable:"脱机签到未启用",checkin_inflight:"读取中"};w.pillText=y[v]||"状态未确认 · 稍后重试",w.pillTitle=[v,d?"下次重试："+new Date(d).toLocaleString():""].filter(Boolean).join(" · ")}else m&&w.claimable===!0?(w.status="claimable",w.pillText="今日可签 · 待自动领取",w.pillTitle="后台会用纯 HTTP 脱机签名自动签到，无需打开客户端手动点"):m&&(w.claimable===!1||l==="unavailable")?(w.status="none",w.pillText="今日暂不可领",w.pillTitle="接口返回今天没有「立即签到」按钮（活动未开放或暂不可领）"):s&&s.ok!==!0?(w.status="error",w.pillText="签到状态读取失败",w.pillTitle=[C||"暂时无法读取签到状态",d?"下次重试："+new Date(d).toLocaleString():""].filter(Boolean).join(" · ")):s?.ok===!0?(w.status="none",w.pillText="今日未签到 · 暂不可领",w.pillTitle="详情里今天没有可领取的签到按钮"):(w.status="unknown",w.pillText="等待读取签到状态",w.pillTitle="点账号右上角刷新，或等后台自动读取");return w}function Fe(e){const t=e?.quotaOverview||null,s=t?.quotaOk===!0&&t.totalRemaining!=null,n=pt(e);return{o:t,quotaOk:s,total:s?t.totalRemaining:null,summaries:s?t.summaries||[]:[],planName:t?.planName||"",...n}}const ye=a("#accountUsageDialog"),le={accountId:"",data:null};function jt(e){const t=Number(e)||0;return t>=90?"danger":t>=70?"warn":""}function Ot(e,t,s,n){if(!e||!e.ok)return`<div class="usage-section">
        <div class="usage-section-head"><div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div></div>
        <div class="alert warn">暂时无法读取上游额度：${i(e?.error||"未知错误")}。可点「刷新」重试；若持续失败请检查账号登录态是否有效。</div>
      </div>`+Ze(t,s,n);const o=e.subscription||{},p=e.balance||null,d=e.totals||{},k=e.hasActiveSubscription?'<span class="badge ok">生效中</span>':'<span class="badge">未订阅</span>',x=o.isTrialing?'<span class="badge warn">体验期</span>':"",S=i(o.shortName||o.productName||"未识别套餐"),h=[o.productName&&o.productName!==o.shortName?i(o.productName):"",o.price?"套餐价 "+i(o.price):"",o.trialPrice?"体验价 "+i(o.trialPrice):""].filter(Boolean).join(" · "),v=o.isTrialing&&o.trialEndTime?"体验结束 "+ee(o.trialEndTime):o.endTime?"到期 "+ee(o.endTime):"—",C=p&&p.totalRemaining!=null?p.totalRemaining:d.remainingAmount,P=C!=null?`<div class="quota-hero">
      <div><div class="k">可用额度</div><div class="v">${Q(C)}<small>积分</small></div>${p&&p.totalAmount!=null?`<div class="muted small" style="margin-top:3px">总计 ${Q(p.totalAmount)} · 已用 ${Q(p.usedAmount)}</div>`:""}</div>
      <div class="quota-pills">${(p?.summaries||[]).map(m=>`<span class="quota-pill">${i(m.title)}<b>${Q(m.remainingAmount)}</b></span>`).join("")}</div>
    </div>`:"",w=p&&Array.isArray(p.groups)&&p.groups.length?`<div class="quota-balance-list">${p.groups.map(m=>m.items.map(y=>{const D=y.remainingAmount!=null?`剩余 ${Q(y.remainingAmount)}`:"—",N=y.usedAmount!=null&&y.totalAmount!=null?`已用 ${Q(y.usedAmount)} / ${Q(y.totalAmount)}`:"",W=y.endTime?" · 到期 "+ee(y.endTime):"";return`<div class="quota-item"><div class="nm"><b>${i(y.name)}</b><span>${i(m.title+W)}</span></div><div class="amt">${D}${N?`<small>${N}</small>`:""}</div></div>`}).join("")).join("")}</div>`:"",l=(e.quotas||[]).map(m=>{const y=Array.isArray(m.windows)?m.windows:[];return y.length?y.map(D=>{const N=Math.max(0,Math.min(100,Number(D.usedPercent)||0)),W=jt(N),g=[m.entitlementCount?"共 "+m.entitlementCount+" 项权益":"",D.endTime?"到期/重置 "+ee(D.endTime):"",m.usageExhausted||N>=100?"额度已用尽":""].filter(Boolean).join(" · "),f=D.remainingAmount!=null&&D.totalAmount!=null?`剩余 ${Q(D.remainingAmount)} / 总计 ${Q(D.totalAmount)}`:`剩余约 ${Math.max(0,100-N)}%`;return`<div class="quota-card">
          <div class="quota-top">
            <div><div class="quota-name">${i(m.name)}</div><div class="quota-meta">${i(g||"—")}</div></div>
            <div class="quota-pct">已用 ${N}%</div>
          </div>
          <div class="quota-bar ${W}"><i style="width:${N}%"></i></div>
          <div class="quota-meta"><span>${f}</span><span>${p?"按上游额度明细计":"上游摘要未返回具体积分数值"}</span></div>
        </div>`}).join(""):""}).join("");return`<div class="usage-section">
      <div class="usage-section-head">
        <div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div>
        <div class="row" style="gap:6px">${k}${x}</div>
      </div>
      ${P}
      <div class="quota-plan"><div><b>${S}</b>${h?"<span>"+h+"</span>":""}</div><span class="muted small">${i(v)}</span></div>
      ${w}
      ${l||'<div class="empty" style="padding:14px">上游暂无额度分组数据</div>'}
    </div>`+Ze(t,s,n)}function ze(e){const t=[];return e.at&&t.push([e.status==="done"?"完成时间":"最近检查",ee(e.at)]),e.reasonLabel&&e.status==="todo"&&t.push(["暂停原因",e.reasonLabel]),e.error&&e.status==="error"&&t.push(["失败原因",e.error]),e.nextAttemptAt&&["done","none","todo","error","unknown"].includes(e.status)&&t.push([e.status==="done"||e.status==="none"||e.noTask?"下次自动检查":"下次重试",ee(e.nextAttemptAt)]),t.length?`<dl class="kv" style="margin-top:12px">${t.map(([s,n])=>`<dt>${i(s)}</dt><dd>${i(n)}</dd>`).join("")}</dl>`:""}function Ze(e,t,s){const n=pt({quotaOverview:s||null}),o=e||n.ck;if(!o&&!s)return"";if(o&&!o.ok)return o.noTask===!0?`<div class="usage-section checkin-card">
          <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><span class="badge">无签到活动</span></div>
          <div class="muted small">该账号当前没有「每日签到」活动，无需操作。</div>
        </div>`:`<div class="usage-section checkin-card">
        <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><div class="row" style="gap:6px"><span class="badge ${n.status==="error"?"danger":"warn"}">${i(n.pillText)}</span></div></div>
        <div class="alert warn">${i(n.error||o.error||"暂时无法读取签到状态")}</div>
        ${ze(n)}
      </div>`;const p=o?.checkedInToday===!0||n.status==="done",d=n.rewardAmount??o?.rewardAmount??null,k=o?.continuousDays??null,x=o?.totalRewardAmount??null,S=n.status==="claimable",h=n.status==="none",v=n.auto?.state||"",C=n.status==="error",P=p?"ok":S?"brand":C?"danger":"warn",w=p?"今日已签到":S?"今日可签 · 待自动领取":n.noTask?"无签到活动":h?"今日暂不可领":n.pillText,l=t?.id||"";let m="";return p?m='<button class="btn sm" type="button" disabled>今日已签到</button>':n.authInvalid||v==="auth_invalid"?m='<span class="muted small">请先扫码续期恢复登录态</span>':S?m=`<button class="btn sm primary" type="button" data-action="checkin-now" data-id="${i(l)}">立即签到</button>`:v==="claim_rejected"||v==="failed"?m=`<button class="btn sm" type="button" data-action="checkin-now" data-id="${i(l)}">重试签到</button>`:h?m=`<button class="btn sm" type="button" data-action="checkin-now" data-id="${i(l)}">立即检查</button>`:m=`<button class="btn sm" type="button" data-action="checkin-now" data-id="${i(l)}">立即检查</button>`,`<div class="usage-section checkin-card">
      <div class="usage-section-head">
        <div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div>
        <div class="row" style="gap:6px"><span class="badge ${P}">${i(w)}</span></div>
      </div>
      <div class="usage-kpis">
        <div class="usage-kpi"><div class="k">签到判断</div><div class="v" style="font-size:13.5px">${i(n.pillText)}</div></div>
        <div class="usage-kpi"><div class="k">本次奖励</div><div class="v">${Q(d)}<small> 额度</small></div></div>
        <div class="usage-kpi"><div class="k">连续签到</div><div class="v">${Q(k)}<small> 天</small></div></div>
        <div class="usage-kpi"><div class="k">累计签到奖励</div><div class="v">${Q(x)}</div></div>
      </div>
      ${ze(n)}
      ${S?'<div class="alert" style="margin-top:12px">这个账号今天可签，后台会自动用纯 HTTP 脱机签名完成签到；也可以点下方「立即签到」马上触发一次。</div>':""}
      ${C&&n.error?`<div class="alert warn" style="margin-top:12px">${i(n.error)}</div>`:""}
      <div class="checkin-actions">
        <span class="muted small">${o?.lastCheckinDate?"上次签到："+i(o.lastCheckinDate):"暂无签到记录"}</span>
        ${m}
      </div>
    </div>`}function Ft(e,t){const s=e?.totals||{},n=(Array.isArray(e?.daily)?e.daily:[]).slice().reverse().slice(0,7),o=(Array.isArray(e?.recent)?e.recent:[]).slice(0,10),p=n.length?n.map(k=>`<tr><td>${i(k.date)}</td><td>${Q(k.requests)}</td><td>${Q(k.promptTokens)}</td><td>${Q(k.completionTokens)}</td><td><b>${Q(k.totalTokens)}</b></td></tr>`).join(""):'<tr><td colspan="5" class="empty" style="padding:14px">暂无按日记录</td></tr>',d=o.length?o.map(k=>`<tr><td>${i(ee(k.at))}</td><td>${i(k.model||"—")}</td><td>${Q(k.promptTokens)}</td><td>${Q(k.completionTokens)}</td><td><b>${Q(k.totalTokens)}</b></td><td>${i(ne(k.durationMs))}</td></tr>`).join(""):'<tr><td colspan="6" class="empty" style="padding:14px">暂无调用记录，等下一次请求完成后会自动累计</td></tr>';return`<div class="usage-section">
      <div class="usage-section-head">
        <div><h3>Token 消耗</h3><div class="sub">按账号累计的成功请求；上游不返回精确 usage，以下为文本长度估算</div></div>
        <span class="badge">估算</span>
      </div>
      <div class="usage-kpis">
        <div class="usage-kpi"><div class="k">成功请求</div><div class="v">${Q(s.requests)}<small> 次</small></div></div>
        <div class="usage-kpi"><div class="k">输入 Token</div><div class="v">${Q(s.promptTokens)}</div></div>
        <div class="usage-kpi"><div class="k">输出 Token</div><div class="v">${Q(s.completionTokens)}</div></div>
        <div class="usage-kpi"><div class="k">合计 Token</div><div class="v">${Q(s.totalTokens)}</div></div>
      </div>
      <div class="muted small" style="margin-top:8px">最近使用：${i(ee(s.lastUsedAt))}${s.lastModel?" · 模型 "+i(s.lastModel):""}${t?" · 请求失败 "+Q(t.failures||0)+" 次":""}</div>
      <div style="margin-top:14px"><div class="usage-subtitle">近 7 天</div><div class="table-wrap"><table><thead><tr><th>日期</th><th>请求</th><th>输入</th><th>输出</th><th>合计</th></tr></thead><tbody>${p}</tbody></table></div></div>
      <div style="margin-top:14px"><div class="usage-subtitle">最近调用</div><div class="table-wrap"><table><thead><tr><th>时间</th><th>模型</th><th>输入</th><th>输出</th><th>合计</th><th>耗时</th></tr></thead><tbody>${d}</tbody></table></div></div>
    </div>`}function _t(e){const t=a("#accountUsageBody");t&&(t.innerHTML=Ot(e.quota,e.checkin,e.account,e.quotaOverview)+Ft(e.usage,e.stats))}async function _e(e,{refresh:t=!1}={}){const s=a("#accountUsageBody");if(!s)return;s.innerHTML='<div class="usage-loading"><span class="spinner"></span> '+(t?"正在刷新额度与签到状态…":"正在读取本地缓存与 Token 统计…")+"</div>";const n=a("#accountUsageRefreshBtn");n&&(n.disabled=!0);try{const o=await _("/accounts/"+encodeURIComponent(e)+"/usage"+(t?"?refresh=1":""));if(le.accountId!==e)return;le.data=o,_t(o)}catch(o){s.innerHTML=`<div class="alert danger">读取失败：${i(String(o?.message||o))}</div>`}finally{n&&(n.disabled=!1)}}async function mt(e,t){if(!e)return null;const s=t?t.innerHTML:"",n=t?t.disabled:!1;t&&(t.disabled=!0,t.innerHTML='<span class="spinner"></span> 处理中');try{const o=await _("/accounts/"+encodeURIComponent(e)+"/checkin",{method:"POST",body:{}}),p=o?.state||o?.result?.state||"",d=o?.error||o?.result?.error||"",k=o?.rewardAmount??o?.auto?.rewardAmount??o?.result?.rewardAmount;if(o?.ok===!0?F((p==="already"?"今日已签到":"签到成功")+(k!=null?"（+"+Q(k)+" 额度）":"")):p==="unavailable"?F("今日暂不可领，已更新签到状态"):p==="no_activity"?F("该账号当前没有签到活动"):p==="claim_capped"?F("今日签到提交已达 2 次上限，明天自动重试",!0):p==="paused"&&o?.reason==="account_cooling"?F("账号冷却中，稍后自动重试",!0):F(p==="auth_invalid"?"登录态已失效："+(d||"请重新扫码续期"):p==="inflight"?"签到处理中，请稍候":"签到未成功："+(d||p||"未知错误"),!0),le.accountId===e&&await _e(e),L.tab==="accounts")try{await Z("accounts")}catch{}return o}catch(o){return X(o),null}finally{t&&document.body.contains(t)&&(t.disabled=n,t.innerHTML=s)}}function Ut(e){le.accountId=e.id,le.data=null,a("#accountUsageTitle").textContent="账号用量 · "+e.label+(e.nickname&&e.nickname!==e.label?"（"+e.nickname+"）":""),a("#accountUsageFoot").textContent="Token 为网关按文本长度估算；签到由后台通过纯 HTTP 脱机签名自动完成（不启动浏览器、不依赖客户端），定时调度不会重复请求已出结论账号；「立即签到/立即检查」会马上触发一次",ye.open||ye.showModal(),_e(e.id)}a("#accountUsageCloseBtn").addEventListener("click",()=>ye.close());a("#accountUsageDoneBtn").addEventListener("click",()=>ye.close());a("#accountUsageRefreshBtn").addEventListener("click",()=>{le.accountId&&_e(le.accountId,{refresh:!0})});a("#accountUsageBody").addEventListener("click",async e=>{const t=e.target.closest('button[data-action="checkin-now"]');t&&await mt(t.dataset.id||le.accountId,t)});ye.addEventListener("close",()=>{le.accountId="",le.data=null});async function Kt(e){const t=await _("/overview");L.overview=t;const s=location.origin+"/v1",n=t.gateway||{},o=t.accountSummary||{},p=t.routeSummary||{},d=Number(o.usable??t.counts.enabledAccounts)||0,k=Number(o.coolingDown??t.counts.activeCooldowns??0)||0,x=Number(o.manualVerification??0)||0,S=Number(p.usableRoutes??0),h=Number(p.totalRoutes??0),v=Number(p.blockedRoutes??0),C=o.allUnavailable?'<div class="alert danger" style="margin-bottom:14px">账号池当前全部不可用：'+i(o.total||t.counts.accounts)+" 个账号没有可用通道，请立即检查「账号池」与「风控中心」。</div>":k||x||v?'<div class="alert warn" style="margin-bottom:14px">账号池有异常：可用 '+i(d)+" / "+i(o.total||t.counts.accounts)+"，冷却 "+i(k)+"，验证挂起 "+i(x)+"，线路冷却 "+i(v)+"。</div>":"";e.innerHTML=`
      <div id="releaseAlert"></div>
      ${C}
      <div class="grid stats">
        <div class="card stat-card">
          <div class="stat-top"><span class="label">豆包账号</span><span class="stat-icon green">${I("accounts")}</span></div>
          <div><div class="value ok">${t.counts.enabledAccounts}<span class="muted" style="font-size:14px;font-weight:500"> / ${t.counts.accounts}</span></div><div class="hint">启用 ${t.counts.enabledAccounts} / ${t.counts.accounts} · 可用 ${d} · 冷却 ${k} · 验证 ${x} · 可用线路 ${S}/${h}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">网关 API 密钥</span><span class="stat-icon">${I("keys")}</span></div>
          <div><div class="value">${t.counts.keys}</div><div class="hint">${t.gateway.apiKeyConfigured?"已启用鉴权":"未配置密钥，仅建议本机使用"}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">默认模型</span><span class="stat-icon amber">${I("models")}</span></div>
          <div><div class="value text" title="${i(n.defaultModel||"目录第一项")}">${i(n.defaultModel||"目录第一项")}</div><div class="hint">profile: ${i(n.profile||"auto")}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">运行时长 · 版本</span><span class="stat-icon slate">${I("clock")}</span></div>
          <div><div class="value" style="font-size:20px">${i(ne(t.uptimeSec*1e3))}</div><div class="hint" id="versionHint">当前 v${i(t.version)} · 最新版本检查中…</div><div style="margin-top:6px"><span class="badge" id="versionBadge">待检查</span></div></div>
        </div>
      </div>
      <div class="grid two-col" style="margin-top:16px">
        <div class="card">
          <div class="card-head"><div><h2>连接信息</h2><div class="desc">客户端使用下方地址和 API 密钥接入网关</div></div></div>
          <div class="copy-row"><code>${i(s)}</code><button class="btn sm" data-copy="${i(s)}">${I("copy","sm")}复制</button></div>
          <div class="copy-row" style="margin-top:8px"><code>${i(location.origin+"/admin")}</code><button class="btn sm" data-copy="${i(location.origin+"/admin")}">${I("copy","sm")}复制</button></div>
          <dl class="kv" style="margin-top:16px">
            <dt>监听地址</dt><dd class="mono">${i(t.bound.host)}:${i(t.bound.port)}</dd>
            <dt>配置目录</dt><dd class="mono">${i(t.configDir||"~/.config/doubao-cloud-dispatch")}</dd>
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
      </div>`,et(t,t.releaseVersion),Ct(t).catch(()=>{})}function Wt(e){e.innerHTML=`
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
    <div data-version-center="1" class="version-center-host"></div>`}function Qt(e){return e?`请求 ${e.requests} · 成功 ${e.successes} · 失败 ${e.failures}`+(e.lastDurationMs!=null?` · 上次 ${ne(e.lastDurationMs)}`:"")+(e.lastUsedAt?` · ${ee(e.lastUsedAt)}`:""):"请求 0 · 成功 0 · 失败 0"}function vt(e){return(L.routing?.accounts||[]).find(t=>t.id===e)||null}function Jt(){const e=L.routing?.strategy||"round_robin";return e==="balanced"?"备用按实时额度加权，主账号仅兜底":e==="priority"?"按优先级顺位":"轮询"}function ft(e){if(e&&e.enabled===!1)return{cls:"",text:"线路已停用"};if(e&&e.blocked){if(e.block?.requiresManualVerification===!0)return{cls:"danger",text:"人工验证挂起"};const t=e.block?.code?" · "+e.block.code:"";return{cls:"warn",text:"冷却中 · "+ne(e.block?.remainingMs)+t}}return{cls:"ok",text:"正常"}}function zt({usableRoutes:e=0,totalRoutes:t=0,shareHtml:s="暂无请求"}={}){return`
    <div class="rov-item"><div class="k">路由策略</div><div class="v">${i(Jt())}</div></div>
    <div class="rov-item"><div class="k">可用线路</div><div class="v">${e} / ${t}</div></div>
    <div class="rov-item"><div class="k">实际分流（本次进程）</div><div class="v">${s}</div></div>`}function Zt({list:e,quotaKnown:t,quotaTotal:s,checkedCount:n,claimableCount:o,pendingCount:p,noneCount:d,errorCount:k,enabled:x,sessionOk:S,cooling:h}){return`
    <div class="acc-sum-item" title="所有账号最近一次持久化额度快照之和"><div><div class="k">可用额度合计</div><div class="v">${t.length?Q(s):"—"}<small> 积分 · ${t.length}/${e.length} 个账号</small></div></div><div class="stat-icon brand">${I("chart","sm")}</div></div>
    <div class="acc-sum-item" title="按签到判断拆分：已签到 / 今日可签（待自动领取）/ 暂不可领 / 待检查 / 异常"><div><div class="k">签到状态</div><div class="v" style="font-size:13px">已签到 ${n} · 今日可签 ${o}（待自动领取） · 暂不可领 ${d} · 待检查 ${p} · 异常 ${k}</div></div><div class="stat-icon ok">${I("check","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">全部账号</div><div class="v">${e.length}</div></div><div class="stat-icon brand">${I("accounts","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">启用 / 停用</div><div class="v">${x}<small> / ${e.length-x}</small></div></div><div class="stat-icon ok">${I("check","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">登录态正常</div><div class="v">${S}<small> / ${e.length}</small></div></div><div class="stat-icon warn">${I("qr","sm")}</div></div>
    <div class="acc-sum-item"><div><div class="k">冷却 / 验证挂起</div><div class="v">${h}</div></div><div class="stat-icon danger">${I("clock","sm")}</div></div>`}function Ge(e){return e?`<div class="bulk-bar"><span>已选 <b>${e}</b> 个账号</span><div class="row">
    <button class="btn sm" type="button" data-bulk="enable">批量启用</button>
    <button class="btn sm" type="button" data-bulk="disable">批量停用</button>
    <button class="btn sm danger" type="button" data-bulk="delete">${I("trash","sm")}批量删除</button>
    <button class="btn sm ghost" type="button" data-bulk="clear">取消选择</button>
  </div></div>`:""}function Gt(e){return(e.routes||[]).map(t=>{const s=ft(t),o=t.offlineConfigured||/iOS 离线/i.test(t.label||"")?t.offlineConfigured?' <span class="badge">脱机包</span>':' <span class="badge warn">未配置脱机包</span>':"";return`<div class="route-row">
      <span class="route-name">${i(t.label||t.profile)}${o}</span>
      <span class="route-channel mono">${i(t.channel||t.surface||"")}</span>
      <span class="badge ${s.cls}">${i(s.text)}</span>
    </div>`}).join("")}function Yt(e){const t=Fe(e),s=[t.planName?`<span class="quota-plan-pill">${i(t.planName)}</span>`:"",...t.summaries.map(S=>`<span class="quota-sub-item">${i(S.title)} <b>${Q(S.remainingAmount)}</b></span>`)].join(""),n=[],o=t.status==="done"||t.status==="none"||t.status==="claimable";t.status==="claimable"&&n.push("后台将自动脱机签到"),t.status==="none"&&t.claimable===!1&&n.push("今日无「立即签到」按钮"),t.status==="done"&&(t.rewardAmount!=null&&n.push("本次奖励 +"+Q(t.rewardAmount)),t.continuousDays!=null&&n.push("连续 "+t.continuousDays+" 天"),t.totalRewardAmount!=null&&n.push("累计 "+Q(t.totalRewardAmount))),t.at&&n.push((t.status==="done"?"完成 ":"检查 ")+ee(t.at)),t.reasonLabel&&t.status!=="claimable"&&t.status!=="none"&&n.push("原因："+t.reasonLabel),t.error&&t.status==="error"&&n.push("失败原因："+t.error),t.nextAttemptAt&&!o&&t.status!=="claimable"&&n.push("下次重试 "+ee(t.nextAttemptAt));const p=t.auto?.state==="failed"||t.auto?.state==="claim_rejected",d=t.status==="claimable"||p||e.enabled===!1&&t.status!=="done"&&t.status!=="none",k=t.status==="claimable"?"立即签到":p?"重试签到":"检查签到",x=n.length?`<div class="checkin-detail">${i(n.join(" · "))}</div>`:"";return{html:`<div class="acc-quota ${t.quotaOk?"":"is-empty"}" title="${i(t.o?.quotaError||"")}">
      <div class="acc-quota-main">
        <div class="acc-quota-label"><span class="dot"></span>可用额度</div>
        <div class="acc-quota-value">${t.quotaOk?Q(t.total)+"<small>积分</small>":"暂不可用"}</div>
        <div class="acc-quota-sub">${s||(t.quotaOk?"<span>暂无套餐分项</span>":`<span>${i(t.o?t.o.quotaError||"额度读取失败":"尚未刷新 · 点右上角刷新")}</span>`)}</div>
      </div>
      <div class="acc-quota-side">
        <span class="checkin-pill ${t.status}" title="${i(t.pillTitle)}">${i(t.pillText)}</span>
        ${d?`<button class="btn sm ${t.status==="claimable"?"primary":""}" type="button" data-action="checkin-now" data-id="${i(e.id)}">${k}</button>`:""}
      </div>
    </div>
    ${x}
    ${t.o?.fetchedAt?`<div class="acc-quota-fetch">快照时间 ${i(ee(t.o.fetchedAt))}</div>`:""}`}}function Xt(e,{index:t,total:s,checked:n}){const o=e.cooldowns&&e.cooldowns.length?'<br><span class="badge '+(e.cooldowns.some(he)?"danger":"warn")+'">'+e.cooldowns.map(x=>i(Mt(x))).join(" / ")+"</span>":"",p=vt(e.id);let d;e.primary?d='<span class="badge brand" title="有备用账号时主账号不进日常池，只在备用账号全部失败/冷却后兜底">主账号 · 兜底</span>':L.routing?.strategy==="balanced"&&p&&p.share!=null?d=`<span class="badge brand" title="按实时额度占比、闲置时长、临期额度加成加权抽签，权重来自本地额度快照">备用 · 加权 ${p.share}%</span>`:d='<span class="badge brand">备用</span>';const k=Yt(e);return`
    <div class="account-card ${n?"selected":""}" data-id="${i(e.id)}">
      <div class="acc-head">
        <label class="select-check" title="选择账号"><input type="checkbox" data-select-id="${i(e.id)}" ${n?"checked":""} aria-label="选择账号 ${i(e.label)}"></label>
        <div class="avatar">${i(String(e.nickname||e.label||"豆").slice(0,1).toUpperCase())}</div>
        <div class="acc-head-main">
          <div class="acc-title"><span class="rank-chip">#${t+1}</span><span class="acc-name" title="${i(e.nickname||e.label)}">${i(e.label)}</span>${e.nickname&&e.nickname!==e.label?`<span class="acc-nick" title="豆包账号昵称">${i(e.nickname)}</span>`:""}${d}<span class="badge ${e.enabled?"ok":""}" title="${e.enabled?"参与网关路由与请求":"停用仅停止网关路由与请求，后台仍会自动签到"}">${e.enabled?"已启用":"已停用"}</span>${e.identity?`<span class="badge ok" title="独立设备身份 ${i(e.identity.deviceIdMasked||"")}">${i(e.identity.label||e.surface)}</span>`:'<span class="badge warn" title="旧账号未绑定独立设备身份，建议点击扫码续期重新绑定">身份未绑定</span>'}</div>
          <div class="acc-sub" title="账号 ID：${i(e.id)}">优先级 ${i(e.priority)} · 更新 ${i(ee(e.updatedAt))} · <span class="mono">${i(e.id)}</span></div>
        </div>
        <button class="acc-refresh-btn" type="button" data-action="refresh-account" data-id="${i(e.id)}" title="刷新该账号额度、签到与名称" aria-label="刷新账号 ${i(e.label)}">${I("refresh","sm")}</button>
      </div>
      <div class="acc-meta">
        <div><div class="k">登录态</div><div class="v"><span class="badge ${e.hasSession?"ok":"warn"}" style="padding:1px 6px">${e.hasSession?"有效 sessionid":"缺少 sessionid"}</span></div></div>
        <div><div class="k">登录端身份</div><div class="v">${e.identity?`${i(e.identity.label||e.surface)} · <span class="mono">${i(e.identity.deviceIdMasked||e.identity.fpMasked)}</span>`:"未绑定独立身份"}</div></div>
        <div><div class="k">最近使用</div><div class="v">${e.stats?.lastUsedAt?i(ee(e.stats.lastUsedAt)):"尚未调用"}</div></div>
      </div>
      <div class="route-list">${Gt(e)}</div>
      ${k.html}
      <div class="acc-note">${i(Qt(e.stats))}${e.stats?.lastError?" · 最近错误："+i(e.stats.lastError):""}${o}</div>
      <div class="acc-usage-brief"><span>Token 消耗（估算）</span><b>${Q(e.usage?.totals?.totalTokens||0)}</b><small>${Q(e.usage?.totals?.requests||0)} 次成功请求</small></div>
      <div class="acc-actions">
        <button class="btn sm icon-only" type="button" data-action="move-up" data-id="${i(e.id)}" title="上移" aria-label="上移" ${t===0?"disabled":""}>${I("up","sm")}</button>
        <button class="btn sm icon-only" type="button" data-action="move-down" data-id="${i(e.id)}" title="下移" aria-label="下移" ${t===s-1?"disabled":""}>${I("down","sm")}</button>
        <button class="btn sm soft" type="button" data-action="usage" data-id="${i(e.id)}">${I("chart","sm")}积分 · Token</button>
        <button class="btn sm soft" type="button" data-action="edit" data-id="${i(e.id)}">${I("edit","sm")}编辑</button>
        <button class="btn sm soft" type="button" data-action="qr-update" data-id="${i(e.id)}" data-label="${i(e.label)}" data-surface="${i(e.surface||"")}" data-profile="${i(e.profile||"")}">${I("qr","sm")}扫码续期</button>
        <button class="btn sm" type="button" data-action="test" data-id="${i(e.id)}">测试连通</button>
        ${e.cooldowns&&e.cooldowns.length?`<button class="btn sm soft" type="button" data-action="clear-cd" data-id="${i(e.id)}">${e.cooldowns.some(he)?"已验证 · 恢复账号":"清除冷却"}</button>`:""}
        <span class="spacer"></span>
        ${e.primary?"":`<button class="btn sm" type="button" data-action="primary" data-id="${i(e.id)}">设为主账号</button>`}
        <button class="btn sm" type="button" data-action="toggle" data-id="${i(e.id)}" data-enabled="${e.enabled?"0":"1"}">${e.enabled?"停用":"启用"}</button>
        <button class="btn sm icon-only danger" type="button" data-action="delete" data-id="${i(e.id)}" data-label="${i(e.label)}" title="删除账号" aria-label="删除账号">${I("trash","sm")}</button>
      </div>
    </div>`}async function ea(e=!1){const t=await _("/accounts"+(e?"?refresh=1":""));return L.accounts=t.accounts||[],L.routing=t.routing||null,L.routeSummary=t.routeSummary||null,t}function ta(e){const t=L.accQuery.trim().toLowerCase();if(t&&![e.label,e.id,e.profile].map(n=>String(n||"").toLowerCase()).join(" ").includes(t))return!1;if(L.accFilter==="enabled")return!!e.enabled;if(L.accFilter==="disabled")return!e.enabled;if(L.accFilter==="attention"){const s=Fe(e),n=(e.routes||[]).some(o=>o.blocked);return!e.hasSession||!!e.accountBlock||n||s.status==="error"||s.authInvalid}return!0}async function aa(e){const t=L.accForceRefresh===!0;L.accForceRefresh=!1;const s=await ea(t),n=new Set(L.accounts.map(h=>h.id));L.accSelected=new Set([...L.accSelected].filter(h=>n.has(h)));const o=[["all","全部"],["enabled","启用"],["disabled","停用"],["attention","需关注"]];e.innerHTML=`
    ${s.legacyKeyConfigured&&!L.accounts.length?'<div class="alert info" style="margin-bottom:14px">当前没有配置账号池条目，网关仍会兼容使用旧版 Cookie 文件；扫码添加账号后会自动切到账号池轮询与故障切换。</div>':""}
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
          <div class="search-box">${I("search","sm")}<input id="accSearch" type="text" placeholder="搜索备注 / ID / profile" value="${i(L.accQuery)}" aria-label="搜索账号"></div>
          <div class="segmented" id="accFilterSeg" role="tablist" aria-label="账号筛选">
            ${o.map(([h,v])=>`<button type="button" class="seg-btn ${L.accFilter===h?"active":""}" data-filter="${h}" role="tab" aria-selected="${L.accFilter===h}">${v}</button>`).join("")}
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
    </div>`;function p(){return L.accounts.filter(ta)}function d(h){const v=L.accounts,C=v.filter(c=>c.enabled).length,P=v.filter(c=>c.hasSession).length,w=v.filter(c=>c.accountBlock||(c.routes||[]).some($=>$.blocked)).length,l=v.map(c=>({a:c,p:Fe(c)})),m=l.filter(c=>c.p.quotaOk),y=m.reduce((c,$)=>c+(Number($.p.total)||0),0),D=l.filter(c=>c.p.status==="done").length,N=l.filter(c=>c.p.status==="claimable").length,W=l.filter(c=>c.p.status==="todo").length,g=l.filter(c=>c.p.status==="none").length,f=l.filter(c=>c.p.status==="error").length,M=L.routeSummary||{},B=Number(M.usableRoutes??0),T=Number(M.totalRoutes??0),O=v.map(c=>[c,Number(c.stats?.requests)||0]).filter(([,c])=>c>0),H=O.reduce((c,[,$])=>c+$,0),te=H===0?"暂无请求":O.sort((c,$)=>$[1]-c[1]).map(([c,$])=>`${i(c.label)} ${$} · ${($/H*100).toFixed(1)}%`).join("，");a("#routeOverview",h).innerHTML=zt({usableRoutes:B,totalRoutes:T,shareHtml:te}),a("#accSummary",h).innerHTML=Zt({list:v,quotaKnown:m,quotaTotal:y,checkedCount:D,claimableCount:N,pendingCount:W,noneCount:g,errorCount:f,enabled:C,sessionOk:P,cooling:w}),ae("#accFilterSeg .seg-btn",h).forEach(c=>{const $=c.dataset.filter===L.accFilter;c.classList.toggle("active",$),c.setAttribute("aria-selected",$?"true":"false")});const r=p(),u=a("#accountGrid",h);v.length?r.length?u.innerHTML=r.map(c=>{const $=v.findIndex(b=>b.id===c.id);return Xt(c,{index:$,total:v.length,checked:L.accSelected.has(c.id)})}).join(""):u.innerHTML='<div class="empty" style="border:1px dashed var(--line-strong);border-radius:14px;padding:36px 18px;grid-column:1/-1">没有匹配当前搜索或筛选的账号<br><button class="btn sm" type="button" data-action="clear-filters" style="margin-top:10px">清除筛选</button></div>':u.innerHTML=`<div class="empty" style="border:1px dashed var(--line-strong);border-radius:14px;padding:42px 18px;grid-column:1/-1">
        <div style="font-size:14px;color:var(--text);font-weight:600;margin-bottom:6px">还没有豆包账号</div>
        <div style="margin-bottom:14px">点击「扫码登录」用豆包 App 登录，登录态会自动写入账号池</div>
        <button class="btn primary" type="button" data-action="qr-add">${I("qr","sm")}扫码登录添加账号</button>
      </div>`,a("#accBulk",h).innerHTML=Ge(L.accSelected.size),k(h)}function k(h){const v=a("#accSelectAll",h);if(!v)return;const C=p(),P=C.filter(w=>L.accSelected.has(w.id)).length;v.checked=C.length>0&&P===C.length,v.indeterminate=P>0&&P<C.length}function x(h){ae(".account-card",h).forEach(v=>{const C=v.dataset.id,P=a("[data-select-id]",v),w=L.accSelected.has(C);v.classList.toggle("selected",w),P&&(P.checked=w)}),a("#accBulk",h).innerHTML=Ge(L.accSelected.size),k(h)}d(e),sa(e,d,x);const S=a("#accSearch",e);S.addEventListener("input",()=>{L.accQuery=S.value,L.accSelected.clear(),d(e)}),a("#accFilterSeg",e).addEventListener("click",h=>{const v=h.target.closest("[data-filter]");v&&(L.accFilter=v.dataset.filter,L.accSelected.clear(),d(e))}),a("#accSelectAll",e).addEventListener("change",h=>{const v=p();h.target.checked?v.forEach(C=>L.accSelected.add(C.id)):v.forEach(C=>L.accSelected.delete(C.id)),x(e)}),a("#accountGrid",e).addEventListener("change",h=>{const v=h.target.closest("[data-select-id]");v&&(v.checked?L.accSelected.add(v.dataset.selectId):L.accSelected.delete(v.dataset.selectId),x(e))})}function sa(e,t,s){const n=a("#qrAddBtn",e);n&&n.addEventListener("click",()=>Be({}));const o=a("#accReloadBtn",e);o&&o.addEventListener("click",()=>{L.accForceRefresh=!0,Z("accounts")}),e.onclick=async d=>{const k=d.target.closest("button[data-bulk]");if(k){const v=k.dataset.bulk;if(v==="clear"){L.accSelected.clear(),s(e);return}const C=[...L.accSelected];if(!C.length||v==="delete"&&!await ue({title:"批量删除账号",message:"确认批量删除选中的 "+C.length+" 个账号？此操作不可撤销。",confirmText:"批量删除",danger:!0}))return;k.disabled=!0;try{await _("/accounts/batch",{method:"POST",body:{action:v,ids:C}}),F(v==="delete"?"已删除 "+C.length+" 个账号":"已批量"+(v==="enable"?"启用":"停用")+" "+C.length+" 个账号"),L.accSelected.clear(),await Z("accounts")}catch(P){X(P),k.disabled=!1}return}const x=d.target.closest("button[data-action]");if(!x)return;const S=x.dataset.id,h=x.dataset.action;if(h==="qr-add"){Be({});return}if(h==="qr-update"){Be({accountId:S,label:x.dataset.label||"",surface:x.dataset.surface||"",profile:x.dataset.profile||""});return}if(h==="clear-filters"){L.accQuery="",L.accFilter="all",L.accSelected.clear(),t(e);const v=a("#accSearch",e);v&&(v.value="");return}if(h==="usage"){const v=L.accounts.find(C=>C.id===S);v&&Ut(v);return}if(h==="checkin-now"){await mt(S,x);return}if(h==="refresh-account"){x.disabled=!0;const v=x.innerHTML;x.innerHTML='<span class="spinner"></span>';try{await _("/accounts/"+encodeURIComponent(S)+"/refresh",{method:"POST",body:{}}),F("已刷新该账号额度、签到与名称"),await Z("accounts")}catch(C){X(C),x.disabled=!1,x.innerHTML=v}return}if(h==="edit"){const v=L.accounts.find(C=>C.id===S);v&&Dt(v);return}if(h==="move-up"||h==="move-down"){const v=L.accounts.map(w=>w.id),C=v.indexOf(S),P=h==="move-up"?C-1:C+1;if(C<0||P<0||P>=v.length)return;[v[C],v[P]]=[v[P],v[C]],x.disabled=!0;try{await _("/accounts/reorder",{method:"POST",body:{ids:v}}),F("账号顺序已更新"),await Z("accounts")}catch(w){X(w),x.disabled=!1}}else if(h==="clear-cd"){const C=!!L.accounts.find(P=>P.id===S)?.cooldowns?.some(he);if(C&&!await ue({title:"确认已完成人机验证",message:"确认已在豆包官方客户端完成该账号的人机验证（滑块/语义验证）？清除后网关会重新放行该账号，且不会自动探测。",confirmText:"确认恢复",danger:!0}))return;x.disabled=!0;try{await _("/accounts/"+encodeURIComponent(S)+"/clear-cooldowns",{method:"POST"}),F(C?"已恢复账号，网关将重新放行":"已清除该账号冷却"),await Z("accounts")}catch(P){X(P),x.disabled=!1}}else if(h==="toggle"){x.disabled=!0;try{await _("/accounts/"+encodeURIComponent(S),{method:"PATCH",body:{enabled:x.dataset.enabled==="1"}}),F("已更新账号状态"),await Z("accounts")}catch(v){X(v),x.disabled=!1}}else if(h==="primary"){x.disabled=!0;try{await _("/accounts/"+encodeURIComponent(S)+"/primary",{method:"POST"}),F("已设为主账号"),await Z("accounts")}catch(v){X(v),x.disabled=!1}}else if(h==="test"){x.disabled=!0,x.innerHTML='<span class="spinner"></span> 测试中';try{const v=await _("/accounts/"+encodeURIComponent(S)+"/test",{method:"POST"});v.ok?F("连通成功，读取到 "+v.modelCount+" 个模型"):F("账号不可用："+(v.message||"未知错误"),!0)}catch(v){X(v)}finally{x.disabled=!1,x.textContent="测试连通"}}else if(h==="delete"){if(!await ue({title:"删除账号",message:"确认删除账号「"+(x.dataset.label||S)+"」？此操作不可撤销。",confirmText:"删除账号",danger:!0}))return;x.disabled=!0;try{await _("/accounts/"+encodeURIComponent(S),{method:"DELETE"}),F("账号已删除"),await Z("accounts")}catch(C){X(C),x.disabled=!1}}};const p=a("#accountForm",e);p&&p.addEventListener("submit",async d=>{d.preventDefault();const k=a("#accAddBtn");k.disabled=!0,k.innerHTML='<span class="spinner"></span> 添加中';try{await _("/accounts",{method:"POST",body:{label:a("#accLabel").value.trim(),cookie:a("#accCookie").value.trim(),enabled:a("#accEnabled").checked}}),F("账号已添加"),await Z("accounts")}catch(x){X(x),k.disabled=!1,k.textContent="添加账号"}})}async function na(e){const t=await _("/keys");L.keys=t;const s=(t.keys||[]).map(o=>`
      <tr>
        <td><b>${i(o.label)}</b>${o.id===t.activeKeyId?' <span class="badge brand">当前</span>':""}<div class="muted small mono">${i(o.id)}</div></td>
        <td><span class="mono key-text">${i(qe(o.key))}</span><div class="row" style="margin-top:6px"><button class="btn sm" data-copy="${i(o.key)}">${I("copy","sm")}复制</button><button class="btn sm" data-reveal="${i(o.id)}" data-shown="0">显示</button></div></td>
        <td><span class="badge ${o.enabled?"ok":""}">${o.enabled?"启用":"停用"}</span></td>
        <td class="small muted">${i(ee(o.createdAt))}</td>
        <td><div class="row" style="gap:6px">
          <button class="btn sm" data-key-action="active" data-id="${i(o.id)}" ${!o.enabled||o.id===t.activeKeyId?"disabled":""}>设为当前</button>
          <button class="btn sm" data-key-action="toggle" data-id="${i(o.id)}" data-enabled="${o.enabled?"0":"1"}">${o.enabled?"停用":"启用"}</button>
          <button class="btn sm" data-key-action="rename" data-id="${i(o.id)}" data-label="${i(o.label)}">重命名</button>
          <button class="btn sm danger" data-key-action="delete" data-id="${i(o.id)}" data-label="${i(o.label)}">删除</button>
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
      </div>`,a("#keyForm",e).addEventListener("submit",async o=>{o.preventDefault();const p=a("#keyAddBtn");p.disabled=!0,p.innerHTML='<span class="spinner"></span> 生成中';try{const d=await _("/keys",{method:"POST",body:{label:a("#keyLabel").value.trim()}});await navigator.clipboard?.writeText(d.key.key).catch(()=>{}),F("已生成并尝试复制到剪贴板："+qe(d.key.key)),await Z("keys")}catch(d){X(d),p.disabled=!1,p.textContent="生成密钥"}}),e.onclick=async o=>{const p=o.target.closest("[data-reveal]");if(p){const S=p.dataset.reveal,h=t.keys.find(v=>v.id===S);if(h){const v=p.closest("td").querySelector(".key-text"),C=p.dataset.shown==="1";v.textContent=C?qe(h.key):h.key,p.dataset.shown=C?"0":"1",p.textContent=C?"显示":"隐藏"}return}const d=o.target.closest("button[data-key-action]");if(!d)return;const k=d.dataset.id,x=d.dataset.keyAction;if(x==="rename"){const S=await it({title:"重命名密钥",label:"密钥备注",value:d.dataset.label||"",placeholder:"输入新的密钥备注",confirmText:"重命名",maxLength:80});if(S==null)return;d.disabled=!0;try{await _("/keys/"+encodeURIComponent(k),{method:"PATCH",body:{label:S.trim()}}),F("已重命名"),await Z("keys")}catch(h){X(h),d.disabled=!1}}else if(x==="toggle"){d.disabled=!0;try{await _("/keys/"+encodeURIComponent(k),{method:"PATCH",body:{enabled:d.dataset.enabled==="1"}}),F("已更新密钥状态"),await Z("keys")}catch(S){X(S),d.disabled=!1}}else if(x==="active"){d.disabled=!0;try{await _("/keys/"+encodeURIComponent(k),{method:"PATCH",body:{active:!0}}),F("已设为当前密钥"),await Z("keys")}catch(S){X(S),d.disabled=!1}}else if(x==="delete"){if(!await ue({title:"删除 API 密钥",message:"确认删除密钥「"+(d.dataset.label||k)+"」？使用此密钥的客户端会立即失效。",confirmText:"删除",danger:!0}))return;d.disabled=!0;try{await _("/keys/"+encodeURIComponent(k),{method:"DELETE"}),F("密钥已删除"),await Z("keys")}catch(h){X(h),d.disabled=!1}}}}function bt(e,t,s,n){return`<div class="combobox" data-combobox data-placeholder="${i(n)}">
      <input type="hidden" id="${e}" value="${i(s||"")}">
      <button type="button" class="combobox-trigger" aria-haspopup="listbox" aria-expanded="false">
        <span class="cb-selected placeholder"><span class="cb-name">${i(n)}</span></span>
        <span class="chev">${I("chevron","sm")}</span>
      </button>
      <div class="combobox-menu hidden">
        <div class="cb-search-box">${I("search","sm")}<input type="text" class="cb-search" placeholder="搜索模型名称或 ID…" autocomplete="off"></div>
        <div class="cb-options" role="listbox"></div>
      </div>
    </div>`}function ht(e,t,{allowCustom:s=!0}={}){const n=a("[data-combobox]",e);if(!n)return;const o=a("input[type=hidden]",n),p=a(".combobox-trigger",n),d=a(".combobox-menu",n),k=a(".cb-selected",n),x=a(".cb-search",n),S=a(".cb-options",n),h={query:""};function v(m){return t.find(y=>y.id===m)}function C(){const m=o.value,y=v(m);y?(k.classList.remove("placeholder"),k.innerHTML=`<span class="cb-name">${i(y.name)}</span><span class="cb-id">${i(y.id)}</span>`):m?(k.classList.remove("placeholder"),k.innerHTML=`<span class="cb-name">自定义模型</span><span class="cb-id">${i(m)}</span>`):(k.classList.add("placeholder"),k.innerHTML=`<span class="cb-name">${i(n.dataset.placeholder||"选择模型…")}</span>`)}function P(){const m=h.query.trim().toLowerCase();let D=t.filter(N=>!m||`${N.name||""} ${N.id||""} ${N.modeName||""}`.toLowerCase().includes(m)).map(N=>{const W=o.value===N.id,g=Array.isArray(N.contextLength?.options)?N.contextLength.options:[],f=g.length?"上下文 "+g.map(B=>B.name||B.key).join("/"):N.contextWindow?Math.round(N.contextWindow/1e3)+"K":"",M=[N.modeName,f].filter(Boolean).join(" · ");return`<button type="button" class="cb-option ${W?"selected":""}" data-value="${i(N.id)}" role="option" aria-selected="${W}">
          <span class="opt-main"><span class="opt-name">${i(N.name)}</span><span class="opt-id">${i(N.id)}${M?" · "+i(M):""}</span></span>
          <span class="opt-check">${I("check","sm")}</span>
        </button>`}).join("");s&&m&&!t.some(N=>N.id.toLowerCase()===m)&&(D+=`<button type="button" class="cb-option custom" data-custom="${i(h.query.trim())}"><span class="opt-main"><span class="opt-name">使用自定义模型 ID</span><span class="opt-id">${i(h.query.trim())}</span></span></button>`),s&&!m&&(D+=`<button type="button" class="cb-option" data-value=""><span class="opt-main"><span class="opt-name">留空</span><span class="opt-id">使用模型目录第一项</span></span><span class="opt-check">${I("check","sm")}</span></button>`),D||(D='<div class="cb-empty">没有匹配的模型</div>'),S.innerHTML=D,ae(".cb-option",S).forEach(N=>N.addEventListener("click",()=>{o.value=N.dataset.custom||N.dataset.value||"",l(),C(),o.dispatchEvent(new Event("change",{bubbles:!0}))}))}function w(){ae(".combobox.open").forEach(m=>{m!==n&&(m.classList.remove("open"),a(".combobox-menu",m)?.classList.add("hidden"))}),n.classList.add("open"),d.classList.remove("hidden"),p.setAttribute("aria-expanded","true"),P(),x.value=h.query,setTimeout(()=>x.focus(),0)}function l(){n.classList.remove("open"),d.classList.add("hidden"),p.setAttribute("aria-expanded","false")}n.dataset.placeholder=n.dataset.placeholder||"选择模型…",p.addEventListener("click",()=>n.classList.contains("open")?l():w()),x.addEventListener("input",()=>{h.query=x.value,P()}),x.addEventListener("keydown",m=>{if(m.key==="Escape"&&(l(),p.focus()),m.key==="Enter"){m.preventDefault();const y=a(".cb-option",S);y&&y.click()}}),C()}async function ia(e){const[t,s]=await Promise.all([_("/config"),_("/models").then(f=>({ok:!0,models:f.models||[]})).catch(f=>({ok:!1,error:f.message,models:[]}))]);L.config=t,L.models=s.models;const n=t.gateway||{},o=Array.isArray(n.fallbackProfiles)?n.fallbackProfiles:[],p=Array.isArray(n.fallbackModels)?n.fallbackModels.slice():[],d=["auto","desktop","mac","ios","android"],k=["desktop","mac","ios","android"],x=d.includes(String(n.profile||"").toLowerCase())?String(n.profile).toLowerCase():"auto",S=(f,M=!0)=>f==null?M:!!f,h=(f,M)=>f==null||Number.isNaN(Number(f))?M:Number(f),v=["priority","round_robin","balanced"].includes(n.routingStrategy)?n.routingStrategy:"round_robin";e.innerHTML=`
      ${t.restartRequired?'<div class="alert warn" style="margin-bottom:14px">监听地址或端口已修改（当前进程仍绑定 '+i(t.bound.host)+":"+i(t.bound.port)+"），保存后需重启网关进程才生效。</div>":""}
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
                  <div class="field"><label for="cfgHost">监听地址</label><input id="cfgHost" type="text" value="${i(n.host)}" placeholder="127.0.0.1"><div class="help">对外暴露请配合鉴权；默认建议 127.0.0.1</div></div>
                  <div class="field"><label for="cfgPort">端口</label><input id="cfgPort" type="number" min="1" max="65535" value="${i(n.port)}"></div>
                </div>
              </div>
              <div class="form-section">
                <h3 style="margin-bottom:12px">模型与路由</h3>
                <div class="stack">
                  <div class="field">
                    <label>默认模型</label>
                    ${bt("cfgModel",s.models,n.defaultModel||"","留空则使用模型目录第一项")}
                    <div class="help">${s.ok?"可选模型来自当前豆包账号目录（"+s.models.length+" 个）；也可以输入任意模型 ID。":"暂时无法读取模型目录："+i(s.error||"请先配置账号")+"。仍可手动填写模型 ID。"}</div>
                  </div>
                  <div class="field">
                    <label>备用模型（主模型排队时按顺序切换）</label>
                    <input type="hidden" id="cfgFallbackModels" value="${i(p.join(","))}">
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
                    <input type="hidden" id="cfgProfile" value="${i(x)}">
                    <div class="segmented" id="profileSeg" role="radiogroup" aria-label="默认通道 profile">
                      ${d.map(f=>`<button type="button" class="seg-btn ${f===x?"active":""}" data-profile="${f}" role="radio" aria-checked="${f===x}">${f}</button>`).join("")}
                    </div>
                    <div class="help">仅作用于未绑定登录端 / 账号线路的账号；已绑定客户端身份或账号线路的账号按各自线路派发。auto 按下方故障切换通道依次尝试；显式 desktop / mac / ios / android 只走指定通道，勾选的后备通道按顺序兜底。</div>
                  </div>
                  <div class="field">
                    <label>故障切换通道（后备通道）</label>
                    <div class="row" id="fallbackGroup">${k.map(f=>`<label class="chip-check"><input type="checkbox" class="cfgFallback" value="${f}" ${o.includes(f)?"checked":""}> ${f}</label>`).join("")}</div>
                    <div class="help">仅作用于未绑定账号线路的账号：auto 下未勾选时沿用默认通道链路（desktop → mac → ios → android）；显式 profile 下勾选后按列表顺序作为后备通道。已绑定客户端身份的账号仍只走自己的身份通道，不会跨端串用。</div>
                  </div>
                </div>
              </div>
              <div class="form-section">
                <h3 style="margin-bottom:12px">超时</h3>
                <div class="form-grid">
                  <div class="field"><label for="cfgTimeout">上游超时</label><div class="input-suffix"><input id="cfgTimeout" type="number" min="0" max="86400" step="1" value="${i(n.timeoutSec??0)}"><span>秒</span></div><div class="help">0 表示不超时（默认），长任务不会被中途掐断；填写大于 0 的秒数则超过该时间中止本次上游请求。</div></div>
                </div>
              </div>
            </div>
            <div id="cfgAdvanced" class="config-advanced">
              <div class="form-section">
                <div class="section-kicker">Streaming</div>
                <h3 style="margin-bottom:12px">流式与输出</h3>
                <div class="setting-grid">
                  <div class="switch-row"><div><div class="sw-title">允许流式输出（SSE）</div><div class="sw-desc">关闭后，请求 stream=true 会返回 400 streaming_disabled。</div></div><label class="switch"><input type="checkbox" id="cfgStreamEnabled" ${S(n.streamEnabled,!0)?"checked":""} aria-label="允许流式输出"></label></div>
                  <div class="switch-row"><div><div class="sw-title">允许非流式输出</div><div class="sw-desc">关闭后，stream=false 或未传 stream 的请求会返回 400 non_streaming_disabled。</div></div><label class="switch"><input type="checkbox" id="cfgNonStreamEnabled" ${S(n.nonStreamEnabled,!0)?"checked":""} aria-label="允许非流式输出"></label></div>
                  <div class="field">
                    <label for="cfgKeepalive">SSE 心跳间隔</label>
                    <div class="input-suffix"><input id="cfgKeepalive" type="number" min="0" max="300000" step="500" value="${i(h(n.streamKeepaliveMs,15e3))}"><span>ms</span></div>
                    <div class="help">流式响应长时间无输出时发送 : keepalive 心跳；0 表示关闭心跳。</div>
                  </div>
                  <div class="field">
                    <label for="cfgFirstByteTimeout">首包/首事件超时</label>
                    <div class="input-suffix"><input id="cfgFirstByteTimeout" type="number" min="0" max="600" step="1" value="${i(h(n.firstByteTimeoutSec,45))}"><span>秒</span></div>
                    <div class="help">单个账号超过该时间没有任何响应事件即中止并切换下一个账号；0 表示不限制。非流式请求按整次请求耗时计算。</div>
                  </div>
                  <div class="field">
                    <label for="cfgStreamIdleTimeout">流式空闲超时</label>
                    <div class="input-suffix"><input id="cfgStreamIdleTimeout" type="number" min="0" max="600" step="1" value="${i(h(n.streamIdleTimeoutSec,60))}"><span>秒</span></div>
                    <div class="help">流式已开始输出后，事件间超过该时间仍无新事件则中止当前账号并切换下一个账号；0 表示不限制。</div>
                  </div>
                  <div class="switch-row"><div><div class="sw-title">Chat 流式附带 usage 统计</div><div class="sw-desc">仅影响 /v1/chat/completions 流式响应：开启后末尾追加一个只含 usage 的统计分片（类似 stream_options.include_usage），方便客户端统计 token；部分客户端可能不识别该分片，默认关闭。Responses / Anthropic 协议不受影响。</div></div><label class="switch"><input type="checkbox" id="cfgIncludeUsage" ${S(n.chatStreamIncludeUsage,!1)?"checked":""} aria-label="Chat 流式附带 usage 统计"></label></div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Routing &amp; Failover</div>
                <h3 style="margin-bottom:12px">账号路由与故障切换</h3>
                <div class="stack">
                  <div class="field">
                    <label>账号路由策略</label>
                    <input type="hidden" id="cfgRoutingStrategy" value="${v}">
                    <div class="segmented" id="routingSeg" role="radiogroup" aria-label="账号路由策略">
                      <button type="button" class="seg-btn ${v==="round_robin"?"active":""}" data-strategy="round_robin" role="radio" aria-checked="${v==="round_robin"}">轮询 round_robin</button>
                      <button type="button" class="seg-btn ${v==="priority"?"active":""}" data-strategy="priority" role="radio" aria-checked="${v==="priority"}">主账号优先 priority</button>
                      <button type="button" class="seg-btn ${v==="balanced"?"active":""}" data-strategy="balanced" role="radio" aria-checked="${v==="balanced"}">额度均衡 balanced</button>
                    </div>
                    <div class="help">round_robin：在启用的账号间轮流分配；priority：每次按主账号与排序顺位优先尝试；balanced：按剩余额度占比、闲置时长与临期额度做加权抽签（加性基线，不饿死低额度号）。</div>
                  </div>
                  <div class="setting-grid">
                    <div class="switch-row"><div><div class="sw-title">会话粘性路由</div><div class="sw-desc">同一会话（Codex session-id / prompt_cache_key）优先固定在同一账号，故障切号后保留暖账号列表，减少长会话跨号前缀缓存重算。</div></div><label class="switch"><input type="checkbox" id="cfgSessionSticky" ${S(n.sessionStickyEnabled,!0)?"checked":""} aria-label="会话粘性路由"></label></div>
                    <div class="switch-row"><div><div class="sw-title">复用云端会话（上下文增量续聊）</div><div class="sw-desc">同一账号且历史严格前缀增长时，只把新增的用户消息 / 工具结果增量发到已有豆包会话，避免每轮重发完整历史与工具定义；上下文压缩、换号或协议变化时自动新开会话。</div></div><label class="switch"><input type="checkbox" id="cfgContextReuse" ${S(n.contextReuseEnabled,!0)?"checked":""} aria-label="复用云端会话"></label></div>
                    <div class="switch-row"><div><div class="sw-title">账号失败自动切换</div><div class="sw-desc">关闭后每个请求只尝试一个账号；输出开始后仍不会重试，避免流式内容错位。</div></div><label class="switch"><input type="checkbox" id="cfgFailoverEnabled" ${S(n.failoverEnabled,!0)?"checked":""} aria-label="账号失败自动切换"></label></div>
                    <div class="field">
                      <label for="cfgMaxAttempts">单请求最大尝试账号数</label>
                      <div class="input-suffix"><input id="cfgMaxAttempts" type="number" min="0" max="100" step="1" value="${i(h(n.maxAccountAttempts,0))}"><span>个</span></div>
                      <div class="help">0 表示不限制，按可用账号持续故障切换。</div>
                    </div>
                    <div class="field">
                      <label for="cfgZeroQuotaWeight">零额度账号权重（balanced）</label>
                      <div class="input-suffix"><input id="cfgZeroQuotaWeight" type="number" min="0" max="20" step="0.1" value="${i(h(n.zeroQuotaWeight,.1))}"><span>权重</span></div>
                      <div class="help">额度均衡策略下已知剩余额度为 0 的账号权重。默认 0.1 仅兜底；调高后无订阅但仍可聊天的账号也会参与轮转。</div>
                    </div>
                    <div class="field">
                      <label for="cfgCooldownSec">限流冷却基准时间</label>
                      <div class="input-suffix"><input id="cfgCooldownSec" type="number" min="0" max="86400" step="1" value="${i(h(n.cooldownSec,0))}"><span>秒</span></div>
                      <div class="help">仅用于限流冷却：0=默认（710022002 / 710022004 首档至少 120 秒，连续命中指数退避，封顶 15 分钟）；retryAfter 优先。仅上游显式返回其他验证挑战时才固定挂起，需后台手动恢复。</div>
                    </div>
                    <div class="field">
                      <label for="cfgAccountMinInterval">同账号最小请求间隔</label>
                      <div class="input-suffix"><input id="cfgAccountMinInterval" type="number" min="0" max="600000" step="100" value="${i(h(n.accountMinIntervalMs,1200))}"><span>ms</span></div>
                      <div class="help">同一账号请求强制串行；命中限流后该账号间隔自适应翻倍（上限 15 秒），成功后每次只回落 20%。0 表示关闭最小间隔但仍保持串行。</div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Protocols</div>
                <h3 style="margin-bottom:12px">协议端点开关</h3>
                <div class="setting-grid">
                  <div class="switch-row"><div><div class="sw-title">OpenAI Responses</div><div class="sw-desc"><span class="mono">/v1/responses</span> · Codex 等客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableResponses" ${S(n.enableResponses,!0)?"checked":""} aria-label="启用 Responses 协议"></label></div>
                  <div class="switch-row"><div><div class="sw-title">OpenAI Chat Completions</div><div class="sw-desc"><span class="mono">/v1/chat/completions</span> · 通用 OpenAI 兼容客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableChat" ${S(n.enableChatCompletions,!0)?"checked":""} aria-label="启用 Chat Completions 协议"></label></div>
                  <div class="switch-row"><div><div class="sw-title">Anthropic Messages</div><div class="sw-desc"><span class="mono">/v1/messages</span> · Claude 兼容客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableAnthropic" ${S(n.enableAnthropic,!0)?"checked":""} aria-label="启用 Anthropic Messages 协议"></label></div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Limits</div>
                <h3 style="margin-bottom:12px">请求限制</h3>
                <div class="form-grid">
                  <div class="field">
                    <label for="cfgMaxBodyMb">请求体大小上限</label>
                    <div class="input-suffix"><input id="cfgMaxBodyMb" type="number" min="1" max="200" step="1" value="${i(h(n.maxBodyMb,20))}"><span>MB</span></div>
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
              <dt>监听地址</dt><dd>当前进程绑定 <span class="mono">${i(t.bound?.host||n.host)}:${i(t.bound?.port||n.port)}</span></dd>
              <dt>配置目录</dt><dd class="mono">${i(L.overview?.configDir||"~/.config/doubao-cloud-dispatch")}</dd>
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
      </div>`,ht(a("#configForm",e),s.models,{allowCustom:!0});const C=a("#cfgCliPreview",e),P=a("#cfgCliToggle",e);function w(){const f=C.classList.contains("expanded");P.style.display=f||C.scrollHeight>C.clientHeight+2?"":"none"}const l=p.slice(),m=s.models.concat(l.filter(f=>!s.models.some(M=>M.id===f)).map(f=>({id:f,name:f})));function y(f){const M=m.find(B=>B.id===f);return M&&M.name&&M.name!==f?`${M.name} (${f})`:f}function D(){const f=a("#cfgFallbackModels",e),M=a("#cfgFallbackList",e),B=a("#cfgFallbackPick",e),T=a("#cfgFallbackAdd",e);f.value=l.join(","),M.innerHTML=l.length?l.map((H,te)=>`<div class="row" style="justify-content:space-between;border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--panel);gap:8px">
            <div style="min-width:0"><b>${i(y(H))}</b><div class="mono small muted">${i(H)}</div></div>
            <div class="row" style="gap:4px;flex-shrink:0">
              <button type="button" class="btn sm" data-fb-action="up" data-id="${i(H)}" ${te===0?"disabled":""} aria-label="上移">↑</button>
              <button type="button" class="btn sm" data-fb-action="down" data-id="${i(H)}" ${te===l.length-1?"disabled":""} aria-label="下移">↓</button>
              <button type="button" class="btn sm danger" data-fb-action="remove" data-id="${i(H)}">移除</button>
            </div>
          </div>`).join(""):'<div class="muted small">未配置备用模型（主模型排队时不会切换）</div>';const O=m.filter(H=>H&&H.id&&!l.includes(H.id));B.innerHTML=O.length?O.map(H=>`<option value="${i(H.id)}">${i(H.name&&H.name!==H.id?`${H.name} — ${H.id}`:H.id)}</option>`).join(""):'<option value="">（没有可添加的模型）</option>',B.disabled=!O.length,T.disabled=!O.length,g()}a("#cfgFallbackAdd",e).addEventListener("click",()=>{const M=a("#cfgFallbackPick",e).value;!M||l.includes(M)||(l.push(M),D())}),a("#cfgFallbackList",e).addEventListener("click",f=>{const M=f.target.closest("[data-fb-action]");if(!M)return;const B=M.dataset.id,T=l.indexOf(B);if(T<0)return;const O=M.dataset.fbAction;O==="remove"?l.splice(T,1):O==="up"&&T>0?[l[T-1],l[T]]=[l[T],l[T-1]]:O==="down"&&T<l.length-1&&([l[T+1],l[T]]=[l[T],l[T+1]]),D()});function N(){const f=L.configMode==="advanced";a("#cfgBasic",e).classList.toggle("hidden",f),a("#cfgAdvanced",e).classList.toggle("hidden",!f),a("#cfgModeBadge",e).textContent=f?"高级设置":"基础设置",ae("#cfgModeTabs .mode-tab",e).forEach(M=>{const B=M.dataset.cfgMode===L.configMode;M.classList.toggle("active",B),M.setAttribute("aria-selected",B?"true":"false")})}function W(){const f=a("#cfgHost",e).value.trim(),M=a("#cfgPort",e).value.trim(),B=a("#cfgModel",e).value.trim(),T=a("#cfgProfile",e).value,O=ae(".cfgFallback:checked",e).map(H=>H.value);return[["--host",f],["--port",M],["--default-model",B],["--fallback-models",a("#cfgFallbackModels",e).value.trim()],["--profile",T],["--fallback-profiles",O.join(",")],["--timeout",a("#cfgTimeout",e).value.trim()],["--stream-enabled",a("#cfgStreamEnabled",e).checked?"true":"false"],["--non-stream-enabled",a("#cfgNonStreamEnabled",e).checked?"true":"false"],["--stream-keepalive-ms",a("#cfgKeepalive",e).value.trim()],["--first-byte-timeout-sec",a("#cfgFirstByteTimeout",e).value.trim()],["--stream-idle-timeout-sec",a("#cfgStreamIdleTimeout",e).value.trim()],["--chat-stream-include-usage",a("#cfgIncludeUsage",e).checked?"true":"false"],["--routing-strategy",a("#cfgRoutingStrategy",e).value],["--failover-enabled",a("#cfgFailoverEnabled",e).checked?"true":"false"],["--session-sticky-enabled",a("#cfgSessionSticky",e).checked?"true":"false"],["--context-reuse-enabled",a("#cfgContextReuse",e).checked?"true":"false"],["--max-account-attempts",a("#cfgMaxAttempts",e).value.trim()],["--zero-quota-weight",a("#cfgZeroQuotaWeight",e).value.trim()],["--cooldown-sec",a("#cfgCooldownSec",e).value.trim()],["--account-min-interval-ms",a("#cfgAccountMinInterval",e).value.trim()],["--enable-responses",a("#cfgEnableResponses",e).checked?"true":"false"],["--enable-chat-completions",a("#cfgEnableChat",e).checked?"true":"false"],["--enable-anthropic",a("#cfgEnableAnthropic",e).checked?"true":"false"],["--max-body-mb",a("#cfgMaxBodyMb",e).value.trim()]]}function g(){const f=W().filter(([,O])=>O!=null),M=f.map(([O,H],te)=>O+" "+$t(H)+(te<f.length-1?" \\":""));a("#cfgCliPreview",e).textContent=`dcd config set \\
  `+M.join(`
  `),w();const B=["#cfgEnableResponses","#cfgEnableChat","#cfgEnableAnthropic"].filter(O=>a(O,e).checked).length,T=[["流式输出",a("#cfgStreamEnabled",e).checked?"已开启":"已关闭",a("#cfgStreamEnabled",e).checked],["非流式输出",a("#cfgNonStreamEnabled",e).checked?"已开启":"已关闭",a("#cfgNonStreamEnabled",e).checked],["路由策略",{priority:"优先级",balanced:"额度均衡"}[a("#cfgRoutingStrategy",e).value]||"轮询",!0],["会话粘性",a("#cfgSessionSticky",e).checked?"开启":"关闭",a("#cfgSessionSticky",e).checked],["上下文续聊",a("#cfgContextReuse",e).checked?"开启":"关闭",a("#cfgContextReuse",e).checked],["故障切换",a("#cfgFailoverEnabled",e).checked?"开启":"关闭",a("#cfgFailoverEnabled",e).checked],["模型备选",(a("#cfgFallbackModels",e).value.trim().split(",").filter(Boolean).length||0)+" 个",!!a("#cfgFallbackModels",e).value.trim()],["协议端点",B+" / 3",B>0]];a("#cfgSummaryPills",e).innerHTML=T.map(([O,H,te])=>`<span class="summary-pill"><span class="dot ${te?"ok":"warn"}"></span>${i(O)}：${i(H)}</span>`).join("")}N(),D(),g(),a("#cfgModeTabs",e).addEventListener("click",f=>{const M=f.target.closest("[data-cfg-mode]");M&&(L.configMode=M.dataset.cfgMode,N())}),a("#profileSeg",e).addEventListener("click",f=>{const M=f.target.closest("[data-profile]");M&&(a("#cfgProfile",e).value=M.dataset.profile,ae(".seg-btn",a("#profileSeg",e)).forEach(B=>{B.classList.toggle("active",B===M),B.setAttribute("aria-checked",B===M?"true":"false")}),g())}),a("#routingSeg",e).addEventListener("click",f=>{const M=f.target.closest("[data-strategy]");M&&(a("#cfgRoutingStrategy",e).value=M.dataset.strategy,ae(".seg-btn",a("#routingSeg",e)).forEach(B=>{B.classList.toggle("active",B===M),B.setAttribute("aria-checked",B===M?"true":"false")}),g())}),a("#configForm",e).addEventListener("input",g),a("#configForm",e).addEventListener("change",g),a("#cfgCopyCli",e).addEventListener("click",()=>me(a("#cfgCliPreview",e).textContent)),P.addEventListener("click",()=>{const f=C.classList.toggle("expanded");P.textContent=f?"收起":"展开",P.setAttribute("aria-expanded",f?"true":"false"),w()}),a("#configForm",e).addEventListener("submit",async f=>{f.preventDefault();const M=a("#cfgSaveBtn",e);M.disabled=!0,M.innerHTML='<span class="spinner"></span> 保存中';const B={host:a("#cfgHost",e).value.trim(),port:Number(a("#cfgPort",e).value),defaultModel:a("#cfgModel",e).value.trim(),fallbackModels:a("#cfgFallbackModels",e).value.split(",").map(T=>T.trim()).filter(Boolean),profile:a("#cfgProfile",e).value,fallbackProfiles:ae(".cfgFallback:checked",e).map(T=>T.value),timeoutSec:Number(a("#cfgTimeout",e).value),streamEnabled:a("#cfgStreamEnabled",e).checked,nonStreamEnabled:a("#cfgNonStreamEnabled",e).checked,streamKeepaliveMs:Number(a("#cfgKeepalive",e).value),chatStreamIncludeUsage:a("#cfgIncludeUsage",e).checked,firstByteTimeoutSec:Number(a("#cfgFirstByteTimeout",e).value),streamIdleTimeoutSec:Number(a("#cfgStreamIdleTimeout",e).value),routingStrategy:a("#cfgRoutingStrategy",e).value,failoverEnabled:a("#cfgFailoverEnabled",e).checked,sessionStickyEnabled:a("#cfgSessionSticky",e).checked,contextReuseEnabled:a("#cfgContextReuse",e).checked,maxAccountAttempts:Number(a("#cfgMaxAttempts",e).value),zeroQuotaWeight:Number(a("#cfgZeroQuotaWeight",e).value),cooldownSec:Number(a("#cfgCooldownSec",e).value),accountMinIntervalMs:Number(a("#cfgAccountMinInterval",e).value),enableResponses:a("#cfgEnableResponses",e).checked,enableChatCompletions:a("#cfgEnableChat",e).checked,enableAnthropic:a("#cfgEnableAnthropic",e).checked,maxBodyMb:Number(a("#cfgMaxBodyMb",e).value)};try{await _("/config",{method:"PUT",body:{gateway:B}}),F("配置已保存"),await Z("config")}catch(T){X(T),M.disabled=!1,M.textContent="保存配置"}})}async function oa(e,t=!1){let s=null,n="";try{s=await _("/models"+(t?"?refresh=1":"")),L.models=s.models||[]}catch(k){n=k.message||String(k)}if(!s){e.innerHTML=`<div class="card"><div class="card-head"><div><h2>模型目录</h2><div class="desc">本地模型快照不可用时，点强制刷新用当前账号身份读取豆包目录</div></div><button class="btn sm" id="modelsRefresh">${I("refresh","sm")}强制刷新</button></div><div class="alert danger">读取模型目录失败：${i(n)}</div><div class="muted small" style="margin-top:10px">请先在“账号池”扫码登录或检查账号是否已失效（可点账号的“测试连通”）。</div></div>`,a("#modelsRefresh").addEventListener("click",()=>Z("models",!0));return}const o=L.overview?.gateway||{},p=k=>{const x=Array.isArray(k.contextLength?.options)?k.contextLength.options:[];if(!x.length)return k.contextWindow?i(Number(k.contextWindow).toLocaleString())+" tokens":"—";const S=k.contextLength?.defaultKey||"";return x.map(h=>`<span class="badge ${h.key===S?"brand":""}" title="${i(h.key)}">${i(h.name||h.key)}${h.contextWindow?" · "+i(Number(h.contextWindow).toLocaleString()):""}${h.key===S?" · 默认":""}</span>`).join(" ")},d=L.models.map(k=>`<tr><td class="mono small">${i(k.id)}</td><td><b>${i(k.name)}</b>${k.id===o.defaultModel?' <span class="badge brand">默认</span>':""}</td><td>${i(k.modeName||"—")}</td><td>${p(k)}</td></tr>`).join("");e.innerHTML=`<div class="card"><div class="card-head"><div><h2>模型目录 <span class="badge">${L.models.length} 个</span></h2><div class="desc">默认读本地快照；点强制刷新才用当前账号身份请求豆包目录；带多档上下文窗口的模型会列出全部档位（标“默认”为未选择时下发档位）</div></div><button class="btn sm" id="modelsRefresh">${I("refresh","sm")}强制刷新</button></div>${d?'<div class="table-wrap"><table><thead><tr><th>模型 ID</th><th>名称</th><th>模式</th><th>上下文窗口</th></tr></thead><tbody>'+d+"</tbody></table></div>":'<div class="empty">模型目录为空</div>'}</div>`,a("#modelsRefresh").addEventListener("click",()=>Z("models",!0))}async function la(e){let t=L.models;if(!t?.length)try{t=(await _("/models")).models||[],L.models=t}catch{t=[]}const s=L.overview?.gateway?.defaultModel||t[0]?.id||"",n=t.some(r=>r.id===s)?s:t[0]?.id||"",o=L.overview?.gateway||{},p=[["openai-chat-completions","OpenAI Chat Completions","/v1/chat/completions"],["openai-responses","OpenAI Responses","/v1/responses"],["anthropic-messages","Anthropic Messages","/v1/messages"]];e.innerHTML=`
      <div class="grid two-even">
        <div class="card">
          <div class="card-head"><div><h2>真实协议测试</h2><div class="desc">通过本机网关真实 /v1 端点发起请求，完整经过鉴权、账号池路由与协议层，会计入账号统计和限流；支持系统提示词、三种协议和 SSE 流式。</div></div></div>
          <form id="testForm" class="stack">
            <div class="form-grid test-setup-grid">
              <div class="field"><label for="testProtocol">协议端点</label><select id="testProtocol">${p.map(([r,u,c])=>`<option value="${r}">${u} · ${c}</option>`).join("")}</select></div>
              <div class="field"><label>模型</label>${bt("testModel",t,n,t.length?"选择测试模型…":"（未读取到模型，请先配置账号）")}</div>
              <div class="field" id="testContextField" style="display:none"><label for="testContext">上下文窗口</label><select id="testContext"></select></div>
            </div>
            <div class="field"><label for="testSystem">系统提示词（可选）</label><textarea id="testSystem" style="min-height:76px" placeholder="例如：你是一个简洁的中文助手，回答不超过一句话"></textarea></div>
            <div class="field"><label for="testMessage">用户消息</label><textarea id="testMessage" placeholder="你好，请用一句话介绍自己">你好，请用一句话介绍自己</textarea></div>
            <div class="row">
              <label class="chip-check"><input type="checkbox" id="testStream" checked> 流式输出（SSE 实时渲染）</label>
              <span class="muted small">当前路由 ${i(o.routingStrategy||"—")} · 超时 ${i(String(o.timeoutSec??0))}s · 账号池统一调度</span>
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
      </div>`,ht(a("#testForm",e),t,{allowCustom:!1});const d=a("#testForm",e),k=a("#testMessage",e),x=a("#testSystem",e),S=a("#testStream",e),h=a("#testProtocol",e),v=a("#testModel",e),C=a("#testContextField",e),P=a("#testContext",e);function w(){const r=t.find(b=>b.id===v.value),u=Array.isArray(r?.contextLength?.options)?r.contextLength.options:[];if(!u.length){C.style.display="none",P.innerHTML="";return}const c=r.contextLength?.defaultKey||u[0]?.key||"",$=P.value;P.innerHTML=u.map(b=>`<option value="${i(b.key)}">${i(b.name||b.key)} · ${i(Number(b.contextWindow||0).toLocaleString())} tokens${b.key===c?"（默认）":""}</option>`).join(""),P.value=u.some(b=>b.key===$)?$:c,C.style.display=""}v.addEventListener("change",w),w();const l=a("#testSendBtn",e),m=a("#testResult",e),y=a("#testMeta",e),D=a("#testRawWrap",e),N=a("#testRaw",e),W=a("#testCopyBtn",e),g=a("#testClearBtn",e);let f="";function M(r){l.disabled=r,l.innerHTML=r?'<span class="spinner"></span> 请求中':I("test","sm")+"发送测试"}function B(){f="",m.className="result-box empty",m.textContent="还没有测试结果",y.innerHTML="",D.style.display="none",N.textContent="",W.disabled=!0}function T(r,u=""){return'<span class="badge '+u+'">'+i(r)+"</span>"}function O(r){const u=r.usage,c=[];c.push(T(r.ok?"成功":"失败",r.ok?"ok":"danger")),r.status&&c.push(T("HTTP "+r.status)),c.push(T(r.label||r.protocol||"协议测试")),r.endpoint&&c.push(T(r.endpoint)),c.push(T(r.stream?"SSE 流式":"非流式"));const $=r.model||r.meta?.model||"";if($&&c.push(T("模型 "+$)),r.meta?.profile&&c.push(T("通道 "+r.meta.profile)),r.meta?.accountLabel&&c.push(T("账号 "+r.meta.accountLabel)),r.meta?.fallbackFrom&&c.push(T("降级自 "+r.meta.fallbackFrom,"warn")),r.durationMs!=null&&c.push(T(ne(r.durationMs))),u){const E=u.totalTokens!=null?u.totalTokens:(u.promptTokens||0)+(u.completionTokens||0),R=u.promptTokens!=null||u.completionTokens!=null?"（"+Q(u.promptTokens||0)+" → "+Q(u.completionTokens||0)+"）":"";c.push(T("Token "+Q(E)+R+(u.estimated?" 估算":"")))}y.innerHTML=c.join("");const b=r.raw||"";b?(N.textContent=b,D.style.display=""):(D.style.display="none",N.textContent=""),W.disabled=!f}function H(r,u={}){m.className="result-box",m.innerHTML='<div class="alert danger">测试失败：'+i(r)+"</div>"+(f?'<div style="margin-top:10px">'+i(f)+"</div>":""),O({...u,ok:!1})}async function te(r){const u=performance.now(),c=await fetch("/api/admin/test",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(r)});if(c.status===401)throw Ye(),new Error("登录已过期，请重新登录");const $=c.headers.get("content-type")||"";if(!c.ok||!$.includes("text/event-stream")){let A=null;try{A=await c.json()}catch{A=null}if(!c.ok||!A?.ok){const J=A?.error?.message||A?.message||"HTTP "+c.status;H(J,{...A||{},status:A?.status||c.status,durationMs:A?.durationMs??Math.round(performance.now()-u)});return}f=String(A.text||""),m.className="result-box",m.textContent=f||"（空响应）",O(A);return}f="",m.className="result-box",m.textContent="",y.innerHTML=T("SSE 连接中…","brand"),D.style.display="none",N.textContent="",W.disabled=!0;const b=c.body.getReader(),E=new TextDecoder;let R="",U="",V=null;const G=A=>{A.type==="start"?y.innerHTML=[T("连接中","brand"),T(A.label||A.protocol),T(A.endpoint),T("SSE 流式")].join(""):A.type==="delta"?(f+=A.text||"",m.textContent=f):A.type==="done"&&(V=A)};for(;;){const{done:A,value:J}=await b.read();if(A)break;const K=E.decode(J,{stream:!0});U.length<2e4&&(U+=K),R+=K;const z=R.split(/\r?\n\r?\n/);R=z.pop()||"";for(const Y of z)for(const re of Y.split(/\r?\n/))if(re.startsWith("data:"))try{G(JSON.parse(re.slice(5).trimStart()))}catch{}}V?(V.text&&V.text.length>=f.length&&(f=V.text),V.raw&&(U=V.raw),V.ok?(m.className="result-box",m.textContent=f||"（空响应）",O({...V,raw:U||V.raw||""})):H(V.error?.message||"流式响应失败",{...V,raw:U})):H("连接已结束，但未收到 done 事件",{stream:!0,raw:U,durationMs:Math.round(performance.now()-u)})}d.addEventListener("submit",async r=>{r.preventDefault();const u=k.value.trim();if(!u){F("请输入测试消息",!0);return}const c={model:a("#testModel",e).value,protocol:h.value,system:x.value.trim(),message:u,stream:S.checked,...C.style.display!=="none"&&P.value?{contextLength:P.value}:{}};M(!0),g.disabled=!0,f="",m.className="result-box empty",m.textContent="等待网关返回…",y.innerHTML=T("请求中…","brand"),D.style.display="none",W.disabled=!0;try{await te(c)}catch($){H(String($?.message||$))}finally{M(!1),g.disabled=!1}}),[k,x].forEach(r=>r.addEventListener("keydown",u=>{(u.ctrlKey||u.metaKey)&&u.key==="Enter"&&(u.preventDefault(),d.requestSubmit())})),g.addEventListener("click",()=>{B(),F("已清空结果")}),W.addEventListener("click",()=>{f&&me(f)})}async function ca(e){const t=await _("/risk?limit=100");let s=[];try{const g=await _("/accounts");s=g.accounts||[],L.routing=g.routing||L.routing,L.routeSummary=g.routeSummary||L.routeSummary}catch{s=[]}const n=t.policy||{},o=t.accountLabels||{},p=Object.values(t.blocks||{}),d=t.channels||[],k=t.events||[],x=t.summary||{},S=g=>g==null?"—":Number(g)>=1024?(Number(g)/1024).toFixed(1)+" KB":Number(g)+" B",h=d[0]||null,v=`<div class="alert ${Number(x.activeChannelBlocks||0)+Number(x.activeRouteBlocks||0)+Number(x.activeAccountBlocks||0)>0?"danger":"ok"}" style="margin-bottom:12px">
      风控策略 <b>${n.enabled!==!1?"已启用":"已关闭"}</b> ·
      通道冷却 <b>${Number(x.activeChannelBlocks||0)}</b> · 线路冷却 <b>${Number(x.activeRouteBlocks||0)}</b> · 账号级冷却/挂起 <b>${Number(x.activeAccountBlocks||0)}</b> ·
      人工验证挂起 <b>${Number(x.manualVerifications||0)}</b>
      ${h?` · 最近通道 <b>${i(h.channel)}</b>（${i(h.lastOutcome||"—")}${h.lastCode!=null?" / "+i(String(h.lastCode)):""}）`:""}
    </div>`,C=d.length?d.map(g=>{const f=g.block,M=f?.active,B=M?`<span class="badge danger">冷却 ${i(ne(f.remainingMs))}</span>`:'<span class="badge ok">正常</span>';return`<tr>
        <td><b>${i(g.channel)}</b><div class="muted small mono">${i(g.endpoint)} · ${i(g.transport)}</div></td>
        <td>${B}</td>
        <td>${g.successes}</td>
        <td style="color:${g.failures?"var(--danger)":"inherit"}">${g.failures}</td>
        <td>${g.rateLimited}</td>
        <td>${g.verifications}</td>
        <td>${i(ne(g.avgLatencyMs))}</td>
        <td>${i(S(g.avgResponseBytes))}</td>
        <td class="small">${i(g.lastEventAt?ee(g.lastEventAt):"—")}<div class="muted small">${i(g.lastOutcome||"—")}${g.lastCode!=null?" · "+i(String(g.lastCode)):""}${g.lastSubtype?" · "+i(g.lastSubtype):""}${g.lastVerifyScene?" · "+i(g.lastVerifyScene):""}</div></td>
        <td>${M?`<button class="btn sm" data-risk-clear="${i(f.key)}">清除冷却</button>`:"—"}</td>
      </tr>`}).join(""):'<tr><td colspan="10"><div class="empty">还没有风控事件记录。新请求会按通道写入延迟与响应字节遥测。</div></td></tr>',P={profile:"线路（账号+通道）",account:"账号",channel:"通道"},w=s.map(g=>{const f=vt(g.id),M=g.primary?'<span class="badge brand">主账号 · 兜底</span>':L.routing?.strategy==="balanced"&&f&&f.share!=null?`<span class="badge brand">备用 · 加权 ${f.share}%</span>`:'<span class="badge brand">备用</span>',B=g.accountBlock?' <span class="badge danger">账号级冷却/挂起</span>':"",T=g.accountBlock?.key?`<button class="btn sm" data-risk-clear="${i(g.accountBlock.key)}">清除冷却</button>`:"—";return(g.routes||[]).map(O=>{const H=ft(O),te=O.blocked&&O.block?.key?`<button class="btn sm" data-risk-clear="${i(O.block.key)}">清除冷却</button>`:"—";return`<tr>
          <td>${i(g.label)}<div class="muted small mono">${i(g.id)}</div>${M}${B}</td>
          <td>${i(O.label||O.profile)}</td>
          <td class="mono small">${i(O.channel||O.surface||"")}</td>
          <td><span class="badge ${H.cls}">${i(H.text)}</span></td>
          <td class="small">${g.stats?.requests?`请求 ${g.stats.requests}`:"暂无调用"}${g.stats?.lastUsedAt?" · "+i(ee(g.stats.lastUsedAt)):""}</td>
          <td>${te}${O.blocked&&g.accountBlock?.key?`<div class="muted small">账号：${T}</div>`:""}</td>
        </tr>`}).join("")}).join(""),l=p.length?p.map(g=>{const f=g.requiresManualVerification===!0,M=Number(g.blockedUntil)||0,B=f||M>Date.now(),T=f?"人工确认后恢复":B?ne(M-Date.now()):"已过期";return`<tr>
        <td class="mono small">${i(g.key)}</td>
        <td><span class="badge ${g.scope==="channel"?"warn":""}">${i(P[g.scope]||g.scope||"profile")}</span></td>
        <td><span class="badge ${f?"danger":B?"warn":""}">${f?"需人工验证":B?"冷却中":"已过期"}</span></td>
        <td class="small">${i(g.channel||"—")}</td>
        <td class="small">${i(g.accountId?o[g.accountId]||g.accountId:"—")}</td>
        <td class="small">${i(g.code??"—")}</td>
        <td>${i(T)}</td>
        <td class="small">${i(g.markedAt?ee(new Date(g.markedAt).toISOString()):"—")}</td>
        <td><button class="btn sm" data-risk-clear="${i(g.key)}">${f?"确认恢复":"清除"}</button></td>
      </tr>`}).join(""):'<tr><td colspan="9"><div class="empty">没有账号/通道冷却记录</div></td></tr>',m=20;let y=1;const D=g=>`<tr>
        <td class="small">${i(ee(g.at))}</td>
        <td class="small">${i(g.accountId?o[g.accountId]||g.accountId:"—")}</td>
        <td class="small">${i(g.channel||"—")}<div class="muted small mono">${i(g.endpoint||"")}</div></td>
        <td><span class="badge ${g.outcome==="success"?"ok":g.outcome==="verification"?"danger":"warn"}">${i(g.outcome||"—")}</span></td>
        <td class="small">${i(g.code??"—")}${g.httpStatus?" / HTTP "+i(String(g.httpStatus)):""}</td>
        <td class="small">${i(ne(g.latencyMs))}</td>
        <td class="small">${i(S(g.responseBytes))}</td>
        <td class="small">${i([g.subtype,g.verifyScene,g.decisionFrom].filter(Boolean).join(" · ")||"—")}</td>
      </tr>`;function N(){const g=Math.max(1,Math.ceil(k.length/m));y=Math.min(Math.max(1,y),g);const f=(y-1)*m,M=k.slice(f,f+m),B=a("#riskEventRows",e);if(!B)return;B.innerHTML=M.length?M.map(D).join(""):'<tr><td colspan="8"><div class="empty">没有事件</div></td></tr>';const T=a("#riskEventPager",e);T&&(T.style.display=k.length>m?"":"none");const O=a("#riskEventRange",e);O&&(O.textContent=k.length?`第 ${f+1}–${Math.min(f+m,k.length)} 条 / 共 ${k.length} 条`:"共 0 条");const H=a("#riskEventPageInfo",e);H&&(H.textContent=`第 ${y} / ${g} 页`);const te=a("#riskEventPrev",e),r=a("#riskEventNext",e);te&&(te.disabled=y<=1),r&&(r.disabled=y>=g)}const W=Object.entries(n.codeScopes||{}).map(([g,f])=>`"${g}": "${f}"`).join(`,
  `);e.innerHTML=`<div class="stack">
      ${v}
      <div class="card">
        <div class="card-head"><div><h2>通道状态与流量遥测（24h）</h2><div class="desc">710022004 等按「账号+通道线路」隔离冷却：只停失败线路，同账号其它平台通道与其它账号继续可用，不整号/整池冷却；延迟极短且响应字节很小的失败会记入事件表，用来识别「秒拒不费流量」。</div></div><div class="row"><button class="btn sm danger" id="riskClearChannels">清除全部通道冷却</button><button class="btn sm" id="riskRefresh">${I("refresh","sm")}刷新</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>通道 / 接口</th><th>状态</th><th>成功</th><th>失败</th><th>限流</th><th>验证</th><th>平均耗时</th><th>平均字节</th><th>最近事件</th><th>操作</th></tr></thead><tbody>${C}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>账号线路池（实时分流与冷却状态）</h2><div class="desc">逐账号逐线路展示角色、通道与冷却 / 人工验证挂起状态；活跃线路冷却可直接清除，清除后下一次请求重新参与派发。</div></div></div>
        <div class="table-wrap"><table class="pool-route-table"><thead><tr><th>账号</th><th>线路</th><th>通道</th><th>状态</th><th>最近使用 / 请求</th><th>操作</th></tr></thead><tbody>${w||'<tr><td colspan="6"><div class="empty">暂无账号线路</div></td></tr>'}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>冷却 / 挂起记录</h2><div class="desc">通道键 <span class="mono">channel:场景</span>；线路键 <span class="mono">账号ID:profile</span>；账号键 <span class="mono">账号ID:*</span>；数据持久化在 SQLite：${i("~/.config/doubao-cloud-dispatch/risk-ledger.sqlite3")}</div></div></div>
        <div class="table-wrap"><table><thead><tr><th>条目</th><th>作用域</th><th>状态</th><th>通道</th><th>账号</th><th>错误码</th><th>剩余</th><th>标记时间</th><th>操作</th></tr></thead><tbody>${l}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>动态风控策略</h2><div class="desc">所有参数存在 SQLite 的 risk_policies 表，保存后下一次请求立即生效，无需改代码或重启</div></div></div>
        <form id="riskPolicyForm" class="stack" novalidate>
          <label class="chip-check"><input id="riskEnabled" type="checkbox" ${n.enabled!==!1?"checked":""}> 启用风控记录与通道冷却</label>
          <div class="form-grid">
            <div class="field"><label for="riskWindow">共享失败关联窗口（ms）</label><input id="riskWindow" type="number" min="1000" max="3600000" value="${i(n.correlationWindowMs)}"><div class="help">窗口内不同账号同码/同通道失败达到阈值，自动升级通道冷却并撤销误伤的账号冷却</div></div>
            <div class="field"><label for="riskThreshold">共享失败账号阈值</label><input id="riskThreshold" type="number" min="1" max="100" value="${i(n.sharedFailureThreshold)}"></div>
            <div class="field"><label for="riskAccBase">账号冷却基准（ms）</label><input id="riskAccBase" type="number" min="1000" max="86400000" value="${i(n.accountCooldownBaseMs)}"></div>
            <div class="field"><label for="riskAccMax">账号冷却上限（ms）</label><input id="riskAccMax" type="number" min="1000" max="86400000" value="${i(n.accountCooldownMaxMs)}"></div>
            <div class="field"><label for="riskChBase">通道冷却基准（ms）</label><input id="riskChBase" type="number" min="1000" max="86400000" value="${i(n.channelCooldownBaseMs)}"></div>
            <div class="field"><label for="riskChMax">通道冷却上限（ms）</label><input id="riskChMax" type="number" min="1000" max="86400000" value="${i(n.channelCooldownMaxMs)}"></div>
            <div class="field"><label for="riskMult">连续命中倍率</label><input id="riskMult" type="number" min="1" max="10" step="1" value="${i(n.cooldownMultiplier)}"></div>
            <div class="field"><label for="riskRetention">事件保留天数</label><input id="riskRetention" type="number" min="1" max="365" value="${i(n.eventRetentionDays)}"></div>
            <div class="field"><label for="riskMaxConc">每通道最大并发</label><input id="riskMaxConc" type="number" min="1" max="100" value="${i(n.maxConcurrentPerChannel)}"><div class="help">跨账号共享的通道闸门，建议 1；防止同一出口并发打多个账号触发场景级风控</div></div>
            <div class="field"><label for="riskMinGap">每通道最小请求间隔（ms）</label><input id="riskMinGap" type="number" min="0" max="600000" value="${i(n.channelMinIntervalMs)}"></div>
          </div>
          <div class="field"><label for="riskScopes">错误码作用域映射（JSON）</label><textarea id="riskScopes" spellcheck="false">{
  ${i(W)}
}</textarea><div class="help">profile=账号+通道线路独立冷却（推荐，不整号冷却）；channel=按通道冷却；account=按账号冷却；off=不冷却但仍记录事件</div></div>
          <div class="row"><button class="btn primary" type="submit">保存动态策略</button><span class="muted small">保存后立即生效</span></div>
        </form>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>最近事件（100 条）</h2><div class="desc">包含成功、限流、验证及延迟/响应字节；用来动态验证秒拒与共享风控时段</div></div><div class="row" id="riskEventPager" style="gap:6px"><span class="muted small" id="riskEventRange"></span><button class="btn sm" type="button" id="riskEventPrev">上一页</button><span class="muted small" id="riskEventPageInfo"></span><button class="btn sm" type="button" id="riskEventNext">下一页</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>时间</th><th>账号</th><th>通道</th><th>结果</th><th>错误码</th><th>延迟</th><th>响应字节</th><th>验证信息</th></tr></thead><tbody id="riskEventRows"></tbody></table></div>
      </div>
    </div>`,N(),a("#riskEventPrev").addEventListener("click",()=>{y-=1,N()}),a("#riskEventNext").addEventListener("click",()=>{y+=1,N()}),a("#riskRefresh").addEventListener("click",()=>Z("risk")),a("#riskClearChannels").addEventListener("click",async()=>{if(await ue({title:"清除全部通道冷却",message:"确认清除全部通道冷却记录？仅清除本地记录。",confirmText:"清除",danger:!0}))try{const f=await _("/risk/clear",{method:"POST",body:{scope:"channel"}});F("已清除 "+(f.cleared||0)+" 条通道冷却"),await Z("risk")}catch(f){X(f)}}),e.onclick=async g=>{const f=g.target.closest("[data-risk-clear]");if(f){f.disabled=!0;try{await _("/risk/clear",{method:"POST",body:{key:f.dataset.riskClear}}),F("已清除该条记录"),await Z("risk")}catch(M){X(M),f.disabled=!1}}},a("#riskPolicyForm").addEventListener("submit",async g=>{g.preventDefault();let f;try{f=JSON.parse(a("#riskScopes").value||"{}")}catch{F("错误码作用域必须是合法 JSON",!0);return}const M={policy:{enabled:a("#riskEnabled").checked,correlationWindowMs:Number(a("#riskWindow").value),sharedFailureThreshold:Number(a("#riskThreshold").value),accountCooldownBaseMs:Number(a("#riskAccBase").value),accountCooldownMaxMs:Number(a("#riskAccMax").value),channelCooldownBaseMs:Number(a("#riskChBase").value),channelCooldownMaxMs:Number(a("#riskChMax").value),cooldownMultiplier:Number(a("#riskMult").value),eventRetentionDays:Number(a("#riskRetention").value),maxConcurrentPerChannel:Number(a("#riskMaxConc").value),channelMinIntervalMs:Number(a("#riskMinGap").value),codeScopes:f}};try{await _("/risk/policy",{method:"PUT",body:M}),F("风控策略已保存并立即生效"),await Z("risk")}catch(B){X(B)}})}async function da(e){const t=await _("/status");L.status=t;const s=Object.entries(t.stats||{}),n=L.accounts.length?L.accounts:(await _("/accounts")).accounts||[];L.accounts=n;const o=Object.fromEntries(n.map(w=>[w.id,w.label])),p=t.accountSummary||{},d=t.routeSummary||{},k=Number(d.usableRoutes??0),x=Number(d.totalRoutes??0),S=Number(d.blockedRoutes??0),h=`<div class="alert ${Number(p.usable)>0?"ok":"danger"}" style="margin-bottom:12px">当前可用账号 <b>${i(String(p.usable??0))}</b> / 启用 <b>${i(String(p.enabled??0))}</b> · 待人工验证 <b>${i(String(p.manualVerification??0))}</b> · 限流冷却 <b>${i(String(p.coolingDown??0))}</b> · 可用线路 <b>${k}/${x}</b> · 线路冷却 <b>${S}</b>${Number(p.allUnavailable)?" · 全部账号不可用，请先确认上游状态后再到后台手动恢复":""}</div>`,v=s.length?s.map(([w,l])=>`<tr><td>${i(o[w]||w)}<div class="muted small mono">${i(w)}</div></td><td>${l.requests}</td><td style="color:var(--ok)">${l.successes}</td><td style="color:${l.failures?"var(--danger)":"inherit"}">${l.failures}</td><td>${i(ne(l.lastDurationMs))}</td><td class="small">${i(ee(l.lastUsedAt))}</td><td class="small">${i(l.lastError||"—")}</td></tr>`).join(""):'<tr><td colspan="7"><div class="empty">暂无账号调用统计</div></td></tr>',C=(t.cooldowns||[]).length?t.cooldowns.map(w=>{const l=he(w),m=l?"需人工验证":w.active?"限流冷却":"已过期",y=[w.subtype?"subtype="+w.subtype:"",w.verifyScene?"scene="+w.verifyScene:"",w.reason||""].filter(Boolean).join(" · ")||"—";return`<tr><td class="mono small">${i(w.key)}</td><td><span class="badge ${l?"danger":w.active?"warn":""}">${m}</span></td><td class="small" title="${i(w.markedAt||"")}">${i(w.markedAt?ee(w.markedAt):"—")}</td><td class="small" title="${i(w.blockedUntil||"")}">${i(l?"人工确认后恢复":w.blockedUntil?ee(w.blockedUntil):"—")}</td><td>${i(l?"—":ne(w.remainingMs))}</td><td class="small">${i(w.code??"—")}</td><td class="small">${i(y)}</td><td><button class="btn sm" data-clear="${i(w.key)}">${l?"恢复账号":"清除"}</button></td></tr>`}).join(""):'<tr><td colspan="8"><div class="empty">没有冷却记录</div></td></tr>',P=ee(new Date().toISOString());e.innerHTML=`
      <div class="stack">
        ${h}
        <div class="card">
          <div class="card-head"><div><h2>账号调用统计</h2><div class="desc">按账号汇总请求、成功/失败次数与最近错误 · 页面读取时间 ${i(P)}</div></div><button class="btn sm" id="statusRefresh">${I("refresh","sm")}刷新</button></div>
          <div class="table-wrap"><table><thead><tr><th>账号</th><th>请求</th><th>成功</th><th>失败</th><th>上次耗时</th><th>上次使用</th><th>最近错误</th></tr></thead><tbody>${v}</tbody></table></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>通道冷却 / 验证记录</h2><div class="desc">通道条目按 <span class="mono">channel:场景</span> 记录共享风控，线路条目按 <span class="mono">账号ID:profile</span> 记录单号+通道线路冷却，账号条目按 <span class="mono">账号ID:*</span> 记录单号限流/验证；参数与事件在「风控中心」动态维护，清理不会影响正在进行的请求</div></div><button class="btn sm danger" id="clearAllCd">全部清除</button></div>
          <div class="table-wrap"><table><thead><tr><th>条目</th><th>状态</th><th>标记时间</th><th>冷却至</th><th>剩余</th><th>错误码</th><th>原因</th><th>操作</th></tr></thead><tbody>${C}</tbody></table></div>
        </div>
      </div>`,a("#statusRefresh").addEventListener("click",()=>Z("status")),a("#clearAllCd").addEventListener("click",async()=>{if(await ue({title:"清除全部冷却/挂起记录",message:"确认清除全部冷却/挂起记录？仅清除本地记录。",confirmText:"清除",danger:!0}))try{const l=await _("/status/clear-cooldowns",{method:"POST",body:{all:!0}});F("已清除 "+(l.cleared||[]).length+" 条冷却"),await Z("status")}catch(l){X(l)}}),e.onclick=async w=>{const l=w.target.closest("[data-clear]");if(l){l.disabled=!0;try{await _("/status/clear-cooldowns",{method:"POST",body:{key:l.dataset.clear}}),F("已清除该条记录"),await Z("status")}catch(m){X(m),l.disabled=!1}}}}(function(){const t={explicit:"显式覆盖",env:"环境变量","hot-update":"客户端热更新",bundled:"安装包内置",identity:"账号身份",fallback:"静态基线"};function s(r){return String(r??"").replace(/[&<>"']/g,u=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[u])}function n(r){return!Array.isArray(r)||r.length===0?'<tr><td colspan="7"><div class="empty">暂无桌面适配器信息（服务端可能尚未更新到包含本面板的版本）。</div></td></tr>':r.map(u=>{const c=u.effective||{},$=u.verification==="live-verified"||u.verification==="live-verified-baseline"?`<span class="badge ok">${u.verification==="live-verified"?"实机验证通过":"基线实机验证"}</span>`:u.verification==="resource-inspected"?'<span class="badge warn">资源已核对 · 待实机验收</span>':s(u.verification||"未验证");return`<tr>
        <td><b>${s(u.label||u.surface)}</b><div class="help mono">${s(u.surface)}</div></td>
        <td><span class="mono">${s(u.profile||"—")}</span></td>
        <td><span class="mono">${s(u.channel||"—")}</span><div class="help mono">${s(u.transport||"")}</div></td>
        <td><span class="mono">${s(u.endpoint||"—")}</span></td>
        <td><span class="mono">pc ${s(c.pcVersion||"—")}</span><div class="help mono">runtime ${s(c.runtimeVersion||"—")} · chromium ${s(c.chromiumVersion||"—")}</div></td>
        <td>${s(t[c.runtimeSource]||c.runtimeSource||"—")}<div class="help mono">${s(c.channel||u.baseline?.channel||"")}</div></td>
        <td>${$}</td>
      </tr>`}).join("")}function o(r){const u=document.createElement("div");return u.className="card desktop-adapters-panel",u.dataset.desktopAdaptersPanel="1",u.style.marginTop="16px",u.innerHTML=`
      <div class="card-head"><div><h2>桌面客户端适配器</h2><div class="desc">Windows / Mac 官方客户端按账号绑定的登录端（surface）自动选择通道、协议与动态版本画像；仅新增/升级版本元数据时无需改业务代码。未绑定身份的传统 desktop profile 仍走 <span class="mono">desktop:work</span>。</div></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>平台 / 登录端</th><th>profile</th><th>通道 / transport</th><th>普通聊天接口</th><th>生效版本画像</th><th>来源 / channel</th><th>校验状态</th></tr></thead>
        <tbody>${n(r)}</tbody>
      </table></div>
      <div class="help" style="margin-top:10px">版本画像按端隔离：Mac 优先读取本机 <span class="mono">Doubao 2.app/Contents/Resources/manifest.json</span> 并叠加 hot_fix / gecko / 内置 local_webcontents；Windows 读取 <span class="mono">app/manifest.json</span> 与 local_webcontents / gecko 资源。通用旧文件 <span class="mono">samantha-hotupdate.json</span> 仅兼容 Mac，避免跨端串用。</div>`,u}function p(r,u){const c=Array.isArray(r?.surfaces)?r.surfaces:[],$=new Map(Object.entries(u?.surfaces||{}).map(([b,E])=>[b,E]));return c.length?c.map(b=>{const E=$.get(b.surface)||{},R=b.drift?.isDrifted?`<div class="help mono" style="color:#b45309">drift: ${s((b.drift.fields||[]).map(Y=>Y.field).join(", "))}</div>`:"",U=b.compatibility==="verified"?'<span class="badge ok">已验证</span>':b.compatibility==="candidate_unverified"?'<span class="badge warn">待验证 / 有差异</span>':'<span class="badge">仅基线</span>',V=b.surface==="mac-client"||b.surface==="windows-client"?`runtime ${s(b.runtimeVersion||"—")} <span class="help mono">${s(b.runtimeSource||"")}</span>`:`signer ${s(b.signerProfile||"—")} <span class="help mono">@${s(b.signerVersion||"—")}</span>`,G=E.candidateVersion?`<span class="mono">${s(E.candidateVersion)}</span>`:"—",A=E.activeAccounts!=null?String(E.activeAccounts):"—",J=E.adaptationDuration||(E.adaptationDurationMs!=null?`${E.adaptationDurationMs}ms`:"—"),K=E.recentEvents&&E.recentEvents[0],z=K?`<div class="help mono">${s(K.type)} ${s(K.at?K.at.slice(11,16):"")}</div>`:"";return`<tr>
        <td><b>${s(b.label||b.surface)}</b><div class="help mono">${s(b.surface)}</div></td>
        <td><span class="mono">${s(b.appVersion||"—")}</span>${b.versionCode?`<div class="help mono">code ${s(b.versionCode)}</div>`:""}</td>
        <td>${G}</td>
        <td>${V}</td>
        <td>${A}</td>
        <td><span class="mono">${s(J)}</span></td>
        <td><span class="mono">${s(b.protocol?.endpoint||"—")}</span><div class="help mono">${s(b.protocol?.signing||"")}</div></td>
        <td><span class="mono">${s(b.verification||"—")}</span><div class="help mono">${s(b.verifiedAt?`verified ${b.verifiedAt}`:b.lastVerifiedVersion?`last verified ${b.lastVerifiedVersion}`:"")}</div>${z}${R}</td>
        <td>${U}</td>
      </tr>`}).join(""):'<tr><td colspan="9"><div class="empty">暂无跨端版本画像（服务端可能尚未升级到包含版本态势的版本）。</div></td></tr>'}function d(r,u){const c=document.createElement("div");c.className="card client-versions-panel",c.dataset.clientVersionsPanel="1",c.style.marginTop="16px";const $=r?.summary||{};return c.innerHTML=`
      <div class="card-head"><div><h2>跨端版本态势</h2><div class="desc">iOS / Android / Windows / macOS 统一版本画像（schema <span class="mono">dcd.client-version/v1</span>）；仅展示公开版本元数据，不包含 Cookie、device_id 或本机路径。当前共 ${s($.total??0)} 端，已探测 ${s($.detected??0)} 端，已验证 ${s($.verified??0)} 端，待验证 ${s($.candidateUnverified??0)} 端，漂移 ${s($.drifted??0)} 端。</div></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>平台</th><th>客户端版本</th><th>待验证版本</th><th>runtime / 签名</th><th>活跃账号</th><th>适配耗时</th><th>协议入口</th><th>验证等级 / 最近事件</th><th>兼容状态</th></tr></thead>
        <tbody>${p(r,u)}</tbody>
      </table></div>
      <div class="help" style="margin-top:10px">新版本会出现 <span class="mono">candidate_unverified</span> 并列出漂移字段；完成真机线上验收后才升级为 <span class="mono">verified</span>。待验证版本、活跃账号数与首次发现→已验证耗时来自本地版本历史。命令行：<span class="mono">npm run versions:status</span>、<span class="mono">npm run versions:history</span>、<span class="mono">npm run check:version -- --client-only</span>。</div>`,c}const k={"mac-client":"macOS","windows-client":"Windows",android:"Android",ios:"iOS"};function x(r){return String(r?.message||r||"操作失败")}async function S(r,u={}){const c=await fetch(r,{credentials:"same-origin",...u});let $=null;try{$=await c.json()}catch{$=null}if(!c.ok){const b=$?.error?.message||`HTTP ${c.status}`;throw new Error(b)}return $||{}}function h(r){return r==="supported"?'<span class="badge ok">supported</span>':r==="deprecated"?'<span class="badge warn">deprecated</span>':`<span class="badge" style="color:#b91c1c;border-color:#fca5a5">${s(r||"blocked")}</span>`}function v(r,u){for(const c of r?.surfaces||[]){const $=(c.packs||[]).find(b=>b.id===u);if($)return{surface:c,pack:$}}return null}function C(r){return r==="builtin"?'<span class="badge">内置基线</span>':r==="file"?'<span class="badge brand">外部文件</span>':`<span class="badge">${s(r||"—")}</span>`}function P(r){const u=[];r.runtimeVersion&&u.push(`<span class="cp-cell-main mono">runtime ${s(r.runtimeVersion)}</span>`),(r.signerProfile||r.signerVersion)&&u.push(`<span class="${r.runtimeVersion?"cp-cell-sub":"cp-cell-main"} mono">signer ${s(r.signerProfile||"—")}${r.signerVersion?`@${s(r.signerVersion)}`:""}</span>`);const c=[r.chromiumVersion?`Chromium ${r.chromiumVersion}`:"",r.channel||""].filter(Boolean).join(" · ");return c&&u.push(`<span class="cp-cell-sub mono">${s(c)}</span>`),u.length?u.join(""):'<span class="muted">—</span>'}function w(r){const u=r.protocol||{};return!u.endpoint&&!u.transport&&!u.profile?'<span class="muted">—</span>':`<span class="cp-cell-main mono">${s(u.endpoint||"—")}</span><span class="cp-cell-sub mono">${s([u.profile,u.transport,u.signing].filter(Boolean).join(" · "))}</span>`}function l(r){const u=Object.entries(r.capabilities&&typeof r.capabilities=="object"?r.capabilities:{});return u.length?`<div class="cp-cap-list">${u.map(([c,$])=>{let b="cp-cap",E=c;if($===!0)E=c;else if($===!1)b+=" off",E=c;else if($&&typeof $=="object"){const R=$.supported===!1||$.enabled===!1,U=Array.isArray($.options)?$.options.map(V=>typeof V=="string"?V:V&&(V.key||V.id||V.value)||"").filter(Boolean):[];R&&(b+=" off"),E=`${c}${U.length?` · ${U.join(" / ")}`:""}`}else E=`${c} = ${String($)}`;return`<span class="${b}" title="${s(E)}">${s(E)}</span>`}).join("")}</div>`:'<span class="muted">—</span>'}function m(r,u=8){const c=r.fingerprint||{},$=r.protocol||{},b=(R,U)=>`<dt>${s(R)}</dt><dd>${U===""||U==null?'<span class="muted">—</span>':`<span class="mono">${s(U)}</span>`}</dd>`,E=R=>JSON.stringify(R??{},null,2);return`<tr class="cp-detail-row" data-pack-detail="${s(r.id)}" hidden>
      <td colspan="${u}">
        <div class="cp-detail-panel">
          <div class="cp-detail-head">
            <div><b class="mono">${s(r.id)}</b> <span class="muted small">${s(r.label||"")}</span></div>
            <div class="cp-detail-tags">${h(r.state)}${C(r.source)}${r.stateReason?`<span class="badge warn">${s(r.stateReason)}</span>`:""}</div>
          </div>
          <div class="cp-detail-grid">
            <section><h4>版本与文件</h4><dl class="cp-kv">
              ${b("appVersion",r.appVersion)}
              ${b("build",r.build)}
              ${b("versionCode",r.versionCode)}
              ${b("packageName",r.packageName)}
              ${b("runtimeVersion",r.runtimeVersion)}
              ${b("chromiumVersion",r.chromiumVersion)}
              ${b("channel",r.channel)}
              ${b("sourceRef",r.sourceRef)}
            </dl></section>
            <section><h4>协议与签名</h4><dl class="cp-kv">
              ${b("signerProfile",r.signerProfile)}
              ${b("signerVersion",r.signerVersion)}
              ${b("protocol.profile",$.profile)}
              ${b("protocol.endpoint",$.endpoint)}
              ${b("protocol.transport",$.transport)}
              ${b("protocol.signing",$.signing)}
            </dl></section>
            <section><h4>校验信息</h4><dl class="cp-kv">
              ${b("verification",r.verification)}
              ${b("verifiedAt",r.verifiedAt)}
              ${b("lastVerifiedVersion",r.lastVerifiedVersion)}
              ${b("lastVerifiedAt",r.lastVerifiedAt)}
              ${b("stateReason",r.stateReason)}
            </dl></section>
            <section><h4>公开指纹</h4><dl class="cp-kv">
              ${b("fingerprint",r.fingerprintId||c.id||"")}
              ${b("algorithm",c.algorithm||"")}
            </dl></section>
          </div>
          <div class="cp-detail-json">
            <section><h4>capabilities</h4><pre class="cp-pre">${s(E(r.capabilities))}</pre></section>
            <section><h4>requires</h4><pre class="cp-pre">${s(E(r.requires))}</pre></section>
          </div>
          <details class="cp-detail-fold">
            <summary>userAgent · 指纹组件 · 完整 JSON</summary>
            <div class="cp-detail-fold-body">
              <div class="cp-kv-label">userAgent</div>
              <pre class="cp-pre">${s(r.userAgent||"—")}</pre>
              <div class="cp-kv-label">fingerprint.components</div>
              <pre class="cp-pre">${s(E(c.components||{}))}</pre>
              <div class="cp-kv-label">完整 pack JSON</div>
              <pre class="cp-pre">${s(E(r))}</pre>
            </div>
          </details>
        </div>
      </td>
    </tr>`}function y(r){const u=Array.isArray(r?.surfaces)?r.surfaces:[];return u.length?u.map(c=>{const $=c.activeFingerprint||{},b=[...Array.isArray(c.packs)?c.packs:[]].sort((A,J)=>String(J.appVersion||"").localeCompare(String(A.appVersion||""),void 0,{numeric:!0})),E=b.map(A=>{const J=A.id===c.activePackId,K=c.canary&&c.canary.packId===A.id?c.canary:null,z=A.source==="file",Y=[`<button class="btn-link" type="button" data-pack-action="detail" data-pack-id="${s(A.id)}">查看详情</button>`,A.state==="supported"&&!J?`<button class="btn sm soft" type="button" data-pack-action="activate" data-pack-id="${s(A.id)}" data-surface="${s(c.surface)}">设为当前</button>`:"",A.state==="supported"&&!J?`<button class="btn sm" type="button" data-pack-action="canary" data-pack-id="${s(A.id)}" data-surface="${s(c.surface)}">灰度</button>`:"",z?`<button class="btn sm" type="button" data-pack-action="edit" data-pack-id="${s(A.id)}">编辑</button>`:"",z?`<button class="btn sm danger" type="button" data-pack-action="delete" data-pack-id="${s(A.id)}">删除</button>`:""].filter(Boolean).join("");return`<tr class="${J?"cp-row-active":""}" data-pack-row="${s(A.id)}">
          <td>
            <div class="cp-ver"><span class="cp-ver-num mono">${s(A.appVersion)}</span>${J?'<span class="badge brand">当前</span>':""}${K?`<span class="badge">灰度 ${s(K.percent)}%</span>`:""}</div>
            <div class="cp-cell-sub">${s(A.label||A.id)}</div>
          </td>
          <td>${h(A.state)}${A.stateReason?`<div class="cp-cell-sub">${s(A.stateReason)}</div>`:""}</td>
          <td>${C(A.source)}</td>
          <td>${P(A)}</td>
          <td>${w(A)}</td>
          <td>${l(A)}</td>
          <td><span class="mono cp-fp">${s(A.fingerprintId||A.fingerprint&&A.fingerprint.id||"")}</span></td>
          <td><div class="cp-actions">${Y}</div></td>
        </tr>${m(A)}`}).join(""),R=c.activeSource==="fallback"?`<span class="cp-note cp-note-warn">active 指针 ${s(c.activeRequestedPackId||"—")} 不可用（${s(c.activeFallbackReason||"fallback")}），已回退到 ${s(c.activePackId||"—")}</span>`:c.activeSource==="active"?'<span class="cp-note">当前来源：active.json 指针</span>':'<span class="cp-note">当前来源：内置基线（未设置 active 指针）</span>',U=c.canary?`<span class="cp-note cp-note-info">灰度：${s(c.canary.packId)} · ${s(c.canary.percent)}%${c.canary.eligible?"":"（目标不可用，自动忽略）"}</span>`:"",V=Array.isArray(c.rollbackHistory)?c.rollbackHistory:[],G=V.length?V.slice(0,10).map((A,J)=>{const K=b.find(re=>re.id===A.id),Y=`${J===0?"上一版":`#${J+1}`} · ${A.id}${A.state?` · ${A.state}`:""}`;return K?`<button class="cp-chip cp-chip-btn" type="button" data-pack-action="focus" data-pack-id="${s(A.id)}" title="展开该历史版本详情">${s(Y)}</button>`:`<span class="cp-chip cp-chip-missing">${s(Y)}${A.state==="missing"?"（文件已删除）":""}</span>`}).join(""):'<span class="cp-note">暂无切换记录</span>';return`<section class="cp-surface" data-pack-surface="${s(c.surface)}">
        <div class="cp-surface-head">
          <div class="cp-surface-title">
            <span class="cp-surface-badge">${s(c.platform||c.surface)}</span>
            <div>
              <div class="cp-surface-name">${s(c.label||c.surface)}<span class="cp-surface-code mono">${s(c.surface)}</span></div>
              <div class="cp-surface-meta">
                <span>当前 <b class="mono">${s(c.activePackId||"—")}</b></span>
                <span>·</span>
                <span>指纹 <b class="mono">${s($.id||"—")}</b></span>
                <span>·</span>
                <span>${b.length} 个版本</span>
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
            <tbody>${E||'<tr><td colspan="8"><div class="empty">该端暂无画像包。</div></td></tr>'}</tbody>
          </table>
        </div>
      </section>`}).join(""):'<div class="empty">暂无客户端画像包目录。</div>'}function D(r){const c=(Array.isArray(r?.surfaces)&&r.surfaces.length?r.surfaces:Object.keys(k).map(b=>({surface:b,label:k[b]}))).map(b=>`<option value="${s(b.surface)}">${s(b.label||k[b.surface]||b.surface)} (${s(b.surface)})</option>`).join(""),$=(b,E,R="")=>`<label class="cp-field"><span>${s(E)}</span><input type="text" name="${s(b)}" ${R}></label>`;return`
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
            ${$("appVersion","版本号（如 2.42.13）",'required placeholder="2.42.13"')}
            <label class="cp-field"><span>状态</span><select name="state"><option value="supported">supported</option><option value="deprecated">deprecated</option><option value="blocked">blocked</option></select></label>
            ${$("label","显示名")}
            ${$("stateReason","状态原因（blocked/deprecated 时填写）")}
          </div>
          <div class="cp-form-section">版本与文件</div>
          <div class="cp-form-grid">
            ${$("build","build")}
            ${$("versionCode","versionCode")}
            ${$("packageName","packageName")}
            ${$("runtimeVersion","runtimeVersion")}
            ${$("chromiumVersion","chromiumVersion")}
            ${$("channel","channel")}
            ${$("signerProfile","signerProfile")}
            ${$("signerVersion","signerVersion")}
          </div>
          <div class="cp-form-section">校验信息</div>
          <div class="cp-form-grid">
            ${$("verification","verification（如 live-verified）")}
            ${$("verifiedAt","verifiedAt")}
            ${$("lastVerifiedVersion","lastVerifiedVersion")}
            ${$("lastVerifiedAt","lastVerifiedAt")}
          </div>
          <div class="cp-form-section">协议</div>
          <div class="cp-form-grid">
            ${$("protocol.profile","protocol.profile")}
            ${$("protocol.endpoint","protocol.endpoint")}
            ${$("protocol.transport","protocol.transport")}
            ${$("protocol.signing","protocol.signing")}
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
      </div>`}function N(r,{mode:u,surface:c,pack:$,catalog:b}){const E=r.querySelector("[data-pack-form-wrap]"),R=r.querySelector("[data-pack-form]");if(!E||!R)return;const U=c||$?.surface||b?.surfaces?.[0]?.surface||"mac-client",V=(b?.surfaces||[]).find(K=>K.surface===U),G=$||(V?.packs||[]).find(K=>K.id===V.activePackId)||V?.packs?.[0]||{};R.reset(),R.elements.mode.value=u,R.elements.originalId.value=$?.id||"",R.elements.surface.value=G.surface||U,R.elements.surface.disabled=u==="edit",R.elements.appVersion.value=$?.appVersion||"",R.elements.appVersion.disabled=u==="edit",R.elements.state.value=G.state||"supported",R.elements.label.value=$?.label||(u==="create"?"":G.label||"");for(const K of["build","versionCode","packageName","runtimeVersion","chromiumVersion","channel","signerProfile","signerVersion","verification","verifiedAt","lastVerifiedVersion","lastVerifiedAt","stateReason","userAgent"])R.elements[K]&&(R.elements[K].value=G[K]||"");const A=G.protocol||{};for(const K of["profile","endpoint","transport","signing"])R.elements[`protocol.${K}`]&&(R.elements[`protocol.${K}`].value=A[K]||"");R.elements.capabilities.value=JSON.stringify(G.capabilities||{},null,2),R.elements.requires.value=JSON.stringify(G.requires||{},null,2),E.querySelector("[data-pack-form-title]").textContent=u==="edit"?`编辑版本画像：${$.id}`:"新增版本画像";const J=E.querySelector("[data-pack-form-msg]");J&&(J.textContent=""),E.hidden=!1,u==="create"&&(R.elements.appVersion.value="",R.elements.label.value="",R.elements.stateReason.value="",R.elements.appVersion.focus())}function W(r,u){const c=String(r.elements[u]?.value||"").trim();if(!c)return{};try{const $=JSON.parse(c);if(!$||typeof $!="object"||Array.isArray($))throw new Error("必须是 JSON 对象");return $}catch($){throw new Error(`${u} 不是合法 JSON 对象：${$?.message||$}`)}}function g(r){const u=c=>String(r.elements[c]?.value||"").trim();return{surface:u("surface"),appVersion:u("appVersion"),state:u("state"),label:u("label"),build:u("build"),versionCode:u("versionCode"),packageName:u("packageName"),runtimeVersion:u("runtimeVersion"),chromiumVersion:u("chromiumVersion"),channel:u("channel"),signerProfile:u("signerProfile"),signerVersion:u("signerVersion"),verification:u("verification"),verifiedAt:u("verifiedAt"),lastVerifiedVersion:u("lastVerifiedVersion"),lastVerifiedAt:u("lastVerifiedAt"),stateReason:u("stateReason"),userAgent:u("userAgent"),protocol:{profile:u("protocol.profile"),endpoint:u("protocol.endpoint"),transport:u("protocol.transport"),signing:u("protocol.signing")},capabilities:W(r,"capabilities"),requires:W(r,"requires")}}let f=null;function M(r){const u=document.createElement("div");u.className="card client-packs-panel",u.dataset.clientPacksPanel="1",u.style.marginTop="16px";const c=r?.summary||{},$=f;f=null,u.innerHTML=`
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
      <div data-pack-msg="1">${$?`<div class="alert ${$.type==="error"?"danger":"ok"}" style="margin-bottom:12px">${s($.text)}</div>`:""}</div>
      <div class="cp-surface-list">${y(r)}</div>
      ${D(r)}
      <div class="help" style="margin-top:12px">内置基线 pack 只读；外部 pack 位于配置目录，可直接编辑、设为当前、灰度、删除与回滚。版本表格每行可展开「查看详情」，包括版本字段、协议、校验、指纹组件、userAgent 与 capabilities/requires 完整 JSON。pack 只保存公开元数据，Cookie、device_id、iid、fp 等凭据仍由账号身份独立保存。</div>`;const b=(R,U)=>{const V=u.querySelector("[data-pack-msg]");V&&(V.innerHTML=`<div class="alert danger" style="margin-bottom:12px">${s(U)}</div>`)},E=(R,U)=>{if(!R)return;f=U?{type:"ok",text:U}:null;const V=M(R);u.isConnected&&u.replaceWith(V)};return u.addEventListener("click",async R=>{const U=R.target.closest("[data-pack-add]"),V=R.target.closest("[data-pack-action]");if(R.target.closest("[data-pack-form-cancel]")){const z=u.querySelector("[data-pack-form-wrap]");z&&(z.hidden=!0);return}if(U){N(u,{mode:"create",surface:U.dataset.surface||"",pack:null,catalog:r});return}if(!V)return;const A=V.dataset.packAction,J=V.dataset.packId||"",K=V.dataset.surface||"";if(A==="detail"||A==="focus"){const z=[...u.querySelectorAll("[data-pack-detail]")],Y=z.find(xe=>xe.dataset.packDetail===J);if(!Y){b("error",`未找到历史版本 ${J}（可能已删除）`);return}const re=A==="focus"||Y.hasAttribute("hidden");A==="focus"&&z.forEach(xe=>{xe!==Y&&xe.setAttribute("hidden","")}),re?Y.removeAttribute("hidden"):Y.setAttribute("hidden",""),A==="focus"&&Y.scrollIntoView&&Y.scrollIntoView({behavior:"smooth",block:"nearest"});return}if(A==="edit"){const z=v(r,J);if(!z){b("error",`未找到 pack：${J}`);return}N(u,{mode:"edit",surface:z.surface.surface,pack:{...z.pack,surface:z.surface.surface},catalog:r});return}V.disabled=!0;try{if(A==="delete"){if(!(window.__dcdConfirm?await window.__dcdConfirm({title:"删除外部画像包",message:`确认删除外部画像包 ${J}？删除后不可恢复，若它正被 active/灰度引用会自动回退。`,confirmText:"删除",danger:!0}):window.confirm(`确认删除外部画像包 ${J}？删除后不可恢复，若它正被 active/灰度引用会自动回退。`))){V.disabled=!1;return}const Y=await S(`/api/admin/client-packs/${encodeURIComponent(J)}${K?`?surface=${encodeURIComponent(K)}`:""}`,{method:"DELETE"});E(Y.catalog,`已删除 ${J}`)}else if(A==="activate"){const z=await S("/api/admin/client-packs/activate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({surface:K,packId:J})});E(z.catalog,`已切换当前版本为 ${J}`)}else if(A==="canary"){const z=window.__dcdPrompt?await window.__dcdPrompt({title:"设置灰度比例",label:"灰度百分比（0-100，0 表示清除）",value:"20",placeholder:"0-100",confirmText:"应用",maxLength:3}):window.prompt(`设置 ${J} 的灰度百分比（0-100，0 表示清除）`,"20");if(z===null){V.disabled=!1;return}const Y=Number(z);if(!Number.isFinite(Y)||Y<0||Y>100)throw new Error("灰度百分比必须是 0-100 的数字");const re=await S("/api/admin/client-packs/canary",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({surface:K,packId:J,percent:Y})});E(re.catalog,Y===0?`已清除 ${K} 灰度`:`已设置 ${J} 灰度 ${Math.round(Y)}%`)}else if(A==="rollback"){const z=await S("/api/admin/client-packs/rollback",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({surface:K})});E(z.catalog,`已回滚 ${K} 到 ${z.activePackId}`)}}catch(z){b("error",`${A} 失败：${x(z)}`),V.disabled=!1}}),u.addEventListener("submit",async R=>{const U=R.target.closest("[data-pack-form]");if(!U)return;R.preventDefault();const V=u.querySelector("[data-pack-form-msg]"),G=U.querySelector("[data-pack-submit]");try{const A=g(U);if(U.elements.mode.value==="edit"){const K=U.elements.originalId.value,z=await S(`/api/admin/client-packs/${encodeURIComponent(K)}`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(A)});E(z.catalog,`已更新 ${K}`)}else{const K=await S("/api/admin/client-packs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(A)});E(K.catalog,`已创建 ${K.pack?.id||A.appVersion}`)}}catch(A){V&&(V.textContent=`保存失败：${x(A)}`),G&&(G.disabled=!1)}}),u}let B=0,T=null;async function O(){const r=document.getElementById("content");if(!r)return;const u=r.querySelector("[data-version-center]");if(!u||u.querySelector("[data-desktop-adapters-panel]")||u.querySelector("[data-desktop-adapters-anchor]"))return;const c=document.createElement("div");c.dataset.desktopAdaptersAnchor="1",u.appendChild(c);try{!T&&Date.now()-B>1500&&(T=fetch("/api/admin/overview",{credentials:"same-origin"}).then(G=>G.ok?G.json():null).finally(()=>{T=null,B=Date.now()}));const $=await(T||fetch("/api/admin/overview",{credentials:"same-origin"}).then(G=>G.ok?G.json():null)),b=Array.isArray($?.desktopAdapters?.adapters)?$.desktopAdapters.adapters:[],E=o(b),R=d($?.clientVersions,$?.clientVersionTimeline),U=$?.clientVersionPacks||$?.clientVersions?.clientProfilePacks,V=M(U);c.isConnected&&u.contains(c)?c.replaceWith(E,R,V):c.remove()}catch{c.remove()}}const H=new MutationObserver(()=>{O()});function te(){const r=document.getElementById("content");r&&(H.observe(r,{childList:!0,subtree:!0}),O())}document.readyState==="loading"?document.addEventListener("DOMContentLoaded",te,{once:!0}):te()})();(function(){function t(l){return String(l??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[m])}function s(l){if(!l)return"—";const m=new Date(l);return Number.isNaN(m.getTime())?String(l):m.toLocaleString("zh-CN",{hour12:!1})}function n(l){return`<span class="badge ${l==="danger"?"danger":l==="warn"?"warn":"ok"}">${l==="danger"?"严重":l==="warn"?"警告":"提示"}</span>`}function o(l){const m=Array.isArray(l?.adapters)?l.adapters:[];return m.length?`<div class="table-wrap"><table>
      <thead><tr><th>平台</th><th>基线版本</th><th>当前清单</th><th>本机/客户端上报</th></tr></thead>
      <tbody>${m.map(y=>{const D=y.baseline||{},N=y.effective||{},W=y.localBuild||null,g=l?.clientReports?.[y.surface]||null,f=[];return W&&f.push(`本机 pc ${t(W.pcVersion||"—")} · runtime ${t(W.hotUpdateRuntimeVersion||W.bundledRuntimeVersion||"—")}`),g&&f.push(`上报 pc ${t(g.pcVersion||"—")} · runtime ${t(g.runtimeVersion||"—")} · ${t(s(g.reportedAt))}`),`<tr>
          <td><b>${t(y.label||y.surface)}</b><div class="help mono">${t(y.surface)}</div></td>
          <td class="mono">pc ${t(D.pcVersion||"—")}<div class="help mono">runtime ${t(D.runtimeVersion||"—")} · chromium ${t(D.chromiumVersion||"—")}</div></td>
          <td class="mono">pc ${t(N.pcVersion||"—")}<div class="help mono">runtime ${t(N.runtimeVersion||"—")} · chromium ${t(N.chromiumVersion||"—")}</div></td>
          <td>${f.length?f.map(M=>`<div class="help mono">${M}</div>`).join(""):'<span class="help">—</span>'}</td>
        </tr>`}).join("")}</tbody>
    </table></div>`:'<div class="empty">暂无桌面适配器版本快照。</div>'}function p(l){const m=l?.lastCheck||{},y=l?.snapshot||null,D=l?.config||{},N=y?.gateway||{},W=y?.accounts||{},g=Array.isArray(l?.drifts)?l.drifts:[],f=Array.isArray(l?.changes)?l.changes:[],M=Array.isArray(l?.alerts?.active)?l.alerts.active:[],B=Array.isArray(l?.alerts?.recent)?l.alerts.recent:[],T=M.length?M:B.slice(0,5),O=y?N.ok===!0?'<span class="badge ok">正常</span>':`<span class="badge danger">${t(N.status||"异常")}</span>`:'<span class="badge">未检查</span>';return`
      <div class="kv" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));display:grid;gap:10px;margin-bottom:12px">
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">上次检查</div>
          <div style="font-weight:600;margin-top:2px">${t(s(m.at))}</div>
          <div class="help mono">${t(m.reason||"—")} · 第 ${t(m.checkCount||0)} 次 · ${t(m.durationMs||0)}ms</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">巡检调度</div>
          <div style="font-weight:600;margin-top:2px">${l.running?"运行中":"未运行"} ${D.enabled===!1?"（已禁用）":""}</div>
          <div class="help mono">间隔 ${t(D.intervalSec)}s · 抖动 ${t(D.jitterSec)}s · 冷却 ${t(D.cooldownSec)}s</div>
          <div class="help mono">下次 ${t(s(l.nextCheckAt))}</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">网关健康 / 版本</div>
          <div style="font-weight:600;margin-top:2px">${O} <span class="mono">v${t(y?.gatewayVersion||"—")}</span></div>
          <div class="help mono">账号可用 ${t(W.usable??"—")}/${t(W.total??"—")} · 冷却 ${t(W.coolingDown??"—")} · 验证 ${t(W.manualVerification??"—")}</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">漂移 / 告警</div>
          <div style="font-weight:600;margin-top:2px">漂移 ${t(g.length)} · 活跃告警 ${t(M.length)}</div>
          <div class="help mono">最近告警 ${t(s(l?.alerts?.lastAlertAt))}</div>
        </div>
      </div>
      ${o(y)}
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">版本漂移</div>
        ${g.length?`<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${g.map(H=>`<li>${n(H.severity)} <span class="mono">${t(H.key)}</span> — ${t(H.message)}</li>`).join("")}</ul>`:'<div class="help">未发现版本漂移。</div>'}
      </div>
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">版本变化</div>
        ${f.length?`<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${f.map(H=>`<li><span class="mono">${t(H.key)}</span>: ${t(H.from??"—")} → ${t(H.to??"—")}</li>`).join("")}</ul>`:'<div class="help">本次检查未发现版本变化。</div>'}
      </div>
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">告警状态（相同告警冷却去重）</div>
        ${T.length?`<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${T.map(H=>`<li>${n(H.severity)} ${H.active?'<span class="badge warn">活跃</span>':'<span class="badge">已恢复</span>'} <span class="mono">${t(H.key)}</span> — ${t(H.message)} <span class="help">触发 ${t(H.alertCount||0)} 次 · 抑制 ${t(H.suppressedCount||0)} 次 · 上次 ${t(s(H.lastAlertedAt))}</span></li>`).join("")}</ul>`:'<div class="help">暂无告警记录。</div>'}
      </div>`}async function d(){const l=await fetch("/api/admin/version-monitor",{credentials:"same-origin"});if(!l.ok)throw new Error("HTTP "+l.status);return l.json()}function k(){const l=document.createElement("div");return l.className="card version-monitor-panel",l.dataset.versionMonitorPanel="1",l.style.marginTop="16px",l.innerHTML=`
      <div class="card-head">
        <div><h2>版本巡检</h2><div class="desc">网关进程内定时对比 Windows / Mac 清单、网关健康与账号池状态、客户端版本上报；相同告警按冷却时间去重。不依赖系统 cron。</div></div>
        <button class="btn sm" type="button" data-version-monitor-check="1">立即检查</button>
      </div>
      <div data-version-monitor-body="1"><div class="help">正在加载版本巡检状态…</div></div>`,l}async function x(l){const m=l.querySelector("[data-version-monitor-body]");try{const y=await d();m&&(m.innerHTML=p(y))}catch(y){m&&(m.innerHTML=`<div class="alert danger">版本巡检查询失败：${t(y?.message||y)}</div>`)}}async function S(l,m){l.disabled=!0,l.textContent="检查中…";try{const y=await fetch("/api/admin/version-monitor/check",{method:"POST",credentials:"same-origin"});if(!y.ok)throw new Error("HTTP "+y.status);await x(m)}catch(y){const D=m.querySelector("[data-version-monitor-body]");D&&(D.innerHTML=`<div class="alert danger">立即检查失败：${t(y?.message||y)}</div>`)}finally{l.disabled=!1,l.textContent="立即检查"}}let h=null,v=!1;async function C(){const l=document.getElementById("content");if(!l)return;const m=l.querySelector("[data-version-center]");if(!(!m||m.querySelector("[data-version-monitor-panel]"))&&!v){(!h||!h.isConnected)&&(h=document.createElement("div"),h.dataset.versionMonitorAnchor="1",m.appendChild(h)),v=!0;try{const y=k(),D=y.querySelector("[data-version-monitor-check]");if(D?.addEventListener("click",()=>S(D,y)),h.isConnected&&m.contains(h))h.replaceWith(y);else{v=!1;return}x(y)}finally{v=!1}}}const P=new MutationObserver(()=>{C()});function w(){const l=document.getElementById("content");l&&(P.observe(l,{childList:!0,subtree:!0}),C())}document.readyState==="loading"?document.addEventListener("DOMContentLoaded",w,{once:!0}):w()})();window.__dcdConfirm=ue;window.__dcdPrompt=it;function ke(){const e=String(location.hash||"").replace(/^#\/?/,"").split(/[?&]/)[0].replace(/\/+$/,"");return Object.prototype.hasOwnProperty.call(be,e)?e:""}function ra(e){const t="#/"+e;if(location.hash!==t)try{const s=location.pathname+location.search+t;!location.hash||!ke()?window.history.replaceState({tab:e},"",s):window.history.pushState({tab:e},"",s)}catch{location.hash=t}}function Te(){fe(),a("#themeMenu")?.classList.add("hidden"),a("#themeBtn")?.setAttribute("aria-expanded","false");const e=a("#commandDialog");e?.open&&e.close(),a("#appView").classList.add("hidden"),a("#loginView").classList.remove("hidden")}function gt(){a("#loginView").classList.add("hidden"),a("#appView").classList.remove("hidden")}function yt(e){ae("#nav [data-tab]").forEach(t=>{const s=t.dataset.tab===e;t.classList.toggle("active",s),s?t.setAttribute("aria-current","page"):t.removeAttribute("aria-current")})}async function de(e,t=!1){const s=Object.prototype.hasOwnProperty.call(be,e)?e:"overview",n=L.tab!==s;L.tab=s,ra(s),yt(s);const[o,p]=be[s]||be.overview;a("#pageTitle").textContent=o,a("#pageSub").textContent=p,document.title=`${o} · Doubao Cloud Dispatch`;const d=a("#content");if(d.innerHTML=Bt(s),n)try{window.scrollTo({top:0})}catch{}try{s==="overview"?await Kt(d):s==="versions"?Wt(d):s==="accounts"?await aa(d):s==="keys"?await na(d):s==="config"?await ia(d):s==="models"?await oa(d,t):s==="test"?await la(d):s==="risk"?await ca(d):s==="status"&&await da(d)}catch(k){d.innerHTML='<div class="alert danger">加载失败：'+String(k?.message||k)+"</div>"}}function ua(){return[...Xe.map(([e,t,s])=>({group:"页面",label:t,hint:be[e]?.[1]||"",icon:s,keywords:[e],action:()=>de(e)})),{group:"操作",label:"刷新当前页面",hint:"重新读取当前页数据",icon:"refresh",keywords:["refresh","reload","刷新"],action:()=>de(L.tab,!0)},{group:"操作",label:"复制网关 API 地址",hint:location.origin+"/v1",icon:"copy",keywords:["copy","api","url"],action:()=>me(location.origin+"/v1")},{group:"操作",label:"复制管理后台地址",hint:location.origin+"/admin",icon:"copy",keywords:["copy","admin"],action:()=>me(location.origin+"/admin")},{group:"外观",label:"主题：浅色",hint:"使用浅色外观",icon:"sun",keywords:["theme","light"],action:()=>Se("light")},{group:"外观",label:"主题：深色",hint:"使用深色外观",icon:"moon",keywords:["theme","dark"],action:()=>Se("dark")},{group:"外观",label:"主题：跟随系统",hint:"随系统浅色/深色自动切换",icon:"monitor",keywords:["theme","system","auto"],action:()=>Se("system")},{group:"操作",label:"退出登录",hint:"结束当前管理会话",icon:"logout",keywords:["logout","sign out","退出"],action:()=>a("#logoutBtn")?.click()}]}function pa(){const e=a("#themeBtn"),t=a("#themeMenu");if(!e||!t)return;const s=()=>{t.classList.add("hidden"),e.setAttribute("aria-expanded","false")};e.addEventListener("click",n=>{n.stopPropagation();const o=t.classList.contains("hidden");t.classList.toggle("hidden",!o),e.setAttribute("aria-expanded",o?"true":"false")}),t.addEventListener("click",n=>{const o=n.target.closest("[data-theme-choice]");o&&(Se(o.dataset.themeChoice),s())}),document.addEventListener("click",n=>{n.target.closest("#themePicker")||s()}),document.addEventListener("keydown",n=>{n.key==="Escape"&&s()})}function ma(){xt(de),St(Te),a("#nav").innerHTML=Xe.map(([n,o,p])=>`<a href="#/${n}" data-tab="${n}" class="nav-item${n===L.tab?" active":""}">${I(p)}<span>${o}</span></a>`).join(""),a("#loginLogo").innerHTML=I("shield","lg"),a("#appLogo").innerHTML=I("layers","lg"),a("#menuBtn").innerHTML=I("menu"),a("#qrCloseBtn").innerHTML=I("close","sm"),a("#cookieCloseBtn").innerHTML=I("close","sm"),a("#accountEditCloseBtn").innerHTML=I("close","sm"),a("#refreshBtn").innerHTML=I("refresh","sm")+"刷新",a("#logoutBtn").innerHTML=I("logout","sm")+"退出登录",a("#commandBtnIcon").innerHTML=I("search","sm"),a("#commandSearchIcon").innerHTML=I("search","sm"),ae("[data-theme-icon]").forEach(n=>{n.innerHTML=I(n.dataset.themeIcon,"sm")});const t=/Mac|iPhone|iPad/i.test(navigator.platform||navigator.userAgent||"")?"⌘K":"Ctrl K";a("#commandKbd").textContent=t,a("#commandFootKbd").textContent=t,qt(),pa(),It({getCommands:ua}),a("#loginForm").addEventListener("submit",async n=>{n.preventDefault();const o=a("#loginBtn");o.disabled=!0,o.innerHTML='<span class="spinner"></span> 登录中';try{await _("/login",{method:"POST",body:{token:a("#adminToken").value.trim()}}),a("#adminToken").value="",a("#loginError").classList.add("hidden"),gt(),await de(ke()||L.tab)}catch(p){const d=a("#loginError");d.textContent=String(p?.message||p),d.classList.remove("hidden")}finally{o.disabled=!1,o.textContent="登录"}}),a("#copySetupBtn").addEventListener("click",()=>me("dcd setup")),a("#setupRefreshBtn").addEventListener("click",()=>kt()),a("#logoutBtn").addEventListener("click",async()=>{try{await _("/logout",{method:"POST"})}catch{}Te()}),a("#refreshBtn").addEventListener("click",()=>de(L.tab,!0)),a("#menuBtn").addEventListener("click",()=>a("#side").classList.toggle("open")),a("#nav").addEventListener("click",n=>{const o=n.target.closest("a[data-tab]");o&&(n.metaKey||n.ctrlKey||n.shiftKey||n.altKey||n.button!==0||(n.preventDefault(),a("#side").classList.remove("open"),de(o.dataset.tab)))}),document.addEventListener("click",n=>{const o=n.target.closest("[data-goto-tab]");if(o){de(o.dataset.gotoTab);return}const p=n.target.closest("[data-copy]");p&&me(p.dataset.copy),n.target.closest("[data-combobox]")||ae(".combobox.open").forEach(d=>{d.classList.remove("open"),a(".combobox-menu",d)?.classList.add("hidden")})});const s=()=>{const n=ke()||"overview";if(n===L.tab){yt(n);return}de(n)};window.addEventListener("popstate",s),window.addEventListener("hashchange",s)}async function kt(){try{const e=await _("/session");if(e.setupRequired?(a("#loginSetup").classList.remove("hidden"),a("#loginForm").classList.add("hidden")):(a("#loginSetup").classList.add("hidden"),a("#loginForm").classList.remove("hidden")),!e.authenticated)return Te();gt(),await de(ke()||L.tab)}catch(e){Te();const t=a("#loginError");t.textContent=String(e?.message||e),t.classList.remove("hidden")}}L.tab=ke()||"overview";ma();kt();
