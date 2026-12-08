/* Apps Script 판: 앱이 쓰던 window.claude.use("db"/"assets"/"downloads"/"user") 를
   Google 스프레드시트·Drive 로 대신 연결한다. (scripts/build-gas.js 가 Index.html 에 넣음) */
(function(){
  function run(fn){var args=[].slice.call(arguments,1);return new Promise(function(ok,no){
    var r=google.script.run.withSuccessHandler(ok).withFailureHandler(function(e){no(e instanceof Error?e:new Error(String(e&&e.message||e)))});
    r[fn].apply(r,args);
  })}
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
    var r=await run("getAll");rev=r.rev;store=r.data||{};loaded=true;emit();
  }
  async function poll(){
    if(document.hidden||pending)return;
    try{var r=await run("getRev");if(r!==rev)await load()}catch(e){}
  }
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
  window.claude={use:async function(name){return caps[name]||null}};
})();
