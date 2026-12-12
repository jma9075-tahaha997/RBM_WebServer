"use strict";
const $=id=>document.getElementById(id), NS="http://www.w3.org/2000/svg", W=1248, H=1248, STORAGE="RBM_PARKING_WAYPOINTS_V3", EDGE_STORAGE="RBM_PARKING_EDGES_V1", NAME_MIGRATION="RBM_WAYPOINT_NAMES_1_TO_12_V1";
const defaults=[
 {id:"START",name:"Waypoint 1",x:590,y:938,lat:null,lon:null},
 {id:"WP-01",name:"우측 하단 통로",x:974,y:931,lat:null,lon:null},
 {id:"WP-02",name:"우측 중앙 통로",x:977,y:703,lat:null,lon:null},
 {id:"WP-03",name:"우측 상단 통로",x:978,y:465,lat:null,lon:null},
 {id:"WP-04",name:"상단 연결 통로",x:976,y:241,lat:null,lon:null},
 {id:"WP-05",name:"좌측 상단 통로",x:302,y:244,lat:null,lon:null},
 {id:"WP-06",name:"좌측 중앙 통로",x:303,y:468,lat:null,lon:null},
 {id:"WP-07",name:"좌측 하단 통로",x:301,y:700,lat:null,lon:null}
];
const clone=v=>JSON.parse(JSON.stringify(v));
let points=loadPoints(), edges=loadEdges(), selectedId=null, editorId=null, adding=false, photoURL="RBM_Project_Map.png";
let history=[], page="home", clickCount=0, popupAction=null, popupCancelAction=null, popupOpen=false;
function numberedNames(list){return list.map((p,i)=>i<12?{...p,name:`${i+1}번`}:p);}
function loadPoints(){
  let saved;
  try{saved=JSON.parse(localStorage.getItem(STORAGE));}catch(e){}
  if(!Array.isArray(saved)||!saved.length)return numberedNames(clone(defaults));
  try{if(localStorage.getItem(NAME_MIGRATION)==='1')return saved;}catch(e){}
  const updated=numberedNames(saved);
  try{localStorage.setItem(STORAGE,JSON.stringify(updated));localStorage.setItem(NAME_MIGRATION,'1');}catch(e){console.warn('Waypoint 이름 변경 저장 실패',e);}
  return updated;
}
function defaultEdges(){
  const out=[];
  for(let i=0;i<points.length-1;i++){
    out.push({from:points[i].id,to:points[i+1].id});
    out.push({from:points[i+1].id,to:points[i].id});
  }
  return out;
}
function loadEdges(){
  try{
    const raw=localStorage.getItem(EDGE_STORAGE);
    if(raw!==null){
      const list=JSON.parse(raw);
      if(Array.isArray(list))return list.filter(e=>e&&e.from!==e.to&&points.some(p=>p.id===e.from)&&points.some(p=>p.id===e.to));
    }
  }catch(e){console.warn('연결망 읽기 실패',e);}
  return defaultEdges();
}
function saveData(){
  try{
    localStorage.setItem(STORAGE,JSON.stringify(points));
    localStorage.setItem(NAME_MIGRATION,"1");
    localStorage.setItem(EDGE_STORAGE,JSON.stringify(edges));
    return true;
  }catch(e){alert('브라우저 저장소에 저장하지 못했습니다.');return false;}
}
function hasEdge(from,to){return edges.some(e=>e.from===from&&e.to===to);}
function routeLength(route){return route.slice(1).reduce((sum,p,i)=>sum+dist(route[i],p),0);}
function pointCode(i){return `WP-${String(i+1).padStart(2,'0')}`;}
function pointNumber(id){const i=points.findIndex(p=>p.id===id);return i>=0?i+1:null;}
function destinationLabel(p,i){const number=`${i+1}번`;return p.name===number?number:`${number} · ${p.name}`;}
function chooseDestination(id,fromList=false){
  if(unsafeActivity()||!points.some(p=>p.id===id))return;
  selectedId=selectedId===id?null:id;
  const picker=$("destination-picker");picker.open=false;
  renderDestinations();
  if(fromList)picker.querySelector("summary").focus({preventScroll:true});
}
function pointLabel(id){const i=points.findIndex(p=>p.id===id);return i>=0?`${pointCode(i)} · ${points[i].name}`:id;}
function getRecoveryPointId(){return points.find(p=>p.id==='START')?.id||points[0]?.id||null;}
function nearestPointTo(target){if(!points.length)return null;let best=points[0], bestIndex=0, bestDistance=dist(target,points[0]);for(let i=1;i<points.length;i++){const d=dist(target,points[i]);if(d<bestDistance){best=points[i];bestIndex=i;bestDistance=d;}}return {...best,index:bestIndex,distance:bestDistance};}
function getGuideOrigin(){if(!liveGPS.last)return {error:"현재 위치를 받기 위해 '내 위치 표시 시작'을 눌러 주세요."};const projection=projectGPS(liveGPS.last);if(!projection)return {error:'지도 보정 후 현재 위치를 사용할 수 있습니다.'};if(projection.x<0||projection.x>W||projection.y<0||projection.y>H)return {error:'현재 위치가 지도 범위 밖입니다. 지도 보정 또는 GPS 위치를 확인하세요.'};const current={id:'LIVE',name:'현재 위치',x:projection.x,y:projection.y};const nearest=nearestPointTo(current);if(!nearest)return {error:'등록된 Waypoint가 없습니다.'};return {current,nearest,projection};}
function buildGuideRoute(destinationId){
  if(!destinationId)return {error:'목적지를 선택해 주세요.'};
  const originInfo=getGuideOrigin();if(originInfo.error)return originInfo;
  // 실제 RBM 방위각을 아직 수신하지 않으므로 초기 주행은 거리 우선으로 계산한다.
  const plan=planManualRejoin(originInfo.current,null,destinationId);
  if(!plan)return {error:'현재 위치 주변에서 목적지까지 연결된 경로가 없습니다. 관리자에서 연결망을 확인하세요.'};
  return {...originInfo,route:plan.route,previewRoute:plan.route,message:`거리 우선 경로 · 진입: ${plan.label}${plan.gap>.0001?' (연결망까지 직선 진입은 시뮬레이션용)':''}`};
}
/* 다익스트라: 등록된 연결만 탐색하고 사진상 직선 길이를 가중치로 사용 */
function shortestPath(from,to){
  const map=new Map(points.map(p=>[p.id,p]));
  if(!map.has(from)||!map.has(to))return null;
  const best=new Map(points.map(p=>[p.id,Infinity]));
  const prev=new Map(), visited=new Set();
  best.set(from,0);
  while(visited.size<points.length){
    let u=null;
    for(const [id,d] of best){if(!visited.has(id)&&(u===null||d<best.get(u)))u=id;}
    if(u===null||!Number.isFinite(best.get(u)))break;
    if(u===to)break;
    visited.add(u);
    for(const e of edges){
      if(e.from!==u||!map.has(e.to))continue;
      const candidate=best.get(u)+dist(map.get(u),map.get(e.to));
      if(candidate<best.get(e.to)){
        best.set(e.to,candidate);
        prev.set(e.to,u);
      }
    }
  }
  if(!Number.isFinite(best.get(to)))return null;
  const ids=[to];
  while(ids[0]!==from){
    const parent=prev.get(ids[0]);
    if(parent===undefined)return null;
    ids.unshift(parent);
  }
  return ids.map(id=>({...map.get(id)}));
}
function renderEdgeEditor(){
  const from=$('edge-from'), old=from.value;
  from.replaceChildren();
  points.forEach((p,i)=>from.add(new Option(`${pointCode(i)} · ${p.name}`,p.id)));
  if(points.some(p=>p.id===old))from.value=old;
  const target=$('edge-targets');target.replaceChildren();
  points.forEach((p,i)=>{
    if(p.id===from.value)return;
    const label=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';check.value=p.id;check.className='edge-target';
    label.append(check,document.createTextNode(`${pointCode(i)} · ${p.name}`));
    target.append(label);
  });
  const list=$('edge-list');list.replaceChildren();
  const outgoing=edges.filter(e=>e.from===from.value);
  const title=document.createElement('strong');title.textContent=`현재 연결: ${outgoing.length}개 (방향별)`;list.append(title);
  outgoing.forEach(e=>{
    const p=points.find(p=>p.id===e.to);if(!p)return;
    const row=document.createElement('div');row.className='edge-entry';
    const span=document.createElement('span');span.textContent=`→ ${p.name}`;
    const b=document.createElement('button');b.className='secondary';b.textContent='연결 삭제';
    b.onclick=()=>removeConnection(e.from,e.to);
    row.append(span,b);list.append(row);
  });
}
function addConnections(){
  if(unsafeActivity())return;
  const from=$('edge-from').value;
  const tos=[...document.querySelectorAll('.edge-target:checked')].map(el=>el.value);
  if(!tos.length){alert('연결할 Waypoint를 하나 이상 선택하세요.');return;}
  const both=$('edge-both').checked;
  for(const to of tos){
    if(from===to)continue;
    if(!hasEdge(from,to))edges.push({from,to});
    if(both&&!hasEdge(to,from))edges.push({from:to,to:from});
  }
  saveData();renderAll();
  $('edge-from').value=from;renderEdgeEditor();
}
function removeConnection(from,to){
  if(unsafeActivity())return;
  // 단방향 연결만 제거. 반대 방향은 독립적으로 유지
  edges=edges.filter(e=>!(e.from===from&&e.to===to));
  saveData();renderAll();
}

