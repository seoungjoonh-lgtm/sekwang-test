/* Apps Script 판: 앱이 쓰던 window.claude.use("db"/"assets"/"downloads"/"user") 를
   Google 스프레드시트·Drive 로 대신 연결한다. (scripts/build-gas.js 가 Index.html 에 넣음) */
(function(){
  function raw(fn,args){return new Promise(function(ok,no){
    var r=google.script.run.withSuccessHandler(ok).withFailureHandler(function(e){no(e instanceof Error?e:new Error(String(e&&e.message||e)))});
    r[fn].apply(r,args);
  })}
  /* ---------- 아이디·비밀번호 로그인 (계정은 스프레드시트 "계정" 시트) ---------- */
  var TK="gas_token",token=null,me=null,loginWait=null;
  try{token=localStorage.getItem(TK)}catch(e){}
  function saveToken(t){token=t;try{if(t)localStorage.setItem(TK,t);else localStorage.removeItem(TK)}catch(e){}}
  function isAuthErr(e){return /AUTH_REQUIRED/.test(String(e&&e.message||e))}
  // 로그인이 필요한 서버 함수: 토큰을 앞에 붙이고, 만료되면 로그인 화면을 띄운 뒤 다시 시도
  async function run(fn){var args=[].slice.call(arguments,1);
    for(var t=0;t<2;t++){
      if(!token)await askLogin();
      try{return await raw(fn,[token].concat(args))}
      catch(e){if(!isAuthErr(e))throw e;saveToken(null)}
    }
    throw new Error("로그인이 필요합니다");
  }
  function el(tag,css,text){var e=document.createElement(tag);if(css)e.style.cssText=css;if(text!=null)e.textContent=text;return e}
  function askLogin(){
    if(loginWait)return loginWait;
    loginWait=new Promise(function(done){
      function build(){
        var ov=el("div","position:fixed;inset:0;z-index:9999;background:var(--bg,#f3f5f7);display:flex;align-items:center;justify-content:center;padding:16px;font-family:var(--font,sans-serif)");
        var f=el("form","width:100%;max-width:340px;background:var(--surface,#fff);color:var(--fg,#17222b);border:1px solid var(--line,#d9e0e6);border-radius:10px;padding:28px 24px;display:flex;flex-direction:column;gap:12px");
        f.appendChild(el("h2","margin:0 0 4px;font-size:20px","원료 수입관리"));
        f.appendChild(el("div","color:var(--muted,#5d6b77);font-size:13px;margin-bottom:6px","직원 전용입니다. 받은 아이디와 비밀번호로 로그인하세요."));
        var css="font:inherit;padding:10px 12px;border:1px solid var(--line,#d9e0e6);border-radius:6px;background:var(--surface,#fff);color:inherit";
        var lid=el("label","display:flex;flex-direction:column;gap:4px;font-size:13px","아이디"),iid=el("input",css);iid.autocomplete="username";iid.required=true;lid.appendChild(iid);
        var lpw=el("label","display:flex;flex-direction:column;gap:4px;font-size:13px","비밀번호"),ipw=el("input",css);ipw.type="password";ipw.autocomplete="current-password";ipw.required=true;lpw.appendChild(ipw);
        var msg=el("div","color:var(--bad,#b3261e);font-size:13px;min-height:18px");msg.setAttribute("role","alert");
        var btn=el("button","margin-top:4px","로그인");btn.type="submit";btn.className="btn primary";
        f.appendChild(lid);f.appendChild(lpw);f.appendChild(msg);f.appendChild(btn);ov.appendChild(f);document.body.appendChild(ov);
        raw("authStatus",[]).then(function(r){if(r&&!r.hasAccounts)msg.textContent="아직 만든 계정이 없습니다. 관리자가 스프레드시트의 \"계정\" 시트에 아이디와 비밀번호를 적어 주세요."}).catch(function(){});
        f.onsubmit=async function(ev){ev.preventDefault();btn.disabled=true;msg.textContent="확인 중…";
          try{var r=await raw("login",[iid.value,ipw.value]);saveToken(r.token);me={name:r.name,role:r.role};ov.remove();loginWait=null;done()}
          catch(e){msg.textContent=String(e&&e.message||e).replace(/^(Error|Exception):\s*/,"");btn.disabled=false;ipw.select()}};
        setTimeout(function(){iid.focus()},0);
      }
      if(document.body)build();else document.addEventListener("DOMContentLoaded",build);
    });
    return loginWait;
  }
  window.GAS_LOGOUT=function(){saveToken(null);location.reload()};
  function rid(){var s="",a="abcdefghijklmnopqrstuvwxyz0123456789";for(var i=0;i<20;i++)s+=a[Math.floor(Math.random()*a.length)];return s}
  function cp(o){return JSON.parse(JSON.stringify(o==null?{}:o))}

  var store={},rev=null,loaded=false,listeners=[],pending=0,errCbs=[];
  function snapFor(col){
    var docs=(store[col]||[]).map(function(d){var x=cp(d);var id=x.id;delete x.id;return{id:id,exists:true,data:function(){return cp(x)}}});
    return{docs:docs,size:docs.length,empty:!docs.length,metadata:{fromCache:false,hasPendingWrites:pending>0}};
  }
  function docSnap(col,id){var d=(store[col]||[]).filter(function(x){return x.id===id})[0];
    return{id:id,exists:!!d,data:function(){if(!d)return undefined;var x=cp(d);delete x.id;return x},metadata:{fromCache:false}}}
  function emit(){listeners.forEach(function(l){try{l.fire()}catch(e){console.error(e)}})}
  async function load(){
    var r=await run("getAll");rev=r.rev;store=r.data||{};me={name:r.me,role:r.role};loaded=true;emit();readyOk(me);
  }
  async function poll(){
    if(document.hidden||pending||!token||loginWait)return;
    try{var r=await run("getRev");if(r!==rev)await load()}catch(e){}
  }
  var readyOk;window.GAS_READY=new Promise(function(ok){readyOk=ok});
  var first=load().catch(function(e){errCbs.forEach(function(f){try{f(e)}catch(x){}})});
  setInterval(poll,15000);
  document.addEventListener("visibilitychange",function(){if(!document.hidden)poll()});

  function applyLocal(col,id,data,mode){
    var arr=store[col]=store[col]||[],i=-1;
    for(var k=0;k<arr.length;k++)if(arr[k].id===id){i=k;break}
    if(mode==="delete"){if(i>=0)arr.splice(i,1)}
    else if(mode==="set"){var d=cp(data);d.id=id;if(i>=0)arr[i]=d;else arr.push(d)}
    else{if(i<0)throw new Error("문서가 없습니다");Object.assign(arr[i],cp(data))}
    emit();
  }
  async function write(col,id,data,mode){
    var before=cp(store[col]||[]);
    applyLocal(col,id,data,mode);pending++;
    try{rev=await run("writeDoc",col,id,mode==="delete"?null:cp(data),mode)}
    catch(e){store[col]=before;emit();throw e}
    finally{pending--}
  }
  function docRef(col,id){
    id=id||rid();
    return{id:id,
      set:function(d){return write(col,id,d,"set")},
      update:function(d){return write(col,id,d,"update")},
      delete:function(){return write(col,id,null,"delete")},
      get:async function(){await first;return docSnap(col,id)},
      onSnapshot:function(cb,err){var l={fire:function(){if(loaded)cb(docSnap(col,id))}};listeners.push(l);if(err)errCbs.push(err);l.fire();
        return function(){listeners=listeners.filter(function(x){return x!==l})}}
    };
  }
  var db={
    collection:function(col){return{
      doc:function(id){return docRef(col,id)},
      add:async function(d){var r=docRef(col);await r.set(d);return r},
      onSnapshot:function(cb,err){var l={fire:function(){if(loaded)cb(snapFor(col))}};listeners.push(l);if(err)errCbs.push(err);l.fire();
        return function(){listeners=listeners.filter(function(x){return x!==l})}}
    }},
    doc:function(path){var p=String(path).split("/");return docRef(p[0],p[1])}
  };

  function b64(blob){return new Promise(function(ok,no){var fr=new FileReader();fr.onload=function(){ok(String(fr.result).split(",")[1]||"")};fr.onerror=no;fr.readAsDataURL(blob)})}
  var assets={
    upload:async function(file,where){
      if(file.size>20*1024*1024)throw new Error("20MB 초과");
      var r=await run("uploadFile",file.name||"file",file.type||"application/octet-stream",await b64(file),where||{});
      return{id:r.id,url:r.url,sizeBytes:r.sizeBytes,contentType:r.contentType};
    },
    get:async function(id){
      var r=await run("getFile",id);var bin=atob(r.b64),u=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
      return new Blob([u],{type:r.mime});
    }
  };
  var downloads={save:async function(o){
    var blob=o.data instanceof Blob?o.data:new Blob([o.data],{type:"application/octet-stream"});
    var url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=o.filename||"download";
    document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(url);a.remove()},4000);
  }};
  var user={can:async function(){return true}};
  var caps={db:db,assets:assets,downloads:downloads,user:user};
  window.GAS_ASSETS=assets;
  window.GAS_DOCS_FOLDER=function(){return run("getDocsFolderUrl")};
  window.GAS_SHEET_URL=function(){return run("getSheetUrl")};
  window.GAS_SEED_WORKLOG=async function(){var r=await run("seedWorklog");await load();return r};
  window.claude={use:async function(name){return caps[name]||null}};
})();