function showPage(id,remember=true){if(!$(id))return;stopManual();if(id==="guide"&&page!==id)$("destination-picker").open=false;if(remember&&page!==id)history.push(page);page=id;document.querySelectorAll(".screen").forEach(s=>s.classList.toggle("active",s.id===id));window.scrollTo(0,0);renderAll();}
function goTo(id){showPage(id);}
function unsafeActivity(){return nav.active||rescue.active;}
function leaveActive(next){ask("진행 중인 주행/구조를 종료할까?","종료하면 현재 시뮬레이션은 초기화돼.",()=>{haltAll();next();});}
function goBack(){if(unsafeActivity()){leaveActive(()=>{history=[];showPage(page==="navigation"?"guide":"home",false);});return;}const prev=history.pop()||"home";showPage(prev,false);}
function goHome(){if(unsafeActivity()){leaveActive(()=>{history=[];showPage("home",false);});return;}history=[];showPage("home",false);}
$("secret-title").addEventListener("click",()=>{if(++clickCount>=10){clickCount=0;$("password").value="";$("auth-error").textContent="";goTo("auth");}});
function checkPassword(){if($("password").value==="1234")goTo("admin");else $("auth-error").textContent="비밀번호가 틀렸어.";}
$("password").addEventListener("keydown",e=>{if(e.key==="Enter")checkPassword();});
function ask(title,message,onConfirm,onCancel=null,showCancel=true){stopManual();popupOpen=true;popupAction=onConfirm;popupCancelAction=onCancel;$("popup-title").textContent=title;$("popup-message").textContent=message;$("popup-cancel").style.display=showCancel?"block":"none";$("popup").classList.add("show");}
function closePopup(){popupOpen=false;$("popup").classList.remove("show");popupAction=null;popupCancelAction=null;}
function popupConfirm(){const fn=popupAction;closePopup();fn?.();}
function popupCancel(){const fn=popupCancelAction;closePopup();fn?.();}
function svg(tag,attrs={},text=""){const e=document.createElementNS(NS,tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));if(text)e.textContent=text;return e;}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y), pathText=a=>a.map(p=>`${p.x},${p.y}`).join(" "), clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function drawMap(id,route=[],pos=null,target=null){const root=$(id);if(!root)return;root.replaceChildren();const img=document.createElement("img");img.src=photoURL;img.alt="주차장 항공사진";root.append(img);const s=svg("svg",{viewBox:`0 0 ${W} ${H}`,preserveAspectRatio:"none"});root.append(s);
 const drawn=new Set();
 edges.forEach(e=>{
   const a=points.find(p=>p.id===e.from),b=points.find(p=>p.id===e.to);
   if(!a||!b)return;
   const key=[e.from,e.to].sort().join('::');
   if(drawn.has(key))return;
   drawn.add(key);
   s.append(svg('line',{class:'network-edge',x1:a.x,y1:a.y,x2:b.x,y2:b.y}));
 });
 if(route.length>1){
   s.append(svg("polyline",{class:"route",points:pathText(route)}));
   if(route[0]?.name==='RBM 현재 위치'&&route[0].manualRejoin&&dist(route[0],route[1])>.0001){
     s.append(svg("line",{x1:route[0].x,y1:route[0].y,x2:route[1].x,y2:route[1].y,stroke:'#fff', 'stroke-width':2,'stroke-dasharray':'7 7'}));
   }
 }
 if(pos&&route.length){const visited=route.slice(0,pos.index+1).concat([pos.traveledPosition||pos.position]);s.append(svg("polyline",{class:"traveled",points:pathText(visited)}));}
 points.forEach((p,i)=>{
   const g=svg("g",{class:"point "+(selectedId===p.id?"selected":"")});
   if(id==="guide-map")g.append(svg("circle",{class:"point-hit",cx:p.x,cy:p.y,r:29}));
   g.append(svg("circle",{cx:p.x,cy:p.y,r:18}));
   g.append(svg("text",{x:p.x,y:p.y+1},String(i+1)));
   if(id==="admin-map")g.addEventListener("click",e=>{e.stopPropagation();selectPoint(p.id);});
   if(id==="guide-map"){
     g.setAttribute("role","button");g.setAttribute("tabindex","0");g.setAttribute("aria-label",destinationLabel(p,i));g.setAttribute("aria-pressed",String(selectedId===p.id));
     g.addEventListener("click",e=>{e.stopPropagation();chooseDestination(p.id);});
     g.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();chooseDestination(p.id);const next=$("guide-map").querySelectorAll(".point")[i];next?.focus({preventScroll:true});}});
   }
   s.append(g);
 });
 if(target){s.append(svg("circle",{class:"target",cx:target.x,cy:target.y,r:18}));s.append(svg("text",{class:"map-text",x:target.x,y:target.y-24},"요구조자 (R)"));}
 if(pos?.position){s.append(svg("circle",{class:"robot",cx:pos.position.x,cy:pos.position.y,r:18}));s.append(svg("text",{class:"map-text",x:pos.position.x,y:pos.position.y-24},"RBM"));if(Number.isFinite(pos.heading)){const x=pos.position.x,y=pos.position.y;const ex=x+Math.cos(pos.heading)*35,ey=y+Math.sin(pos.heading)*35;s.append(svg("line",{x1:x,y1:y,x2:ex,y2:ey,stroke:"#ffdf43","stroke-width":7,"stroke-linecap":"round"}));s.append(svg("circle",{cx:ex,cy:ey,r:5,fill:"#ffdf43"}));}}
 if(liveGPS.last){
   const projection=projectGPS(liveGPS.last);
   if(projection && projection.x>=0 && projection.x<=W && projection.y>=0 && projection.y<=H){
     const rr=clamp((liveGPS.last.accuracy||0)*projection.pixelsPerMeter,0,Math.max(W,H));
     if(rr>1)s.append(svg("circle",{class:"gps-accuracy",cx:projection.x,cy:projection.y,r:rr}));
     s.append(svg("circle",{class:"gps-halo",cx:projection.x,cy:projection.y,r:13}));
     s.append(svg("circle",{class:"gps-dot",cx:projection.x,cy:projection.y,r:11}));
     s.append(svg("text",{class:"gps-label",x:projection.x,y:projection.y-25},"내 위치"));
   }
 }
 if(id==="admin-map")root.onclick=e=>{if(!adding)return;const r=root.getBoundingClientRect();$("wp-x").value=Math.round(clamp((e.clientX-r.left)/r.width*W,0,W));$("wp-y").value=Math.round(clamp((e.clientY-r.top)/r.height*H,0,H));adding=false;root.classList.remove("editing");$("edit-state").textContent="선택한 위치를 저장해 줘.";};
}
function renderDestinations(){const list=$("destination-list"),picker=$("destination-picker"),summary=$("destination-summary");list.replaceChildren();points.forEach((p,i)=>{const b=document.createElement("button");b.className="choice"+(p.id===selectedId?" selected":"");b.textContent=destinationLabel(p,i)+(p.id===selectedId?" ✓":"");b.setAttribute("aria-pressed",String(p.id===selectedId));b.onclick=()=>chooseDestination(p.id,true);list.append(b);});const selected=points.find(p=>p.id===selectedId);summary.textContent=selected?destinationLabel(selected,points.indexOf(selected)):'선택 안 됨';if(!selectedId){drawMap('guide-map',[]);$('route-text').innerHTML='목적지를 선택하세요.';return;}const info=buildGuideRoute(selectedId);drawMap('guide-map',info.previewRoute||[]);if(info.error){$('route-text').innerHTML=`<div>${info.error}</div>`;return;}const routeNames=info.previewRoute.map((p,i)=>i===0?'현재 위치':p.name).join(' → ');const message=document.createElement("div"),line=document.createElement("div"),strong=document.createElement("strong");message.textContent=info.message;strong.textContent=routeNames;line.append("경로: ",strong);$("route-text").replaceChildren(message,line);}
function renderAdminList(){const list=$("admin-list");list.replaceChildren();points.forEach((p,i)=>{const div=document.createElement("div");div.className="wp-row";const title=document.createElement("strong");title.textContent=`${pointCode(i)} · ${p.name}`;const info=document.createElement("div");info.className="small";info.textContent=`사진 (${p.x}, ${p.y}) / GPS: ${p.lat??"미등록"}, ${p.lon??"미등록"}`;const row=document.createElement("div");row.className="row";const addBtn=(name,fn,disabled=false)=>{const b=document.createElement("button");b.className="secondary";b.textContent=name;b.disabled=disabled;b.onclick=fn;row.append(b);};addBtn("수정",()=>selectPoint(p.id));addBtn("▲",()=>movePoint(i,-1),i<1);addBtn("▼",()=>movePoint(i,1),i===points.length-1);addBtn("삭제",()=>deletePoint(p.id),points.length<2);div.append(title,info,row);list.append(div);});}
function renderAll(){renderDestinations();renderAdminList();renderEdgeEditor();drawMap("admin-map",[]);updateNavigation();updateRescue();refreshGPSStatus();}
function openEditor(mode){clearEditor();goTo("waypoint-admin");if(mode==="add")beginAdd();if(mode==="links")$("edge-editor-panel").scrollIntoView({behavior:"smooth",block:"start"});}
function beginAdd(){if(unsafeActivity())return;clearEditor();adding=true;$("admin-map").classList.add("editing");$("edit-state").textContent="사진에서 새 위치를 터치해 줘.";}
function selectPoint(id){adding=false;editorId=id;const p=points.find(p=>p.id===id);if(!p)return;$("wp-name").value=p.name;$("wp-x").value=p.x;$("wp-y").value=p.y;$("wp-lat").value=p.lat??"";$("wp-lon").value=p.lon??"";$("edit-state").textContent=p.name+" 수정 중";$("admin-map").classList.remove("editing");drawMap("admin-map",points);}
function clearEditor(){adding=false;editorId=null;["wp-name","wp-x","wp-y","wp-lat","wp-lon"].forEach(id=>$(id).value="");$("edit-state").textContent="마커를 선택하거나 경유지를 추가하세요.";$("admin-map").classList.remove("editing");}
function saveWaypoint(){if(unsafeActivity())return;const name=$("wp-name").value.trim(),xText=$("wp-x").value,yText=$("wp-y").value,latText=$("wp-lat").value.trim(),lonText=$("wp-lon").value.trim(),x=Number(xText),y=Number(yText);if(!name||xText===""||yText===""||!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>W||y<0||y>H){alert("이름과 0~1248 사이의 사진 좌표를 입력해 줘.");return;}
 if(Boolean(latText)!==Boolean(lonText)){alert("GPS 위도와 경도는 함께 입력해야 해.");return;}const lat=latText?Number(latText):null,lon=lonText?Number(lonText):null;if((lat!==null&&(!Number.isFinite(lat)||Math.abs(lat)>90))||(lon!==null&&(!Number.isFinite(lon)||Math.abs(lon)>180))){alert("GPS 좌표 범위를 확인해 줘.");return;}
 if(editorId){Object.assign(points.find(p=>p.id===editorId),{name,x,y,lat,lon});}else{points.push({id:"WP-"+Date.now(),name,x,y,lat,lon});}saveData();clearEditor();renderAll();alert("Waypoint 저장 완료!");}
function movePoint(i,d){if(unsafeActivity())return;const j=i+d;if(i===0||j<1||j>=points.length)return;[points[i],points[j]]=[points[j],points[i]];saveData();renderAll();}
function deletePoint(id){if(unsafeActivity())return;const p=points.find(v=>v.id===id);ask("Waypoint 삭제",p.name+"을 삭제할까?",()=>{points=points.filter(v=>v.id!==id);edges=edges.filter(e=>e.from!==id&&e.to!==id);if(selectedId===id)selectedId=null;saveData();clearEditor();renderAll();});}
function resetWaypoints(){if(unsafeActivity())return;ask("예시 경로 복구","현재 저장한 경유지가 모두 예시 값으로 바뀌어.",()=>{points=numberedNames(clone(defaults));edges=defaultEdges();selectedId=null;saveData();clearEditor();renderAll();});}
function browserGPS(onSuccess,onError){if(!navigator.geolocation||!window.isSecureContext){onError("GPS 위치 접근은 HTTPS 또는 localhost 환경에서 지원돼.");return;}navigator.geolocation.getCurrentPosition(onSuccess,e=>onError(e.message),{enableHighAccuracy:true,timeout:15000,maximumAge:0});}
function captureEditorGPS(){browserGPS(p=>{$("wp-lat").value=p.coords.latitude.toFixed(7);$("wp-lon").value=p.coords.longitude.toFixed(7);$("edit-state").textContent=`GPS 수신 성공 / 추정 정확도 ±${Math.round(p.coords.accuracy)}m`;},e=>alert(e));}
/* 브라우저 GPS -> 사진 좌표 보정. GPS의 동/남 방향(m)을 사진 좌표로 맞춘다.
   두 개 이상 서로 떨어진 실측 기준점으로 회전+이동+축척을 최소제곱 추정한다.
   GPS 좌표를 사진 위 임의의 픽셀로 표시하는 오류를 방지한다. */
const liveGPS={watchId:null,last:null,error:""};
function calibration(){
  const anchors=points.filter(p=>
    Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&
    Number.isFinite(p.x)&&Number.isFinite(p.y)
  );
  if(anchors.length<2)return null;
  const lat0=anchors.reduce((s,p)=>s+p.lat,0)/anchors.length;
  const lon0=anchors.reduce((s,p)=>s+p.lon,0)/anchors.length;
  const cosLat=Math.cos(lat0*Math.PI/180);
  const meterLat=111132.92, meterLon=111320*cosLat;
  const rows=anchors.map(p=>({
    u:(p.lon-lon0)*meterLon,
    v:-(p.lat-lat0)*meterLat,
    x:p.x,y:p.y
  }));
  const cu=rows.reduce((s,p)=>s+p.u,0)/rows.length;
  const cv=rows.reduce((s,p)=>s+p.v,0)/rows.length;
  const cx=rows.reduce((s,p)=>s+p.x,0)/rows.length;
  const cy=rows.reduce((s,p)=>s+p.y,0)/rows.length;
  let denom=0, dot=0, cross=0;
  for(const p of rows){
    const u=p.u-cu,v=p.v-cv,x=p.x-cx,y=p.y-cy;
    denom+=u*u+v*v;
    dot+=u*x+v*y;
    cross+=u*y-v*x;
  }
  // 기준점 간 GPS 차이가 약 2m 이하이면 오차에 취약하므로 보정하지 않는다.
  if(denom<rows.length*4)return null;
  const a=dot/denom,b=cross/denom;
  const ppm=Math.hypot(a,b);
  if(!Number.isFinite(ppm)||ppm<.01||ppm>500)return null;
  const tx=cx-a*cu+b*cv,ty=cy-b*cu-a*cv;
  const rms=Math.sqrt(rows.reduce((s,p)=>{
    const x=a*p.u-b*p.v+tx,y=b*p.u+a*p.v+ty;
    return s+(x-p.x)**2+(y-p.y)**2;
  },0)/rows.length);
  return {a,b,tx,ty,ppm,rms,lat0,lon0,meterLat,meterLon,count:rows.length};
}
function projectGPS(g){
  const c=calibration();
  if(!c)return null;
  const u=(g.lon-c.lon0)*c.meterLon;
  const v=-(g.lat-c.lat0)*c.meterLat;
  return {x:c.a*u-c.b*v+c.tx,y:c.b*u+c.a*v+c.ty,
    pixelsPerMeter:c.ppm,rms:c.rms,count:c.count};
}
function refreshGPSStatus(){
  const c=calibration();
  const anchors=points.filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));
  const calMsg=c
    ?`지도 보정: ${c.count}개 기준점 사용 · 기준점 오차 약 ${(c.rms/c.ppm).toFixed(1)}m (GPS 측정 오차는 별도)`
    :`지도 보정 필요: GPS가 등록된 Waypoint ${anchors.length}개. 서로 떨어진 기준점 최소 2개를 등록하세요.`;
  $("gps-calibration").textContent=calMsg;
  $("admin-gps-calibration").textContent=calMsg;
  const start=$("gps-start"),stop=$("gps-stop");
  start.disabled=liveGPS.watchId!==null;
  stop.disabled=liveGPS.watchId===null;
  if(liveGPS.last){
    const g=liveGPS.last;
    const proj=projectGPS(g);
    let place=proj
      ?(proj.x>=0&&proj.x<=W&&proj.y>=0&&proj.y<=H
        ?`사진 위치: X ${proj.x.toFixed(1)}, Y ${proj.y.toFixed(1)} (파란색 마커)`
        :"사진 지도 범위 밖입니다. 좌표와 지도 보정을 확인하세요.")
      :"사진 위치: 지도 보정 후 표시됩니다.";
    $("gps-result").textContent=
      `GPS ${liveGPS.watchId!==null?"실시간 수신 중":"마지막 수신 위치"}\n`+
      `위도 ${g.lat.toFixed(7)} / 경도 ${g.lon.toFixed(7)}\n`+
      `GPS 추정 오차 ±${Math.round(g.accuracy)}m · ${place}`;
  }else if(liveGPS.error){
    $("gps-result").textContent=liveGPS.error;
  }else{
    $("gps-result").textContent=liveGPS.watchId!==null?"GPS 수신 대기 중…":"GPS 수신 전";
  }
}
function refreshGPSMaps(){
  renderAll(); // 모든 사진 지도에 내 위치를 다시 그린다.
  refreshGPSStatus();
}
function startLiveGPS(){
  if(liveGPS.watchId!==null)return;
  if(!navigator.geolocation||!window.isSecureContext){
    liveGPS.error="위치 수신 불가: HTTPS 또는 localhost에서 열고 위치 권한을 허용하세요.";
    refreshGPSStatus();return;
  }
  liveGPS.error="";
  try{
    liveGPS.watchId=navigator.geolocation.watchPosition(p=>{
      liveGPS.last={lat:p.coords.latitude,lon:p.coords.longitude,
        accuracy:p.coords.accuracy,timestamp:p.timestamp};
      liveGPS.error="";
      refreshGPSMaps();
    },e=>{
      const errors={1:"위치 권한이 거부되었습니다. 브라우저 설정에서 허용해 주세요.",
        2:"위치 정보를 받을 수 없습니다. GPS/네트워크 상태를 확인하세요.",
        3:"GPS 수신 시간이 초과되었습니다. 실외에서 다시 시도하세요."};
      liveGPS.error=errors[e.code]||`GPS 오류: ${e.message}`;
      if(e.code===1)stopLiveGPS(false);
      refreshGPSStatus();
    },{enableHighAccuracy:true,maximumAge:0,timeout:20000});
    refreshGPSStatus();
  }catch(e){liveGPS.watchId=null;liveGPS.error=`GPS 시작 실패: ${e.message}`;refreshGPSStatus();}
}
function stopLiveGPS(clearPosition=true){
  if(liveGPS.watchId!==null){navigator.geolocation.clearWatch(liveGPS.watchId);liveGPS.watchId=null;}
  if(clearPosition){liveGPS.last=null;liveGPS.error="위치 표시를 중지했습니다.";}
  refreshGPSMaps();
}
function readBrowserGPS(){startLiveGPS();}

$("image-file").addEventListener("change",e=>{const f=e.target.files?.[0];if(!f)return;if(photoURL.startsWith("blob:"))URL.revokeObjectURL(photoURL);photoURL=URL.createObjectURL(f);renderAll();});
/* 경로 모션: 사진 위의 가상 픽셀 이동 */
function motion(){return {route:[],position:null,index:0,progress:0,running:false,paused:false,complete:false,speed:105,heading:null};}
function beginMotion(m,route,heading=null){m.route=clone(route);m.position={...route[0]};m.index=0;m.progress=0;m.running=true;m.paused=false;m.complete=false;m.heading=heading;}
function angleDifference(a,b){return Math.atan2(Math.sin(a-b),Math.cos(a-b));}
function stepMotion(m,dt){
  if(manual.motion===m||!m.running||m.paused||popupOpen)return false;
  let remaining=dt;
  while(remaining>0&&m.index<m.route.length-1){
    const a=m.route[m.index],b=m.route[m.index+1],len=dist(a,b);
    if(len<.0001){m.index++;m.progress=0;m.position={...b};continue;}
    // 수동조종에서 복귀한 경우 실제 정지 위치와 차체 방향을 유지하고 먼저 회전한다.
    if(Number.isFinite(m.heading)){
      const desired=Math.atan2(b.y-a.y,b.x-a.x),delta=angleDifference(desired,m.heading);
      const turnTime=Math.abs(delta)/(Math.PI/2),used=Math.min(remaining,turnTime);
      m.heading+=Math.sign(delta)*used*(Math.PI/2);remaining-=used;
      if(used+1e-9<turnTime)break;
      m.heading=desired;
    }
    const used=Math.min(m.speed*remaining,len-m.progress);
    m.progress+=used;remaining-=used/m.speed;
    const t=m.progress/len;m.position={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
    if(m.progress>=len-.000001){m.index++;m.progress=0;m.position={...b};}
  }
  if(m.index>=m.route.length-1){m.running=false;m.complete=true;return true;}return false;
}
function percent(m){if(!m.route.length)return 0;if(m.complete)return 100;const d=m.route.slice(1).map((p,i)=>dist(m.route[i],p)),total=d.reduce((a,b)=>a+b,0),done=d.slice(0,m.index).reduce((a,b)=>a+b,0)+m.progress;return total?Math.round(done/total*100):0;}
const nav={active:false,m:motion()};
function startGuide(){
 const info=buildGuideRoute(selectedId);
 if(info.error){alert(info.error);return;}
 ask('길안내 시작',`${info.message}
${info.previewRoute.map((p,i)=>i===0?'현재 위치':p.name).join(' → ')}
연결망 밖 진입은 시뮬레이션용 직선입니다. 통행 가능 여부를 확인한 후 가상 주행을 시작할까요?`,()=>{
   nav.active=true;beginMotion(nav.m,info.previewRoute);goTo('navigation');updateNavigation();
 });
}
function updateNavigation(){if(!nav.active)return;const m=nav.m;drawMap("nav-map",m.route,manualMapPosition(m));$("nav-state").textContent=m.complete?"목적지 도착":manual.motion===m?"수동조종 중":m.paused?"일시정지":"길안내 진행 중";$("nav-destination").textContent=m.route.at(-1)?.name||"-";$("nav-next").textContent=m.route[m.index+1]?.name||"도착";$("nav-pos").textContent=m.position?`${manualMapPosition(m).position.x.toFixed(1)}, ${manualMapPosition(m).position.y.toFixed(1)}`:"-";$("nav-percent").textContent=percent(m)+"%";$("nav-fill").style.width=percent(m)+"%";$("nav-pause").textContent=m.paused?"주행 재개":"일시정지";$("nav-pause").disabled=manual.motion===m;refreshManualPanels();}
function toggleNavPause(){if(manual.motion||!nav.m.running)return;nav.m.paused=!nav.m.paused;updateNavigation();}
function stopGuide(){if(!nav.active)return;nav.m.paused=true;ask("길안내 종료","길안내 시뮬레이션을 종료할까?",()=>{clearManual();nav.active=false;nav.m=motion();history=[];showPage("guide",false);},()=>{nav.m.paused=manual.motion===nav.m;updateNavigation();});}
const rescueSteps=["구조 요청 접수","요구조자 위치 확인","요구조자 접근","요구조자 탑승","등산로 입구로 하산","구조대원 인계","구조 절차 완료"];
let displayedRescueStep=-1;
const rescue={active:false,step:0,source:"",target:null,nearestIndex:0,approachLabel:"",returnRoute:[],approach:motion(),descent:motion()};
function sampleTarget(){const p=points[Math.max(0,points.length-2)];return {id:"RESCUE-TARGET",name:"요구조자",x:clamp(p.x+22,0,W),y:clamp(p.y-28,0,H)};}
function nearestIndex(t){let best=0;points.forEach((p,i)=>{if(dist(p,t)<dist(points[best],t))best=i;});return best;}
/* 임시 요구조자 Waypoint R 및 접속점 T: 구조 세션의 경로에만 포함하고 points/edges에 저장하지 않는다. */
function rescuePath(origin,target,heading=null,fromManual=false){
  const recoveryId=getRecoveryPointId();
  if(!recoveryId||!origin||!target)return null;
  const map=new Map(points.map(p=>[p.id,p])), cache=new Map(), options=[];
  const eps=.0001;
  function compact(route){const result=[];for(const p of route){if(!result.length||dist(result.at(-1),p)>eps)result.push({...p});else if(p.id)result[result.length-1]={...p};}return result;}
  const start={...origin,name:'RBM 현재 위치'};
  // 자동주행 중에는 현재 통행 방향의 다음 실제 Waypoint까지 유지한다.
  const prefixes=[];
  if(nav.active&&!fromManual){
    const m=nav.m, next=m.route.slice(m.index+1);
    const i=next.findIndex(p=>map.has(p.id));
    if(i>=0)prefixes.push({id:next[i].id,route:[start,...next.slice(0,i+1)]});
    const a=m.route[m.index],b=m.route[m.index+1];
    if(a&&map.has(a.id)&&(dist(origin,a)<=eps||(b&&hasEdge(b.id,a.id))))prefixes.push({id:a.id,route:[start,a]});
    if(m.complete&&map.has(m.route.at(-1)?.id))prefixes.push({id:m.route.at(-1).id,route:[start]});
  }
  function pathFrom(id){
    if(cache.has(id))return cache.get(id);
    let route=null;
    if(prefixes.length){
      for(const p of prefixes){const rest=shortestPath(p.id,id);if(!rest)continue;const candidate=compact([...p.route,...rest]);if(!route||routeLength(candidate)<routeLength(route))route=candidate;}
    }else{route=planManualRejoin(origin,heading,id)?.route||null;}
    cache.set(id,route);return route;
  }
  function add(join,approach,back,label,nearest){
    if(!approach||!back)return;
    const route=compact([...approach,join,target]);
    const ret=compact([join,...back]);
    if(route.length===1)route.push({...target});
    options.push({route,back:ret,label,nearest,offroad:dist(join,target),distance:routeLength(route),join});
  }
  // 끝점도 후보에 포함: 투영점이 구간 밖이면 가장 가까운 끝점을 이용한다.
  for(const p of points)add(p,pathFrom(p.id),shortestPath(p.id,recoveryId),`${pointNumber(p.id)}번 Waypoint`,points.indexOf(p));
  for(const e of edges){
    const a=map.get(e.from),b=map.get(e.to);if(!a||!b)continue;
    const dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy;if(l2<eps)continue;
    const t=((target.x-a.x)*dx+(target.y-a.y)*dy)/l2;
    if(t<=eps||t>=1-eps)continue;
    const label=`${pointNumber(a.id)}번–${pointNumber(b.id)}번 구간 수직 접근점`;
    const join={id:"RESCUE-JOIN",x:a.x+t*dx,y:a.y+t*dy,name:label,rejoin:true,edgeFrom:a.id,edgeTo:b.id};
    let approach=pathFrom(a.id);
    // 현재 방향으로 해당 연결선을 따라가는 중이고 접속점이 앞에 있다면 바로 접근한다.
    for(const prefix of prefixes){
      if(prefix.id!==b.id)continue;
      const q=prefix.route.at(-2);if(!q)continue;
      const u=((q.x-a.x)*dx+(q.y-a.y)*dy)/l2;
      if(u>=-eps&&u<=t+eps&&Math.hypot(q.x-a.x-u*dx,q.y-a.y-u*dy)<=eps){
        const candidate=prefix.route.slice(0,-1);
        if(!approach||routeLength([...candidate,join])<routeLength([...approach,join]))approach=candidate;
      }
    }
    // 같은 접속점에서 하산을 시작하며 일방통행은 그대로 준수한다.
    const backOptions=[shortestPath(b.id,recoveryId)];
    if(hasEdge(b.id,a.id))backOptions.push(shortestPath(a.id,recoveryId));
    const back=backOptions.filter(Boolean).sort((x,y)=>routeLength([join,...x])-routeLength([join,...y]))[0];
    add(join,approach,back,label,t<.5?points.indexOf(a):points.indexOf(b));
  }
  // 연결망 밖 이동을 최소화한 뒤 접근 거리로 비교한다.
  return options.sort((a,b)=>Math.abs(a.offroad-b.offroad)>eps?a.offroad-b.offroad:a.distance-b.distance)[0]||null;
}
function askRescue(source){if(rescue.active)return;if(manual.motion){stopManual();alert("수동조종을 종료하고 경로로 복귀한 뒤 구조 모드로 전환해 주세요.");return;}const wasPaused=nav.m.paused;if(nav.active)nav.m.paused=true;ask("긴급 구조 모드",`${source}\n구조 시뮬레이션을 시작할까?\n실제 119 신고는 하지 않아.`,()=>beginRescue(source,wasPaused),()=>{nav.m.paused=wasPaused;updateNavigation();});}
function beginRescue(source,wasPaused=false){
 const target=sampleTarget();
 const originInfo=!nav.active?getGuideOrigin():null;
 const origin=nav.active?{...nav.m.position}:(originInfo&&!originInfo.error?{...originInfo.current}:{...points[0]});
 const result=rescuePath(origin,target);
 if(!result){
   alert('요구조자 접근 및 복귀가 가능한 연결 경로가 없습니다.');
   if(nav.active){nav.m.paused=wasPaused;updateNavigation();}
   return;
 }
 nav.active=false;nav.m.running=false;
 rescue.active=true;rescue.step=0;displayedRescueStep=-1;rescue.source=source;
 rescue.target=target;rescue.nearestIndex=result.nearest;rescue.approachLabel=result.label;
 rescue.returnRoute=result.back;
 rescue.approach=motion();rescue.approach.route=loadingApproachRoute(result.route);rescue.approach.heading=nav.m.heading;
 rescue.approach.position={...origin};rescue.descent=motion();
 resetBed();goTo('rescue');updateRescue();
}
// 시연용 픽셀 기준. 실제 차체/베드 길이 및 거리 센서에 맞춰 교체해야 함.
const LOADING={standOff:45,angleTolerance:8*Math.PI/180,turnRate:Math.PI/3,maxSpeed:20,slideSeconds:1.8,boardingPitch:-5,pitchRate:5};
const loading={sub:0,m:motion(),rotating:false,notice:'',savedSpeed:null};
const bed={roll:0,pitch:0,extended:false,boarded:false,travel:0,moving:null,leveled:false};
const loadingNames=['차량 위치 미세 조정','차량 자동 정렬','슬라이딩 베드 전개','요구조자 탑승','슬라이딩 베드 수납'];
function loadingApproachRoute(route){
  // R은 구조 목적지이지만 차체 중심은 접근 경로를 따라 안전거리 앞에서 정차한다.
  let remaining=LOADING.standOff;
  for(let i=route.length-1;i>0;i--){const a=route[i-1],b=route[i],len=dist(a,b);if(len<1e-6)continue;
    if(len>=remaining){const t=(len-remaining)/len;const stop={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,name:'탑승 준비 정차점',id:'RESCUE-STANDOFF'};return [...route.slice(0,i),stop];}remaining-=len;}
  return [{...route[0]},{...route[0],name:'탑승 준비 정차점',id:'RESCUE-STANDOFF'}];
}
function loadingActive(){return rescue.active&&rescue.step===3;}
function loadingPose(){return manual.motion===loading.m?{position:manual.position,heading:manual.heading}:{position:loading.m.position,heading:loading.m.heading};}
function loadingMetrics(){const p=loadingPose();if(!p.position||!rescue.target)return {distance:Infinity,delta:Infinity,desired:0};const distance=dist(p.position,rescue.target);const desired=distance>1e-6?Math.atan2(p.position.y-rescue.target.y,p.position.x-rescue.target.x):p.heading;return {distance,desired,delta:distance>1e-6?angleDifference(desired,p.heading):Infinity};}
function loadingAligned(){const m=loadingMetrics();return Math.abs(m.delta)<=LOADING.angleTolerance&&!loading.rotating&&manual.drive==='STOP';}
function loadingReady(){return loadingAligned();}
function syncLoadingPose(){if(manual.motion===loading.m){loading.m.position={...manual.position};loading.m.heading=manual.heading;clearManual();}}
function setLoadingSub(sub){stopManual();syncLoadingPose();loading.sub=sub;loading.rotating=false;loading.notice='';displayedRescueStep=-1;}
function resetBed(){Object.assign(bed,{roll:0,pitch:0,extended:false,boarded:false,travel:0,moving:null,leveled:false});if(loading.savedSpeed!==null)manual.speed=loading.savedSpeed;Object.assign(loading,{sub:0,m:motion(),rotating:false,notice:'',savedSpeed:null});updateBed();}
function beginLoading(){const a=rescue.approach;const m=motion();m.position={...a.position};const prev=a.route.at(-2);m.heading=Number.isFinite(a.heading)?a.heading:prev&&dist(prev,a.position)>1e-6?Math.atan2(a.position.y-prev.y,a.position.x-prev.x):0;loading.m=m;loading.savedSpeed=manual.speed;manual.speed=Math.min(manual.speed,LOADING.maxSpeed);setLoadingSub(0);enterManual();}
function backToLoadingPosition(){if(!loadingActive()||loading.sub!==1||popupOpen||bed.travel>0||bed.moving!==null)return;setLoadingSub(0);enterManual();updateRescue();}
function startLoadingAlignment(){if(!loadingActive()||loading.sub!==1||loading.rotating||bed.travel>0||bed.moving!==null||popupOpen)return;stopManual();syncLoadingPose();const m=loadingMetrics();if(m.distance<1e-6){loading.notice='요구조자와 위치가 겹칩니다. 위치 조정 단계에서 먼저 떨어져 주세요.';return;}loading.rotating=true;loading.notice='후방 방향 자동 정렬 중';updateRescue();}
function stopLoadingDriving(){if(!loadingActive())return;stopManual();loading.rotating=false;loading.notice=loading.sub===0?'정지 상태 · 위치 조정 완료 후 다음 단계로 이동하세요.':'정지 상태 · 필요하면 자동 정렬을 다시 실행하세요.';updateRescue();}
function bedReady(){return loadingActive()&&rescue.approach.complete;}
function toggleBedSlide(){if(!bedReady()||bed.moving!==null||manual.drive!=='STOP'||loading.rotating)return;if(loading.sub===2&&!bed.extended&&loadingReady()){bed.leveled=false;bed.moving=1;}else if(loading.sub===4&&bed.extended&&bed.boarded&&bed.leveled){bed.leveled=false;bed.moving=0;}updateRescue();}
function toggleBoarding(){if(!bedReady()||loading.sub!==3||!bed.extended||bed.moving!==null||!bed.leveled)return;bed.boarded=!bed.boarded;updateRescue();}
function stepLoading(dt){if(!loadingActive()||popupOpen||document.hidden)return;if(loading.rotating){const {delta,desired}=loadingMetrics();if(!Number.isFinite(delta)){loading.rotating=false;return;}const step=LOADING.turnRate*dt;if(Math.abs(delta)<=step){loading.m.heading=desired;loading.rotating=false;loading.notice='자동 정렬 완료';}else loading.m.heading+=Math.sign(delta)*step;}
 if(bed.moving!==null){
   const goal=bed.moving,targetPitch=goal===1?LOADING.boardingPitch:0;
   // 전개 시 후방 하향, 수납 시 먼저 수평 복귀. 가상 각도 제어.
   bed.roll=0;
   const error=targetPitch-bed.pitch, maxStep=LOADING.pitchRate*dt;
   bed.pitch=Math.abs(error)<=maxStep+1e-8?targetPitch:bed.pitch+Math.sign(error)*maxStep;
   if(goal===1||bed.pitch===0){bed.travel=clamp(bed.travel+Math.sign(goal-bed.travel)*dt/LOADING.slideSeconds,0,1);}
   if(Math.abs(goal-bed.travel)<1e-6&&bed.pitch===targetPitch){bed.travel=goal;bed.extended=goal===1;bed.moving=null;bed.leveled=true;}
 }
}
function updateBed(){const ready=bedReady();$('bed-slide').hidden=loading.sub===3;$('bed-board').hidden=loading.sub!==3;$('bed-slide').disabled=!ready||bed.moving!==null||!(loading.sub===2&&!bed.extended&&loadingReady()||loading.sub===4&&bed.extended&&bed.boarded&&bed.leveled);$('bed-board').disabled=!ready||loading.sub!==3||!bed.extended||!bed.leveled||bed.moving!==null;$('bed-roll').textContent=bed.roll+'°';$('bed-pitch').textContent=Number(bed.pitch.toFixed(1))+'°';$('bed-status').textContent=bed.moving===0&&bed.pitch!==0?'수평 복귀 중':bed.moving!==null?(bed.moving===1?'전개 중 ':'수납 중 ')+Math.round(bed.travel*100)+'%':bed.extended?'전개 완료':'수납 완료';$('bed-passenger').textContent=bed.boarded?'탑승 완료 (가상)':'미탑승';$('bed-lamd').textContent=bed.leveled?(bed.extended?'탑승 자세 유지 (Roll 0° / Pitch −5°, 가상)':'자동 수평 완료 (가상)'):bed.moving===1?'탑승 자세 제어 중 (가상)':bed.moving===0?'수평 복귀 및 수납 제어 중 (가상)':'대기';$('bed-slide').textContent=loading.sub===4?'베드 자동 수납':'베드 자동 전개';$('bed-board').textContent=bed.boarded?'탑승 취소':'요구조자 탑승 확인';$('bed-platform').setAttribute('transform',`translate(${bed.travel*105} 0)`);$('bed-side-platform').setAttribute('transform',`translate(${bed.travel*78} 0) rotate(${-bed.pitch} 110 31)`);$('bed-side-angle').textContent=`Pitch ${Number(bed.pitch.toFixed(1))}°`;$('bed-visual-label').textContent=bed.boarded?'탑승 완료':'BED';}
function updateLoadingPose(){if(!loadingActive()||loading.sub>1)return;const p=loadingPose(),m=loadingMetrics();drawMap('loading-map',[],{position:p.position,heading:p.heading,index:0},rescue.target);const svgRoot=$('loading-map').querySelector('svg');if(svgRoot&&p.position){const x=p.position.x,y=p.position.y,h=p.heading;svgRoot.append(svg('line',{x1:x,y1:y,x2:x-Math.cos(h)*LOADING.standOff,y2:y-Math.sin(h)*LOADING.standOff,stroke:'#9c62cf','stroke-width':6,'stroke-dasharray':'7 4'}));}
 $('loading-heading').textContent=((p.heading*180/Math.PI%360+360)%360).toFixed(0)+'° (사진 기준)';$('loading-delta').textContent=Number.isFinite(m.delta)?(m.delta*180/Math.PI).toFixed(1)+'°':'측정 불가';$('loading-state').textContent=loading.rotating?'자동 회전 중':loadingAligned()?'후방 정렬 완료':loading.notice||(loading.sub===0?'위치 조정 중':'정렬 대기');$('loading-align').disabled=loading.rotating||manual.drive!=='STOP'||m.distance<1e-6;$('loading-align').textContent=loadingAligned()?'자동 정렬 다시 실행':'자동 회전 시작';}
function advanceRescue(){if(!rescue.active||popupOpen)return;const a=rescue.approach,d=rescue.descent;if(a.running||d.running)return;if(manual.motion&&manual.motion!==loading.m)return;switch(rescue.step){case 0:rescue.step=1;break;case 1:{const first=a.route[0],next=a.route.find(p=>dist(first,p)>1e-6);beginMotion(a,a.route,Number.isFinite(a.heading)?a.heading:next?Math.atan2(next.y-first.y,next.x-first.x):0);rescue.step=2;break;}case 2:if(!a.complete)return;rescue.step=3;beginLoading();break;case 3:if(loading.rotating||manual.drive!=='STOP'||bed.moving!==null)return;switch(loading.sub){case 0:setLoadingSub(1);break;case 1:if(!loadingReady())return;setLoadingSub(2);break;case 2:if(!bed.extended||!bed.leveled)return;setLoadingSub(3);break;case 3:if(!bed.boarded)return;setLoadingSub(4);break;case 4:{if(!bed.boarded||bed.extended||bed.travel!==0||!bed.leveled)return;const pose=loadingPose(),plan=planManualRejoin(pose.position,pose.heading,getRecoveryPointId());if(!plan){alert('현재 위치에서 인계 지점까지 연결된 하산 경로가 없습니다.');return;}syncLoadingPose();if(loading.savedSpeed!==null){manual.speed=loading.savedSpeed;loading.savedSpeed=null;}rescue.returnRoute=plan.route;rescue.step=4;beginMotion(d,plan.route,pose.heading);break;}}break;case 4:if(!d.complete)return;rescue.step=5;break;case 5:rescue.step=6;break;default:finishRescue();return;}updateRescue();}

function updateRescue(){if(!rescue.active)return;const a=rescue.approach,d=rescue.descent;$("rescue-state").textContent=rescueSteps[rescue.step];$("rescue-message").textContent=rescue.step===2?"요구조자에게 접근 중":rescue.step===4?"등산로 입구로 하산 중":"다음 단계를 진행해 줘.";$("rescue-source").textContent=rescue.source;$("rescue-nearest").textContent=rescue.approachLabel||"-";if(rescue.step===1||rescue.step===2)drawMap("rescue-map",a.route,a.position?manualMapPosition(a):null,rescue.target);if(rescue.step===4)drawMap("descent-map",d.route,d.position?manualMapPosition(d):null);$("approach-status").textContent=a.complete?"접근 완료":manual.motion===a?"수동조종 중":a.paused?"일시정지":a.running?"접근 중":"대기";$("approach-next").textContent=a.route[a.index+1]?.name||"-";$("approach-percent").textContent=percent(a)+"%";$("approach-fill").style.width=percent(a)+"%";$("approach-pause").disabled=!a.running||manual.motion===a;$("approach-pause").textContent=a.paused?"접근 재개":"접근 일시정지";$("descent-state").textContent=d.complete?"입구 도착":manual.motion===d?"수동조종 중":d.paused?"일시정지":d.running?"하산 중":"대기";$("descent-next").textContent=d.route[d.index+1]?.name||"-";$("descent-percent").textContent=percent(d)+"%";$("descent-fill").style.width=percent(d)+"%";$("descent-pause").disabled=!d.running||manual.motion===d;$("descent-pause").textContent=d.paused?"하산 재개":"하산 일시정지";const r=d.running&&!d.paused?Math.round(Math.sin(percent(d)/10)*6):0,p=d.running&&!d.paused?Math.round(Math.cos(percent(d)/10)*8):0;$("terrain-angles").textContent=`${r}° / ${p}°`;$("bed-compensation").textContent=`${-r}° / ${-p}° (가상)`;updateBed();updateRescueStage();updateLoadingPose();} 
function updateRescueStage(){
  const k=rescue.step,a=rescue.approach,d=rescue.descent,sub=loading.sub,display=k===3?3+sub:k>3?k+4:k;
  if(displayedRescueStep!==display){displayedRescueStep=display;
    document.querySelectorAll('#rescue [data-rescue-stage]').forEach(el=>el.hidden=!el.dataset.rescueStage.split(' ').includes(String(k)));
    if(k===3){$('loading-pose-panel').hidden=sub>1;$('loading-align-controls').hidden=sub!==1;$('loading-bed-panel').hidden=sub<2;document.querySelector('#rescue .manual-panel').hidden=sub!==0;$('loading-pose-title').textContent=`F-4-${sub+1} ${loadingNames[sub]}`;$('loading-bed-title').textContent=`F-4-${sub+1} ${loadingNames[sub]}`;}
    $('rescue-approach-controls').hidden=k!==2;$('rescue-location-result').hidden=k!==1;$('rescue-map-title').textContent=k===1?'F-2 요구조자 위치 확인':'F-3 구조 접근';
    $('rescue-stage-count').textContent=`${display+1} / 11 단계`;$('rescue-stage-fill').style.width=`${(display+1)/11*100}%`;
    if(rescue.target)$('rescue-target-coords').textContent=`X ${rescue.target.x.toFixed(1)} / Y ${rescue.target.y.toFixed(1)}`;$('rescue-exit').hidden=k===6;if(page==='rescue')window.scrollTo(0,0);
  }
  const next=$('rescue-next');
  if(k===3){$('rescue-state').textContent=`F-4-${sub+1} ${loadingNames[sub]}`;$('rescue-message').textContent=['저속 수동조종으로 탑승 위치를 조정하세요.','차량 후방을 요구조자 쪽으로 자동 정렬하세요.','정차 상태에서 베드를 후방 전개하고 Pitch를 −5°로 조정합니다.','Pitch −5°를 유지하며 탑승 여부를 직접 확인하세요.','Pitch 0°로 복귀한 후 베드를 수납합니다.'][sub];
    const ready=[true,loadingReady(),bed.extended&&bed.leveled,bed.boarded,bed.boarded&&!bed.extended&&bed.travel===0&&bed.leveled][sub];
    next.disabled=popupOpen||loading.rotating||manual.drive!=='STOP'||bed.moving!==null||!ready;
    next.textContent=['위치 조정 완료 · 자동 정렬로','정렬 완료 · 베드 전개로','탑승 단계로','수납 단계로','하산 시작'][sub];
    $('rescue-action-hint').textContent=sub===0?'차량과 요구조자 사이의 거리를 약 1m 정도 확보해 주세요.':sub===1&&loadingMetrics().distance<1e-6?'위치가 겹쳐 방향을 계산할 수 없습니다. 위치 미세 조정으로 돌아가 주세요.':ready?'다음 단계로 이동할 수 있습니다.':['정지 후 다음 단계로 이동하세요.','자동 회전 완료 후 이동하세요.','전개 및 수평 제어 완료 후 이동하세요.','탑승 확인 버튼을 눌러 주세요.','수납 완료 후 하산할 수 있습니다.'][sub];return;
  }
  next.disabled=!!manual.motion||a.running||d.running||(k===2&&!a.complete)||(k===4&&!d.complete);next.textContent=['요구조자 위치 확인','구조 접근 시작','탑승 단계로','','구조대원 인계','인계 완료','완료 확인'][k];
  $('rescue-message').textContent=['구조 요청 확인','요구조자 위치와 접근 경로 확인',a.complete?'접근 완료':a.paused?'접근 일시정지':'요구조자에게 접근 중','',d.complete?'하산 완료':d.paused?'하산 일시정지':'등산로 입구로 하산 중','구조대원 인계 확인','구조 절차 완료'][k];
  $('rescue-action-hint').textContent=['위치 확인 단계로 이동하세요.','지도에서 위치를 확인한 뒤 접근을 시작하세요.',a.complete?'접근 완료 · 탑승 단계로 이동하세요.':'접근 완료 후 다음 단계가 활성화됩니다.','',d.complete?'하산 완료 · 인계 단계로 이동하세요.':'하산 완료 후 다음 단계가 활성화됩니다.','인계가 완료되면 확인하세요.','처음 화면으로 돌아갑니다.'][k];
}

function toggleApproachPause(){if(manual.motion||!rescue.approach.running)return;rescue.approach.paused=!rescue.approach.paused;updateRescue();}
function toggleDescentPause(){if(manual.motion||!rescue.descent.running)return;rescue.descent.paused=!rescue.descent.paused;updateRescue();}
function cancelRescue(){const a=rescue.approach,d=rescue.descent,wasA=a.paused,wasD=d.paused;a.paused=d.paused=true;ask("구조 종료","구조 시뮬레이션을 종료할까?",finishRescue,()=>{a.paused=wasA;d.paused=wasD;updateRescue();});}
function finishRescue(){haltAll();history=[];showPage("home",false);}
function haltAll(){clearManual();nav.active=false;nav.m=motion();rescue.active=false;rescue.approach=motion();rescue.descent=motion();rescue.returnRoute=[];resetBed();}
let last=performance.now();function loop(now){const dt=Math.min((now-last)/1000,.1);last=now;stepManual(dt);stepLoading(dt);if(nav.active){const done=stepMotion(nav.m,dt);if(page==="navigation")updateNavigation();if(done)ask("목적지 도착","가상 길안내가 완료됐어.",()=>{clearManual();nav.active=false;nav.m=motion();history=[];showPage("guide",false);},null,false);}if(rescue.active){let done=false;if(rescue.step===2)done=stepMotion(rescue.approach,dt);else if(rescue.step===4)done=stepMotion(rescue.descent,dt);if(page==="rescue")updateRescue();if(done)updateRescue();}refreshManualPanels();requestAnimationFrame(loop);}
// Manual driving is intentionally simulation-only. No motor commands are sent.
const manual={motion:null,position:null,heading:0,drive:"STOP",pointer:null,speed:25,note:""};
const driveMix={FORWARD:[1,1],REVERSE:[-1,-1],LEFT:[.7,1],RIGHT:[1,.7],BACK_LEFT:[-.7,-1],BACK_RIGHT:[-1,-.7],STOP:[0,0]};
const driveLabel={FORWARD:"직진",REVERSE:"후진",LEFT:"좌회전",RIGHT:"우회전",BACK_LEFT:"후진 좌회전",BACK_RIGHT:"후진 우회전",STOP:"정지"};
function currentDrivingMotion(){if(page==="navigation"&&nav.active&&nav.m.running)return nav.m;if(page==="rescue"&&rescue.active&&!bed.extended){if(loadingActive()&&loading.sub===0&&!loading.rotating&&bed.travel===0&&bed.moving===null)return loading.m;if(rescue.step===2&&rescue.approach.running)return rescue.approach;if(rescue.step===4&&rescue.descent.running)return rescue.descent;}return null;}
function stopManual(){manual.drive="STOP";manual.pointer=null;}
function clearManual(){stopManual();Object.assign(manual,{motion:null,position:null,note:""});}
function manualMapPosition(m){return manual.motion===m?{position:manual.position,index:m.index,traveledPosition:m.position,heading:manual.heading}:{position:m.position,index:m.index,heading:m.heading};}
function enterManual(){const m=currentDrivingMotion();if(!m||popupOpen||manual.motion)return;if(m===loading.m){Object.assign(manual,{motion:m,position:{...m.position},heading:m.heading,drive:"STOP",pointer:null,note:"탑승 위치 저속 조정 중 · 정지 후 다음 단계에서 자동 정렬을 실행하세요."});manual.speed=Math.min(manual.speed,LOADING.maxSpeed);refreshManualPanels();return;}const a=m.route[m.index],b=m.route[m.index+1];if(!a||!b||!m.position)return;m.paused=true;Object.assign(manual,{motion:m,position:{...m.position},heading:Number.isFinite(m.heading)?m.heading:Math.atan2(b.y-a.y,b.x-a.x),drive:"STOP",pointer:null,note:"자동 경로 진행을 일시정지했습니다."});refreshManualPanels();}
function stopDriving(){
  if(loadingActive()){stopLoadingDriving();return;}
  stopManual();
  const m=currentDrivingMotion();
  if(m){
    m.paused=true;
    if(!manual.motion)enterManual();
  }
  manual.note=manual.motion?"정지 상태입니다. 방향 버튼으로 수동조종하거나 자동주행을 선택해 경로를 재탐색하세요.":"정지 상태입니다.";
  refreshManualPanels();
}
/* 수동조종 이후 재탐색: 현재 위치, 차체 방위, 방향성 연결망, 원래 목적지를 함께 사용한다.
   연결망 밖에서 진입점까지의 구간은 시뮬레이션용 직선이며 실제 장애물 통과 가능성은 검증하지 않는다. */
function planManualRejoin(position,heading,goalId,tail=[]){
  if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.y))return null;
  const hasHeading=Number.isFinite(heading);
  const map=new Map(points.map(p=>[p.id,p])), paths=new Map(), candidates=[], gaps=[];
  if(!map.has(goalId))return null;
  function pathTo(id){if(!paths.has(id))paths.set(id,shortestPath(id,goalId));return paths.get(id);}
  function add(join,entry,rest,label){
    gaps.push(dist(position,join));
    if(!rest||!rest.length)return;
    const first={x:position.x,y:position.y,name:'RBM 현재 위치',manualRejoin:dist(position,join)>.0001};
    const route=[first,join,...rest,...tail].filter((p,i,arr)=>i===0||dist(p,arr[i-1])>.0001);
    // 일치하는 끝점의 ID/이름은 보존한다 (구조 및 목적지 표시용).
    if(route.length===1){route.push({...tail.at(-1)||rest.at(-1)});}
    else if(dist(route.at(-1),tail.at(-1)||rest.at(-1))<=.0001)route[route.length-1]={...tail.at(-1)||rest.at(-1)};
    const gap=dist(first,join),next=route.find((p,i)=>i>0&&dist(first,p)>.0001);
    const initial=hasHeading&&next?Math.abs(angleDifference(Math.atan2(next.y-first.y,next.x-first.x),heading)):0;
    const following=rest.find(p=>dist(join,p)>.0001);
    const merge=gap>.0001&&following?Math.abs(angleDifference(Math.atan2(following.y-join.y,following.x-join.x),Math.atan2(join.y-first.y,join.x-first.x))):0;
    const score=hasHeading?gap+75*initial+22*merge+.12*routeLength(route):routeLength(route);
    candidates.push({route,gap,score,initial,label,entryId:entry.id});
  }
  for(const p of points){
    const connected=edges.some(e=>(e.from===p.id&&map.has(e.to))||(e.to===p.id&&map.has(e.from)));
    if(connected||dist(position,p)<.0001)add(p,p,pathTo(p.id),`${pointNumber(p.id)}번 Waypoint`);
  }
  for(const e of edges){
    const a=map.get(e.from),b=map.get(e.to);if(!a||!b)continue;
    const dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy;if(l2<.0001)continue;
    const t=clamp(((position.x-a.x)*dx+(position.y-a.y)*dy)/l2,0,1);
    if(t<=.000001||t>=.999999)continue; // 끝점은 위의 Waypoint 후보에서 처리
    const join={x:a.x+t*dx,y:a.y+t*dy,name:`${pointNumber(a.id)}번 → ${pointNumber(b.id)}번 구간 진입`,rejoin:true};
    add(join,b,pathTo(b.id),join.name);
  }
  if(!candidates.length)return null;
  // 가장 가까운 연결망 주변에서 방향이 자연스러운 진입점을 우선한다.
  // 연결망까지의 절대 거리 제한은 없다. 60px은 후보 간 비교 폭이다.
  const minGap=Math.min(...gaps);
  return candidates.filter(c=>c.gap<=minGap+60).sort((a,b)=>a.score-b.score||a.gap-b.gap)[0]||null;
}
function resumeAuto(){
  if(loadingActive())return;
  if(!manual.motion||popupOpen)return;stopManual();const m=manual.motion;
  const approach=m===rescue.approach;
  const goal=m.route.at(-1);
  const plan=approach?rescuePath(manual.position,rescue.target,manual.heading,true):planManualRejoin(manual.position,manual.heading,goal?.id);
  if(!plan){manual.note="목적지까지 연결된 복귀 경로가 없습니다. 정지 상태에서 연결망을 확인하거나 수동조종을 계속하세요.";refreshManualPanels();return;}
  const heading=manual.heading;
  ask("자동주행 재개",`현재 RBM 위치와 진행 방향에서 경로를 다시 계산했습니다.\n진입: ${plan.label}\n목적지: ${plan.route.at(-1).name}\n새 경로 기준으로 진행률을 다시 계산합니다.\n연결망 밖 진입 구간은 시뮬레이션용 직선입니다. 장애물이 없는지 확인한 후 재개할까요?`,()=>{
    if(approach){rescue.returnRoute=plan.back;rescue.nearestIndex=plan.nearest;rescue.approachLabel=plan.label;}
    clearManual();beginMotion(m,approach?loadingApproachRoute(plan.route):plan.route,heading);refreshManualPanels();
  });
}
function stepManual(dt){if(!manual.motion||popupOpen||!currentDrivingMotion()||manual.drive==="STOP"||document.hidden)return;const [l,r]=driveMix[manual.drive];const speed=manual.motion.speed*Math.min(manual.speed,manual.motion===loading.m?LOADING.maxSpeed:40)/100;const angular=(l-r)*speed/32;const middle=manual.heading+angular*dt/2;const v=(l+r)*speed/2;manual.position.x=clamp(manual.position.x+Math.cos(middle)*v*dt,0,W);manual.position.y=clamp(manual.position.y+Math.sin(middle)*v*dt,0,H);manual.heading=(manual.heading+angular*dt)%(Math.PI*2);}
function refreshManualPanels(){const available=!!currentDrivingMotion(),active=!!manual.motion,positioning=loadingActive()&&loading.sub===0;document.querySelectorAll(".manual-panel").forEach(panel=>{const auto=panel.querySelector('[data-mode="auto"]'), man=panel.querySelector('[data-mode="manual"]');auto.className=active?"manual-mode-off":"manual-mode-on";man.className=active?"manual-mode-on":"manual-mode-off";auto.hidden=positioning;auto.textContent="자동주행";auto.disabled=positioning||!active||popupOpen;man.disabled=!available||active||popupOpen;panel.querySelector('.manual-state').textContent=active?`수동조종 · ${driveLabel[manual.drive]}`:"자동주행 / 대기";panel.querySelectorAll('[data-drive]').forEach(b=>{b.disabled=b.dataset.drive==="STOP"?false:(!active||!available||popupOpen);b.classList.toggle('held',active&&manual.drive!=="STOP"&&manual.drive===b.dataset.drive);});const slider=panel.querySelector('.manual-speed');slider.max=positioning?String(LOADING.maxSpeed):"40";slider.disabled=!active; if(Number(slider.value)!==manual.speed)slider.value=manual.speed;panel.querySelector('.manual-speed-value').textContent=manual.speed+"%";const mix=driveMix[manual.drive];panel.querySelector('.manual-wheel').textContent=`좌측 ${Math.round(mix[0]*manual.speed)}% / 우측 ${Math.round(mix[1]*manual.speed)}%`;panel.querySelector('.manual-note').textContent=active?(manual.note||"방향 버튼을 누르는 동안만 움직입니다. 자동주행을 선택하면 현재 위치와 방향 기준으로 경로를 다시 계산합니다."):available?"정지 버튼을 누르면 자동주행을 멈추고 수동조종 대기 상태로 전환합니다.":"현재 주행 대기 상태입니다.";});}
function initManualPanels(){document.querySelectorAll('.manual-panel').forEach(panel=>{panel.querySelector('[data-mode="manual"]').addEventListener('click',enterManual);panel.querySelector('[data-mode="auto"]').addEventListener('click',resumeAuto);panel.querySelector('.manual-speed').addEventListener('input',e=>{manual.speed=Number(e.target.value);refreshManualPanels();});panel.querySelectorAll('[data-drive]').forEach(b=>{const cmd=b.dataset.drive;if(cmd==="STOP"){b.addEventListener('click',stopDriving);return;}b.addEventListener('contextmenu',e=>e.preventDefault());b.addEventListener('pointerdown',e=>{if(!manual.motion||popupOpen||manual.pointer!==null||!currentDrivingMotion()||(e.pointerType==='mouse'&&e.button!==0))return;e.preventDefault();try{b.setPointerCapture(e.pointerId);}catch(err){return;}manual.pointer=e.pointerId;manual.drive=cmd;manual.note="";refreshManualPanels();});const release=e=>{if(manual.pointer===e.pointerId){stopManual();refreshManualPanels();}};['pointerup','pointercancel','lostpointercapture','pointerleave'].forEach(type=>b.addEventListener(type,release));});});window.addEventListener('pointerup',e=>{if(manual.pointer===e.pointerId)stopManual();});window.addEventListener('pointercancel',()=>stopManual());window.addEventListener('blur',()=>{stopManual();if(loadingActive())loading.rotating=false;});window.addEventListener('pagehide',()=>stopManual());document.addEventListener('visibilitychange',()=>{if(document.hidden){stopManual();if(loadingActive())loading.rotating=false;}});}

initManualPanels();renderAll();resetBed();requestAnimationFrame(loop);
/* MQTT 통신 검증 전용. 기존 시뮬레이션의 상태/경로/저장소와 분리. */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const endpoint = 'wss://t6611788.aka.eu-central-1.emqxsl.com:8084/mqtt';
  const library = 'https://cdn.jsdelivr.net/npm/mqtt@5.15.2/dist/mqtt.min.js';
  const staleMs = 6000;
  const GPS_FIX_STALE=5000;
  let mapKey="";
  let client = null, generation = 0, pending = false, connected = false, subscribed = false;
  let last = null, count = 0, logs = [], libPromise = null;
  let ackReady=false;
  const DIST_TOPIC='rbm/sensor/distance', DIST_NAMES=['FDMS','LDMS','RDMS','DDMS'], DIST_STALE=2000;
  const DIST_ERRORS=['NO_ECHO','ECHO_HIGH','OUT_OF_RANGE','WAIT'];
  let distanceReady=false, distanceSubFailed=false, distanceLast=null;
  const AUX_TOPIC='rbm/sensor/aux', AUX_STALE=3000;
  let auxReady=false,auxSubFailed=false,imuLast=null,thermalLast=null;
  let heatHoldKnown=null,heatMetaAt=0,heatPacketMs=0,heatEvent=null,heatReview='',heatAlertSeen=false;
  const eventCells=Array.from({length:64},()=>{const c=document.createElement('div');c.style.cssText='aspect-ratio:1;display:grid;place-items:center;font-size:clamp(9px,2.5vw,13px);border-radius:3px';el('heat-event-grid').append(c);return c;});
  function thermalGate(){ return ''; } // AMG monitor only
  function setHeatReview(value){heatReview=value;renderAux();}
  el('heat-yes').addEventListener('click',()=>setHeatReview('사용자 확인: 쓰러진 사람 · 현장 안전 확인 및 구조 요청 필요'));
  el('heat-no').addEventListener('click',()=>setHeatReview('사용자 확인: 사람 아님 · 현장 확인 후 잠금 해제 필요'));
  el('heat-unsure').addEventListener('click',()=>setHeatReview('사용자 확인: 판단 보류 · 정지 유지'));
  const thermalCells=Array.from({length:64},(_,i)=>{
    const c=document.createElement('div');c.textContent='—';c.style.cssText='aspect-ratio:1;display:grid;place-items:center;font-size:clamp(9px,2.5vw,13px);background:#dce3df;color:#35443b;border-radius:3px';
    c.setAttribute('aria-label','픽셀 '+(i+1)+' 수신 전');el('thermal-grid').append(c);return c;
  });
  function resetAux(){auxReady=false;auxSubFailed=false;imuLast=null;thermalLast=null;heatHoldKnown=null;heatMetaAt=0;heatPacketMs=0;}
  function validAuxTime(t){return Number.isSafeInteger(t)&&Date.now()-t>=-1000&&Date.now()-t<AUX_STALE;}
  function acceptAux(payload,packet){
    if(packet?.retain||!auxReady)return;
    let d;try{d=JSON.parse(payload.toString());}catch(e){return;}
    if(!d||!d.imu||!d.thermal)return;
    const i=d.imu,t=d.thermal;
    if(i.status==='UNKNOWN')imuLast=null;
    else if(i.status==='OK'&&validAuxTime(i.sample_ms)&&[i.roll,i.pitch,i.yaw].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=360)&&(!imuLast||i.sample_ms>imuLast.sample_ms))imuLast={...i,received:performance.now()};
    if(t.status==='UNKNOWN')thermalLast=null;
    else if(t.status==='OK'&&validAuxTime(t.sample_ms)&&Array.isArray(t.q4)&&t.q4.length===64&&t.q4.every(v=>Number.isInteger(v)&&v>=-80&&v<=400)&&(!thermalLast||t.sample_ms>thermalLast.sample_ms))thermalLast={...t,received:performance.now()};
    if(typeof d.heat_hold==='boolean'&&validAuxTime(d.packet_ms)&&d.packet_ms>heatPacketMs){
      const was=heatHoldKnown;heatHoldKnown=d.heat_hold;heatMetaAt=performance.now();heatPacketMs=d.packet_ms;
      if(d.heat_hold){
        const key=Number.isSafeInteger(t.event_ms)&&t.event_ms>0?t.event_ms:null;
        if(!heatAlertSeen||(key!==null&&heatEvent?.key!==key)){heatReview='';heatAlertSeen=true;}
        if(key!==null){
          let frame=null;
          if(typeof t.event_hex==='string'&&/^[0-9a-f]{192}$/i.test(t.event_hex)){
            frame=Array.from({length:64},(_,n)=>{const v=parseInt(t.event_hex.slice(n*3,n*3+3),16);return (v>=2048?v-4096:v)/4;});
          }
          heatEvent={key,row:t.er,col:t.ec,mean:t.event_mean,frame:frame||(heatEvent?.key===key?heatEvent.frame:null)};
        }
        if(was!==true&&(active||armed||unlocked||action))localLock();
      }else{heatAlertSeen=false;heatReview="";}
    }
    renderAux();
  }
  function renderAux(){
    const live=x=>connected&&auxReady&&x&&validAuxTime(x.sample_ms)&&performance.now()-x.received<AUX_STALE;
    const status=x=>!connected?'연결 전':auxSubFailed?'구독 실패':!auxReady?'구독 대기':live(x)?'실시간 수신':x?'데이터 만료':'측정 불가 / 수신 대기';
    const iOK=live(imuLast),tOK=live(thermalLast);
    badge('imu-state',status(imuLast),iOK?'ok':'warn');badge('thermal-state',status(thermalLast),tOK?'ok':'warn');
    for(const k of ['roll','pitch','yaw'])el('imu-'+k).textContent=iOK?imuLast[k].toFixed(1)+'°':'—';
    el('imu-cal').textContent=iOK?'베드 Roll/Pitch 직접 측정 · 소프트웨어 영점 보정 미사용':'베드 각도 데이터 수신 대기';
    const values=tOK?thermalLast.q4.map(v=>v/4):null;
    el('heat-threshold').textContent=tOK&&Number.isFinite(thermalLast.mean)?`배열 평균 ${thermalLast.mean.toFixed(2)}°C · 고온 기준 > ${(thermalLast.mean+2).toFixed(2)}°C`:'평균 / 감지 기준: —';
    el('heat-alert').hidden=true;
    el('heat-title').textContent=heatHoldKnown===true&&performance.now()-heatMetaAt<AUX_STALE?'쓰러진 사람 의심 · 안전 잠금':'쓰러진 사람 의심 · 이전 경고 (현재 잠금 상태 미확인)';
    el('heat-evidence').textContent=heatEvent&&Number.isFinite(heatEvent.mean)&&Number.isInteger(heatEvent.row)&&Number.isInteger(heatEvent.col)?`감지 당시 5×2 시작: ${heatEvent.row+1}행 ${heatEvent.col+1}열 · 평균 ${heatEvent.mean.toFixed(2)}°C. 실제 정지는 현장 확인 필요.`:'고온 영역 후보 감지. 실제 정지는 현장 확인 필요.';
    el('heat-review').textContent=heatReview||'사용자 확인 대기';
    eventCells.forEach((c,n)=>{
      const v=heatEvent?.frame?.[n],valid=Number.isFinite(v),r=Math.floor(n/8),col=n%8;
      c.textContent=valid?v.toFixed(1):'—';c.style.background=valid?`hsl(${240*(1-Math.max(0,Math.min(1,(v-20)/20)))},85%,38%)`:'#dce3df';c.style.color=valid?'white':'#35443b';
      const hit=valid&&r>=heatEvent.row&&r<heatEvent.row+2&&col>=heatEvent.col&&col<heatEvent.col+5;
      c.style.boxShadow=hit?'inset 0 0 0 3px #ffe34b':'none';
    });
    el('thermal-range').textContent=values?`최저 ${Math.min(...values).toFixed(2)}°C / 최고 ${Math.max(...values).toFixed(2)}°C`:'최저 — / 최고 —';
    thermalCells.forEach((c,n)=>{
      const v=values?values[n]:null;c.textContent=v===null?'—':v.toFixed(1);
      c.style.background=v===null?'#dce3df':`hsl(${240*(1-Math.max(0,Math.min(1,(v-20)/20)))},85%,38%)`;
      const rr=Math.floor(n/8),cc=n%8,r0=thermalLast?.r,c0=thermalLast?.c;
      const hot=tOK&&Number.isInteger(r0)&&Number.isInteger(c0)&&r0>=0&&r0<=6&&c0>=0&&c0<=3&&rr>=r0&&rr<r0+2&&cc>=c0&&cc<c0+5;
      c.style.boxShadow=hot?'inset 0 0 0 3px #ffe34b':'none';
      c.style.color=v===null?'#35443b':'white';c.setAttribute('aria-label',`픽셀 ${n+1}: ${v===null?'측정 불가':v+'도'}`);
    });
  }

  function resetDistance(){distanceReady=false;distanceSubFailed=false;distanceLast=null;}
  const DDMS_BASE_CM=57, DDMS_WARN_CM=120, DDMS_STOP_CM=150;
  const GUARD_RULES={F:['DDMS','FDMS'],L:['DDMS','FDMS','LDMS'],R:['DDMS','FDMS','RDMS'],BL:['DDMS','LDMS'],BR:['DDMS','RDMS'],B:['DDMS']};
  const distanceBlocked=(n,v)=>n==='DDMS'?v>=DDMS_STOP_CM:v<=(n==='FDMS'?20:15);
  const GUARD_LABELS={F:'전진',L:'좌회전',R:'우회전',BL:'후진 좌회전',BR:'후진 우회전',B:'후진'};
  function guardReason(cmd){
    const heat=thermalGate();if(heat)return heat;
    if(autoCommands.has(cmd)){
      if(!el('auto-confirm').checked)return '시험 준비 확인 필요';
      if(cmd==='AUTO'&&!parseAutoRoute())return 'Waypoint 형식 확인';
      if(cmd==='LEVEL'&&!el('bed-load-confirm').checked)return '베드 전개 및 하중 확인 필요';
      // ESP checks strict live sensor/heading/actuator prerequisites independently.
      if(cmd==='SB_EXTEND'||cmd==='SB_RETRACT'){
        if(!connected||!distanceReady||!distanceLast||distanceLast.guard!==2||Math.max(performance.now()-distanceLast.received,Date.now()-distanceLast.sample)>=DIST_STALE)return 'DDMS 데이터 대기/만료';
        if(distanceLast.status.DDMS==='NO_ECHO')return 'DDMS NO_ECHO · 베드 구동 제한';
        if(distanceLast.status.DDMS!=='OK')return 'DDMS 측정 불가';
        if(distanceLast.values.DDMS>=DDMS_STOP_CM)return 'DDMS 제한';
        return '';
      }
      if(!distanceLast||Math.max(performance.now()-distanceLast.received,Date.now()-distanceLast.sample)>=DIST_STALE||distanceLast.guard!==2)return '거리 데이터 대기/만료';
      for(const n of cmd==='AUTO'?DIST_NAMES:['DDMS'])if(distanceLast.status[n]!=='OK')return n+' 유효 측정 필요';
      if(distanceLast.values.DDMS>=DDMS_STOP_CM)return 'DDMS 제한';
      return '';
    }
    if(!connected||!distanceReady||!distanceLast||distanceLast.guard!==2||Math.max(performance.now()-distanceLast.received,Date.now()-distanceLast.sample)>=DIST_STALE)return '7-E 센서 데이터 대기/만료 또는 버전 불일치';
    if(['B','BL','BR'].includes(cmd)&&!el('rear-clear-confirm').checked)return '후방 확인 체크 필요 (후방 센서 없음)';
    for(const n of GUARD_RULES[cmd]||[]){
      if(n==='DDMS'&&distanceLast.status[n]==='NO_ECHO')return 'DDMS NO_ECHO · 낭떠러지/센서 이상 가능성';
      if(distanceLast.status[n]==='NO_ECHO')continue;
      if(distanceLast.status[n]!=='OK')return n+' 측정 불가';
      if(distanceBlocked(n,distanceLast.values[n]))return n+(n==='DDMS'?' 지면 거리 초과':' 장애물');
    }
    return '';
  }
  function renderGuard(){
    const blocked=Object.keys(GUARD_RULES).filter(c=>guardReason(c));
    el('guard-state').textContent=(blocked.length? '제한: '+blocked.map(c=>GUARD_LABELS[c]+'('+guardReason(c)+')').join(' / '):'표시 기준 제한 없음')+' · DDMS NO_ECHO 차단 / 전방·측면 NO_ECHO는 장애물 미검출만 의미';
  }
  function renderDistance(){
    const age=distanceLast?Math.max(performance.now()-distanceLast.received,Date.now()-distanceLast.sample):Infinity;
    const live=connected&&distanceReady&&age<DIST_STALE;
    const label=!connected?'연결 전':distanceSubFailed?'구독 실패':!distanceReady?'구독 대기':!distanceLast?'센서 수신 대기':!live?'데이터 만료':distanceLast.guard!==2?'7-E 버전 불일치':'실시간 수신';
    badge('dist-state',label,live?'ok':distanceSubFailed||distanceLast&&!live?'warn':'idle');
    for(const n of DIST_NAMES){
      const good=live&&distanceLast.status[n]==='OK';
      const near=good&&distanceBlocked(n,distanceLast.values[n]);
      const warn=good&&n==='DDMS'&&!near&&distanceLast.values[n]>=DDMS_WARN_CM;
      const status=live?(near?(n==='DDMS'?'지면 거리 초과 · 전체 제한':'장애물 제한'):warn?'지면 거리 주의':distanceLast.status[n]):label;
      el('dist-'+n+'-value').textContent=good?distanceLast.values[n].toFixed(1)+' cm':'—';
      el('dist-'+n+'-status').textContent=status;
      el('dist-'+n).dataset.tone=good&&!near&&!warn&&distanceLast.guard===2?'ok':live||distanceSubFailed||distanceLast?'warn':'idle';
    }
    el('dist-meta').textContent=distanceLast?`scan ${distanceLast.scan} · ${stamp(distanceLast.sample)} 측정 · ${Math.max(0,Math.round(age))}ms 경과`:'측정 데이터 없음';
  }
  function acceptDistance(payload,packet){
    if(packet?.retain||!distanceReady)return;
    let d;try{d=JSON.parse(payload.toString());}catch(e){return;}
    if(!d||!Number.isSafeInteger(d.scan)||d.scan<1||!Number.isSafeInteger(d.sample_ms)||!d.status)return;
    const age=Date.now()-d.sample_ms;
    if(age>=DIST_STALE||age < -1000)return;
    if(distanceLast&&d.sample_ms<=distanceLast.sample)return;
    const values={},status={};
    for(const n of DIST_NAMES){
      const st=d.status[n],v=d[n];
      if(st==='OK'){if(typeof v!=='number'||!Number.isFinite(v)||v<2||v>400)return;values[n]=v;}
      else {if(!DIST_ERRORS.includes(st)||v!==null)return;values[n]=null;}
      status[n]=st;
    }
    distanceLast={values,status,scan:d.scan,sample:d.sample_ms,received:performance.now(),guard:d.obstacle_guard};render();
  }
  let session='', seq=0, unlocked=false, armed=false, active=null, action=null, lastIdleAck=0, nextDriveAt=0;
  const WEB_ACK_LIMIT=1500, IDLE_ACK_LIMIT=2500, STOP_DWELL=900;
  const sent=new Map();
  const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
  const autoCommands=new Set(['AUTO','LEVEL','SB_EXTEND','SB_RETRACT']);
  function parseAutoRoute(){
    const lines=el('auto-route').value.trim().split(/\r?\n/).filter(s=>s.trim());
    if(lines.length<1||lines.length>10)return null;
    const route=[];for(const line of lines){const p=line.split(',').map(s=>s.trim());if(p.length!==2||p.some(s=>!s||!/^[-+]?\d+(?:\.\d+)?$/.test(s)))return null;
      const a=Number(p[0]),b=Number(p[1]);if(!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a)>90||Math.abs(b)>180)return null;route.push([a,b]);}return route;
  }
  const pwm={F:[255,255],B:[-160,-160],L:[179,255],R:[255,179],BL:[-179,-255],BR:[-255,-179]};
  const ready=()=>connected&&ackReady&&!!client?.connected;
  const actualButtons=()=>Array.from(document.querySelectorAll('[data-real]'));
  function clearHold(){if(active){clearInterval(active.timer);active=null;}el('real-pwm').textContent='목표 PWM: 0 / 0 (정지 요청/미측정)';}
  function clearArm(){armed=false;lastIdleAck=0;}
  function clearAction(){if(action)clearTimeout(action.timer);action=null;}
  function localLock(){clearHold();clearArm();clearAction();unlocked=false;nextDriveAt=0;el('bed-load-confirm').checked=false;el('rear-clear-confirm').checked=false;}
  function fail(label){log('오류: '+label);localLock();badge('mq-ack-state',label,'warn');el('real-state').textContent=label;render();}

  const stamp = t => new Date(t).toLocaleTimeString('ko-KR', {hour12:false});
  function log(message) {
    logs.unshift(`${stamp(Date.now())}  ${message}`);
    logs = logs.slice(0, 40);
    el('mq-log').textContent = logs.join('\n');
  }
  function badge(id, label, type='idle') {
    const n=el(id); n.textContent=label; n.dataset.tone=type;
  }
  function render() {
    renderDistance();renderGuard();renderAux();
    el('mq-connect').disabled = pending || !!client;
    el('mq-disconnect').disabled = !pending && !client;
    el('mq-password').disabled = pending || !!client;
    el('mq-stop').disabled=!ready();el('real-allstop').disabled=!ready();
    el('real-reset').disabled=!ready()||!!action||!!active||armed||unlocked||!!thermalGate();
    el('real-arm').disabled=!ready()||!unlocked||armed||!!action||!!active||!!thermalGate();
    actualButtons().forEach(b=>{b.disabled=!ready()||!armed||!!action||(!active&&performance.now()<nextDriveAt)||(!!active&&active.cmd!==b.dataset.real)||(!active&&!!guardReason(b.dataset.real));b.title=guardReason(b.dataset.real)||(['B','BL','BR'].includes(b.dataset.real)?'DDMS 검사 + 후방 확인 체크 필요 · 후방 센서 없음':'ESP에서 최신 센서값 재검사');b.classList.toggle('held',active?.cmd===b.dataset.real);});
    for(const id of ['auto-route','rear-clear-confirm','bed-load-confirm','auto-confirm'])el(id).disabled=!!active||!!action;
    el('real-state').textContent=active?`주행 요청 중: ${active.cmd} · 버튼 유지 중`:action?`${action.cmd} ACK 대기`:armed?(performance.now()<nextDriveAt?'정지 후 방향 전환 대기':'주행 허가됨 · 방향 버튼을 누르세요'):unlocked?'정지 요청 상태 · 다시 ARM':'잠금 / 잠금 해제 필요';
    const age=last?performance.now()-last.mono:Infinity;
    const fresh=!!last&&connected&&subscribed&&age<staleMs;
    const valid=fresh&&last.status==='VALID'&&last.fix&&Math.max(Date.now()-last.sample_ms,last.initialAge+age)<GPS_FIX_STALE;
    if(!last)badge('mq-gps-state',connected&&subscribed?'GPS 수신 대기':'수신 전');
    else if(!fresh)badge('mq-gps-state','GPS 수신 지연 / 연결 끊김','warn');
    else if(valid)badge('mq-gps-state','GPS Fix 정상','ok');
    else badge('mq-gps-state',({NO_DATA:'GPS UART 데이터 없음',NMEA_WAIT:'NMEA 문장 확인 중',NO_FIX:'위성 위치 Fix 대기',STALE:'GPS 위치 오래됨',VALID:'GPS 위치 오래됨'})[last.status]||'GPS 확인 필요','warn');
    el('mq-kind').textContent=fresh?'NEO-6M 실측 GPS':'-';
    el('mq-lat').textContent=valid?last.lat.toFixed(6):'-';
    el('mq-lon').textContent=valid?last.lon.toFixed(6):'-';
    const fmt=(v,n=0,unit='')=>typeof v==='number'&&Number.isFinite(v)?v.toFixed(n)+unit:'-';
    el('mq-sat').textContent=fresh?fmt(last.satellites):'-';
    el('mq-hdop').textContent=fresh?fmt(last.hdop,2):'-';
    el('mq-alt').textContent=valid?fmt(last.altitude_m,1,' m'):'-';
    el('mq-speed').textContent=valid?fmt(last.speed_kmh,1,' km/h'):'-';
    el('mq-gps-chars').textContent=fresh?fmt(last.chars):'-';
    el('mq-gps-checksum').textContent=fresh?`${fmt(last.checksum_ok)} / ${fmt(last.checksum_fail)}`:'-';
    el('mq-last').textContent=last?`${stamp(last.at)} (${Math.max(0,Math.floor(age/1000))}초 전)`:'-';
    el('mq-count').textContent=String(count);
    renderRbmMap(valid?last:null);
    const g=liveGPS.last;
    el('mq-user-location').textContent=g?`이 기기 위치: ${g.lat.toFixed(6)}, ${g.lon.toFixed(6)} · ${stamp(g.timestamp)} (길안내에서 수신한 값)`:'아직 이용객 GPS 수신 전. 길안내 화면의 내 위치 표시 시작을 이용하세요.';
  }
  function note(message){el('mq-note').textContent=message;}
  function loadLibrary(){
    if(window.mqtt?.connect)return Promise.resolve(window.mqtt);
    if(libPromise)return libPromise;
    libPromise=new Promise((resolve,reject)=>{
      const s=document.createElement('script'); s.src=library; s.async=true;
      const timer=setTimeout(()=>{s.remove();reject(new Error('MQTT.js 로딩 시간 초과'));},15000);
      s.onload=()=>{clearTimeout(timer);window.mqtt?.connect?resolve(window.mqtt):reject(new Error('MQTT.js 초기화 실패'));};
      s.onerror=()=>{clearTimeout(timer);s.remove();reject(new Error('MQTT.js 다운로드 실패'));};
      document.head.append(s);
    }).catch(e=>{libPromise=null;throw e;});
    return libPromise;
  }
  function resetAckConnection(){resetDistance();resetAux();ackReady=false;localLock();sent.clear();session='';seq=0;}
  function disconnect(message='사용자 연결 해제'){
    if(ready()) emergency();
    generation++; const old=client; client=null;pending=false;connected=false;subscribed=false;resetAckConnection();
    if(old){try{old.end(true);}catch(e){}}
    el('mq-password').value='';badge('mq-broker-state','연결 안 됨');note(message);log(message);render();
  }
  function renderRbmMap(g){
    const img=el('mq-rbm-photo'),overlay=el('mq-rbm-overlay'),note=el('mq-rbm-map-note');
    if(img.getAttribute('src')!==photoURL)img.setAttribute('src',photoURL);
    overlay.setAttribute('viewBox',`0 0 ${W} ${H}`);
    const p=g?projectGPS(g):null;
    const inMap=p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=W&&p.y>=0&&p.y<=H;
    note.textContent=!g?'유효한 RBM GPS Fix 대기':!p?'지도 보정 필요: GPS 등록 Waypoint 최소 2개':!inMap?'RBM 위치가 보정된 사진 지도 범위 밖입니다.':'실측 RBM 위치 · 사진 보정 및 GPS 오차 포함 (자동 시험과 별도 표시)';
    const key=inMap?`${p.x},${p.y}`:'';
    if(key===mapKey)return;mapKey=key;overlay.replaceChildren();
    if(inMap){overlay.append(svg('circle',{cx:p.x,cy:p.y,r:12,fill:'#b45309',stroke:'#fff','stroke-width':3}),svg('text',{class:'gps-label',x:p.x,y:p.y-22},'RBM 실측'));}
  }
  function acceptGPS(payload,packet){
    if(packet?.retain||!subscribed){log('이전 Retain / 구독 전 GPS 무시');return;}
    let d;try{d=JSON.parse(payload.toString());}catch(e){log('GPS JSON 형식 오류');return;}
    const finite=v=>typeof v==='number'&&Number.isFinite(v);
    const at=Date.now();
    if(!d||d.simulated!==false||!['NO_DATA','NMEA_WAIT','NO_FIX','VALID','STALE'].includes(d.status)||
       !finite(d.packet_ms)||at-d.packet_ms>=staleMs||d.packet_ms-at>1000||typeof d.fix!=='boolean'||d.fix!==(d.status==='VALID')){log('GPS 실측 형식 / 패킷 시각 오류');return;}
    if(d.fix&&(!finite(d.lat)||!finite(d.lon)||Math.abs(d.lat)>90||Math.abs(d.lon)>180||!finite(d.sample_ms)||!finite(d.age_ms)||d.age_ms<0||d.age_ms>=3000||d.sample_ms>d.packet_ms+1000||at-d.sample_ms>=GPS_FIX_STALE||d.sample_ms-at>1000)){log('GPS 좌표 / Fix 시각 오류');last=null;render();return;}
    last={...d,at,mono:performance.now(),initialAge:d.fix?Math.max(0,at-d.sample_ms,d.age_ms):0};count++;
    log(`RX rbm/gps · ${d.status}${d.fix?` · ${d.lat}, ${d.lon}`:''}`);render();
  }
  function send(cmd,track=false){
    if(!ready())return false;
    const id=hex(), payload={protocol:2,command:cmd,request_id:id,session,seq:++seq,issued_ms:Date.now()};
    if(cmd==='AUTO'){if(!active?.route)return false;payload.route=active.route;payload.load_present=active.loadPresent;}
    if(cmd==='LEVEL')payload.load_present=active?.loadPresent===true;
    if(['B','BL','BR'].includes(cmd))payload.rear_clear=active?.rearClear===true;
    const item={cmd,at:performance.now(),seq:payload.seq};sent.set(id,item);
    for(const [k,v] of sent)if(performance.now()-v.at>5000)sent.delete(k);
    if(track){clearAction();action={id,cmd,timer:setTimeout(()=>{if(action?.id===id){fail('ACK 시간 초과 · 실행 미확인');emergency();}},2500)};}
    if(cmd!=='IDLE'){el('mq-command-preview').textContent=JSON.stringify(payload);el('mq-tx').textContent=cmd+' 송신 요청 · 실행 미확인';
    log(`TX ${cmd} · seq=${payload.seq} · issued_ms=${payload.issued_ms}`);}
    try{client.publish('rbm/cmd/drive',JSON.stringify(payload),{qos:0,retain:false},err=>{if(err){fail('송신 실패');emergency();}});}catch(e){fail('송신 실패');return false;}
    render();return true;
  }
  function stop(reason='OTHER'){
    const elapsed=active?Math.round(performance.now()-active.at):0;
    const detail=`STOP 원인: ${reason} / 버튼 유지: ${elapsed}ms`;
    log(detail);el('real-stop-debug').textContent=detail;
    const wasAuto=active&&autoCommands.has(active.cmd);if(wasAuto){emergency(reason);return;}
    clearHold();clearAction();if(ready()){if(!send('STOP',true))emergency('STOP_SEND_FAILED');}else{localLock();render();}
  }
  function emergency(reason='SAFETY'){
    const elapsed=active?Math.round(performance.now()-active.at):0;
    const detail=`ALLSTOP 원인: ${reason} / 버튼 유지: ${elapsed}ms`;
    log(detail);el('real-stop-debug').textContent=detail;
    localLock();if(ready()){
      // No recursive publish-error handler for the final safety message.
      const id=hex(),payload={protocol:2,command:'ALLSTOP',request_id:id,session,seq:++seq,issued_ms:Date.now()};
      sent.set(id,{cmd:'ALLSTOP',at:performance.now(),seq});
      try{client.publish('rbm/cmd/drive',JSON.stringify(payload),{qos:0,retain:false});}catch(e){}
      el('mq-command-preview').textContent=JSON.stringify(payload);el('mq-tx').textContent='ALLSTOP 송신 시도 · 정지 실측 필요';
    }render();}
  function acceptAck(payload,packet){
    if(packet?.retain)return;let d;try{d=JSON.parse(payload.toString());}catch(e){return;}
    if(!d)return;
    const item=sent.get(d.request_id), own=!!session&&d.session===session;
    if(!item&&!own)return;
    if(d.source==='ESP32'&&d.status==='fault'){el('auto-status').textContent='정지 / '+d.reason+' (실측 아님)';localLock();if(d.reason==='THERMAL_PERSON_CANDIDATE'){heatHoldKnown=true;heatMetaAt=performance.now();if(!heatAlertSeen){heatReview='';heatAlertSeen=true;}}if(/^(OBSTACLE_|SENSOR_|CLIFF_)/.test(d.reason||''))el('guard-event').textContent='최근 거리 안전 잠금: '+d.reason+' · 웹 잠금 해제부터 재시작';log('안전 잠금: '+d.reason);badge('mq-ack-state','안전 잠금 · '+d.reason,'warn');render();return;}
    if(d.source==='ESP32'&&d.status==='rejected'){
      log('ESP 거부: '+(item?.cmd||d.command||'-')+' / '+d.reason);
      if(item&&(action?.id===d.request_id||(active&&item.cmd===active.cmd&&item.at>=active.at)||(armed&&item.cmd==='IDLE'&&!active&&!action))){fail('거부: '+d.reason);emergency();}return;
    }
    if(d.source==='ESP32'&&d.status==='received'&&item){if(item.cmd==='IDLE')return;badge('mq-esp-state','수신 확인','ok');el('mq-esp-rtt').textContent=Math.round(performance.now()-item.at)+' ms';return;}
    if(d.source!=='UNO'||d.status!=='received'||d.reported_by!=='ESP32')return;
    if(item?.cmd==='IDLE'){sent.delete(d.request_id);if(own&&d.reason==='IDLE'&&d.armed===true&&!active&&!action&&armed)lastIdleAck=performance.now();return;}
    if(item){badge('mq-ack-state',d.reason+' · 실행 미검증','ok');el('mq-ack-rtt').textContent=Math.round(performance.now()-item.at)+' ms';log('UNO ACK '+item.cmd+' '+d.reason);sent.delete(d.request_id);}
    if(action?.id===d.request_id){const cmd=action.cmd;clearAction();
      if(cmd==='RESETSTOP'&&d.reason==='RESET'&&own){unlocked=true;clearArm();}
      else if(cmd==='ARM'&&d.reason==='ARMED'&&own&&d.armed===true){armed=true;lastIdleAck=performance.now();send('IDLE');}
      else if(cmd==='STOP'){clearHold();if(own&&d.reason==='STOP'&&d.armed===true&&d.unlocked===true){armed=true;lastIdleAck=performance.now();nextDriveAt=performance.now()+STOP_DWELL;send('IDLE');setTimeout(render,STOP_DWELL+10);}else{localLock();}}
    }
    if(own&&d.reason==='STOP'&&!d.request_id){log('ESP 자체 STOP ACK 수신');clearHold();clearArm();clearAction();}
    if(d.reason==='LOCKED'&&(own||item?.cmd==='ALLSTOP')&&!(active&&item?.cmd===active.cmd&&['SB_EXTEND','SB_RETRACT'].includes(active.cmd)))localLock();
    if(active&&item?.cmd===active.cmd&&item.at>=active.at&&own&&(d.reason==='DRIVE'||(autoCommands.has(active.cmd)&&['STOP','IDLE','PAIR_STARTED','PAIR_KEEP','LOCKED'].includes(d.reason)))){
      active.lastAck=performance.now();if(autoCommands.has(active.cmd))el('auto-status').textContent=`${d.auto_state||'START'} · ${d.reason} · WP ${Math.min((d.wp_index||0)+1,d.wp_count||0)}/${d.wp_count||0} (실측 아님)`;
    }
    render();
  }
  async function connect(){
    if(client||pending)return;
    if(!(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1'||location.hostname==='[::1]')){
      note('비밀번호 보호를 위해 HTTPS 또는 localhost에서 열어 주세요.');return;
    }
    const password=el('mq-password').value;
    if(!password){note('rbm_web 계정 비밀번호를 입력하세요.');el('mq-password').focus();return;}
    el('mq-password').value=''; pending=true; last=null;count=0; const ticket=++generation;
    badge('mq-broker-state','연결 준비 중','warn');note('MQTT.js를 불러오는 중…');render();
    try{
      const mqtt=await loadLibrary();if(ticket!==generation)return;
      const id='rbm_web_ui_'+Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>v.toString(16).padStart(2,'0')).join('');
      const c=mqtt.connect(endpoint,{clientId:id,username:'rbm_web',password,protocolVersion:4,clean:true,keepalive:30,connectTimeout:12000,reconnectPeriod:15000,reconnectOnConnackError:false,queueQoSZero:false,resubscribe:false});
      client=c;pending=false;const current=()=>client===c&&ticket===generation;
      badge('mq-broker-state','연결 중','warn');note('EMQX 인증 및 TLS 연결 중…');render();
      c.on('connect',()=>{
        if(!current())return;connected=true;subscribed=false;resetAckConnection();session=hex();last=null;
        badge('mq-broker-state','서버 연결됨','ok');note('GPS 및 ACK 구독 권한 확인 중…');log('MQTT 연결 성공');render();
        c.subscribe(['rbm/gps','rbm/ack'],{qos:0},(err,granted)=>{
          if(!current()||!c.connected)return;
          subscribed=!err&&Array.isArray(granted)&&granted.some(g=>g.topic==='rbm/gps'&&g.qos<128);
          ackReady=!err&&Array.isArray(granted)&&granted.some(g=>g.topic==='rbm/ack'&&g.qos<128);
          note(subscribed&&ackReady?'GPS / ACK 구독 완료 · ESP32 데이터 대기':'GPS 또는 ACK 구독 실패 · Authorization의 rbm_web 권한 확인');log(subscribed?'SUB rbm/gps 성공':'SUB rbm/gps 실패');log(ackReady?'SUB rbm/ack 성공':'SUB rbm/ack 실패');render();
        });
        // Separate subscription: telemetry permission failure cannot disable drive ACK.
        c.subscribe(DIST_TOPIC,{qos:0},(err,granted)=>{
          if(!current()||!c.connected)return;
          distanceReady=!err&&Array.isArray(granted)&&granted.some(g=>g.topic===DIST_TOPIC&&g.qos<128);
          distanceSubFailed=!distanceReady;
          log(distanceReady?'SUB rbm/sensor/distance 성공':'SUB rbm/sensor/distance 실패 · Authorization 확인');renderDistance();
        });
        c.subscribe(AUX_TOPIC,{qos:0},(err,granted)=>{
          if(!current()||!c.connected)return;
          auxReady=!err&&Array.isArray(granted)&&granted.some(g=>g.topic===AUX_TOPIC&&g.qos<128);
          auxSubFailed=!auxReady;log(auxReady?'SUB rbm/sensor/aux 성공':'SUB rbm/sensor/aux 실패 · Authorization 확인');renderAux();
        });
      });
      c.on('message',(topic,payload,packet)=>{if(!current()||!connected)return;if(topic==='rbm/gps')acceptGPS(payload,packet);else if(topic==='rbm/ack')acceptAck(payload,packet);else if(topic===DIST_TOPIC)acceptDistance(payload,packet);else if(topic===AUX_TOPIC)acceptAux(payload,packet);});
      c.on('reconnect',()=>{if(!current())return;connected=false;subscribed=false;resetAckConnection();badge('mq-broker-state','재연결 중','warn');note('15초 간격으로 재연결을 시도합니다.');render();});
      c.on('close',()=>{if(!current())return;connected=false;subscribed=false;resetAckConnection();badge('mq-broker-state','연결 끊김','warn');render();});
      c.on('error',err=>{
        if(!current())return;const msg=String(err?.message||'연결 오류');
        log('MQTT 오류: '+msg);note('MQTT 오류: '+msg);
        if([4,5,134,135].includes(Number(err?.code))||/bad user|not authorized|bad username|bad password/i.test(msg))disconnect('인증 실패 · rbm_web 계정과 비밀번호를 확인하세요.');
      });
    }catch(e){if(ticket!==generation)return;disconnect('연결 실패: '+e.message);}
  }
  function startPress(b,e){
    if(!ready()||!unlocked||!armed||action||active||performance.now()<nextDriveAt||document.hidden||(e.pointerType==='mouse'&&e.button!==0))return;
    if(guardReason(b.dataset.real))return;
    e.preventDefault();try{b.setPointerCapture(e.pointerId);}catch(err){return;}
    const cmd=b.dataset.real;
    if(cmd==='SB_RETRACT')el('bed-load-confirm').checked=false;
    active={cmd,pointer:e.pointerId,at:performance.now(),lastAck:performance.now(),timer:null,route:cmd==='AUTO'?parseAutoRoute():null,rearClear:el('rear-clear-confirm').checked,loadPresent:el('bed-load-confirm').checked};
    el('real-pwm').textContent=autoCommands.has(cmd)?'자동 목표 PWM / 위치: ESP 제어 (실측 아님)':'목표 PWM: '+pwm[cmd].join(' / ')+' (실측 아님)';
    log(`PRESS ${cmd} · pointer=${e.pointerType} · buttons=${e.buttons}`);
    if(!send(cmd)){emergency('DRIVE_SEND_FAILED');return;}
    active.timer=setInterval(()=>{
      if(!active)return;
      if(!ready()){stop('MQTT_NOT_READY');return;}
      if(document.hidden){stop('DOCUMENT_HIDDEN');return;}
      if(performance.now()-active.lastAck>=WEB_ACK_LIMIT){emergency('DRIVE_ACK_TIMEOUT');return;}
      if(!send(cmd))emergency('DRIVE_SEND_FAILED');
    },200);
    render();
  }
  for(const id of ['auto-route','rear-clear-confirm','bed-load-confirm','auto-confirm'])el(id).addEventListener('input',render);
  actualButtons().forEach(b=>{
    b.addEventListener('contextmenu',e=>e.preventDefault());b.addEventListener('pointerdown',e=>startPress(b,e));
    for(const type of ['pointerup','pointercancel','lostpointercapture','pointerleave'])b.addEventListener(type,e=>{if(active?.pointer===e.pointerId)stop(type);});
  });
  window.addEventListener('pointerup',e=>{if(active?.pointer===e.pointerId)stop('WINDOW_POINTERUP');});
  window.addEventListener('blur',()=>{if(active||armed||action)emergency('WINDOW_BLUR');});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&(active||armed||action))emergency('VISIBILITY_HIDDEN');});
  el('real-reset').addEventListener('click',()=>{if(ready()&&!action&&!active&&!armed){unlocked=false;send('RESETSTOP',true);}});
  el('real-arm').addEventListener('click',()=>{if(ready()&&unlocked&&!armed&&!active&&!action)send('ARM',true);});
  el('real-allstop').addEventListener('click',()=>emergency('ALLSTOP_BUTTON'));
  el('mq-connect').addEventListener('click',connect);
  el('mq-password').addEventListener('keydown',e=>{if(e.key==='Enter')connect();});
  el('mq-disconnect').addEventListener('click',()=>disconnect());
  el('mq-stop').addEventListener('click',()=>stop('STOP_BUTTON'));
  el('mq-clear').addEventListener('click',()=>{logs=[];el('mq-log').textContent='아직 기록 없음';});
  window.addEventListener('pagehide',()=>{if(client||pending)disconnect('페이지 종료');});
  // 기존 시뮬레이션 화면으로 이동하면 실제 MQTT 세션을 종료한다.
  const observer=new MutationObserver(()=>{if(!el('mqtt-test').classList.contains('active')&&(client||pending))disconnect('통신 테스트 화면 종료');});
  observer.observe(el('mqtt-test'),{attributes:true,attributeFilter:['class']});
  // Idle leases never cause motion. Do not renew while a STOP/ARM ACK is pending.
  setInterval(()=>{
    if(!armed||active||action)return;
    if(!ready()||document.hidden){emergency('IDLE_OFFLINE');return;}
    if(performance.now()-lastIdleAck>=IDLE_ACK_LIMIT){emergency('IDLE_ACK_TIMEOUT');return;}
    if(!send('IDLE'))emergency('IDLE_SEND_FAILED');
  },200);
  setInterval(render,250);render();
})();
