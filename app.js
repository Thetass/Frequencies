(()=>{"use strict";
const DB_NAME="frequencies-phone",DB_VERSION=1,META=3,MAX_CD=80*60,LOOSE="Loose Tracks",UNKNOWN="Unknown Artist";
const SKINS={
  "Silver":{accent:"#dedede",lcd:[224,235,232],lcdbg:[13,19,20],glow:[176,184,190],grid:[126,139,145]},
  "Graphite":{accent:"#aeb4bd",lcd:[206,211,218],lcdbg:[12,14,17],glow:[114,121,130],grid:[90,98,108]},
  "Luna Blue":{accent:"#8ccfff",lcd:[160,222,255],lcdbg:[3,16,28],glow:[98,165,222],grid:[81,142,202]},
  "Winamp Green":{accent:"#9fff74",lcd:[126,255,112],lcdbg:[4,15,6],glow:[96,190,110],grid:[84,168,98]}};
const isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const $=id=>document.getElementById(id);
const fmt=s=>{s=Math.max(0,Math.floor(Number(s)||0));return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`};
const norm=s=>String(s||"").normalize("NFKC").trim(),fold=s=>norm(s).toLocaleLowerCase().replace(/\s+/g," ");
const load=(key,fallback)=>{try{const v=JSON.parse(localStorage.getItem(key));return v??fallback}catch{return fallback}};
const store=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value))}catch{}};
const pick=list=>list[Math.floor(Math.random()*list.length)];
function h(tag,props,...kids){
  const e=document.createElement(tag);
  for(const [k,v] of Object.entries(props||{})){if(v===undefined||v===null||v===false)continue;if(k==="class")e.className=v;else if(k==="text")e.textContent=v;else if(k.startsWith("on"))e[k]=v;else e.setAttribute(k,v===true?"":v)}
  e.append(...kids.flat().filter(k=>k!==null&&k!==undefined&&k!==false));return e;
}
const btn=(label,onclick,extra="")=>h("button",{type:"button",class:"chrome "+extra,text:label,onclick});

/* ---------- state ---------- */
const prefs=Object.assign({skin:"Silver",accent:null,match:true,sounds:false,sort:"album",visualizer:"spectrum",gapless:true,volume:75},load("freq-prefs",{}));
if(!SKINS[prefs.skin])prefs.skin="Silver";
const stats=load("freq-stats",{}),smart=load("freq-smart",{});
let history=load("freq-history",[]),queue=load("freq-queue",[]);
let db,library=[],playlists={},current=null,currentAlbum=null,songOrder=[],shuffle=false,shuffleAll=false;
let page="home",returnPage="home",crate="all",filters={artist:"",genre:"",year:"",recent:false},query="",songSort=["title",false];
let flow=null,sharedFlow=null,flowIndex=0,flowName=null,objectUrl=null,pendingResume=null,timeRemaining=false,importing=false;
let lyrics=[],lyricText="",lyricLine=-2,tint=null,cdRaf=0,lastTick=0,lastSave=0,songPick=null;
const artUrls=new Map,audio=new Audio();
audio.preload="auto";audio.playsInline=true;

/* ---------- storage ---------- */
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains("tracks"))d.createObjectStore("tracks",{keyPath:"id"}).createIndex("album","album",{unique:false});if(!d.objectStoreNames.contains("playlists"))d.createObjectStore("playlists",{keyPath:"name"})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function run(name,mode,action){return new Promise((resolve,reject)=>{const t=db.transaction(name,mode),q=action(t.objectStore(name));t.oncomplete=()=>resolve(q.result);t.onerror=t.onabort=()=>reject(t.error||q.error)})}
const getAll=name=>run(name,"readonly",s=>s.getAll());
const put=(name,value)=>run(name,"readwrite",s=>s.put(value));
const del=(name,key)=>run(name,"readwrite",s=>s.delete(key));
const savePrefs=()=>store("freq-prefs",prefs);
const stat=t=>stats[t.id]||(stats[t.id]={plays:0,last:0,listened:0,favorite:false,rating:0});
const saveStats=()=>store("freq-stats",stats);
const byId=id=>library.find(t=>t.id===id);
const tracksOf=ids=>ids.map(byId).filter(Boolean);
async function savePlaylist(name,ids){playlists[name]=ids;await put("playlists",{name,ids})}
const playlistNames=()=>Object.keys(playlists).sort((a,b)=>a.localeCompare(b));

/* ---------- notices, menus, windows ---------- */
let toastTimer=0;
function status(text){const t=$("toast");([...document.querySelectorAll("dialog[open]")].pop()||document.body).append(t);t.textContent=text;t.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("show"),3000)}
function makeDialog(cls){const d=h("dialog",{class:cls});d.addEventListener("close",()=>{const t=$("toast")||d.querySelector("#toast");if(t&&d.contains(t))document.body.append(t);d.onclosed?.();d.remove()});document.body.append(d);return d}
function openWindow(title,build,cls=""){
  const d=makeDialog(cls),body=h("div",{class:"win-body"});
  d.append(h("div",{class:"win-head"},h("h3",{text:title}),btn("✕",()=>d.close(),"small")),body);
  const win={body,close:()=>d.close(),refresh:()=>{const top=body.scrollTop;body.replaceChildren();build(body,win);body.scrollTop=top}};
  d.onrefresh=win.refresh;win.refresh();d.showModal();return win;
}
const refreshWindows=()=>document.querySelectorAll("dialog[open]").forEach(d=>d.onrefresh?.());
function menu(title,entries){
  openWindow(title,(body,win)=>{for(const e of entries){if(!e){body.append(h("hr"));continue}body.append(h("button",{type:"button",class:"entry",text:e[0],onclick:()=>{win.close();e[1]()}}))}},"menu");
}
/* A pickable list, the phone version of the desktop's list boxes. */
function listBox(rows,selected,onPick,extra=""){
  const box=h("div",{class:"box "+extra});
  rows.forEach((text,i)=>box.append(h("button",{type:"button",class:"item"+(selected.has(i)?" picked":""),text,onclick:()=>onPick(i,box)})));
  return box;
}
const single=(set,i,box)=>{set.clear();set.add(i);[...box.children].forEach((c,n)=>c.classList.toggle("picked",n===i))};
const toggle=(set,i,box)=>{set.has(i)?set.delete(i):set.add(i);box.children[i].classList.toggle("picked",set.has(i))};
function onHold(node,action){
  let timer=0,x=0,y=0,held=false;
  node.addEventListener("pointerdown",e=>{held=false;x=e.clientX;y=e.clientY;timer=setTimeout(()=>{held=true;action()},500)});
  node.addEventListener("pointermove",e=>{if(Math.hypot(e.clientX-x,e.clientY-y)>10)clearTimeout(timer)});
  for(const n of ["pointerup","pointercancel","pointerleave"])node.addEventListener(n,()=>clearTimeout(timer));
  node.addEventListener("click",e=>{if(held){e.stopImmediatePropagation();e.preventDefault();held=false}},true);
  node.addEventListener("contextmenu",e=>{e.preventDefault();clearTimeout(timer);if(!held)action()});
}

/* ---------- albums ---------- */
const order=t=>(parseInt(t.disc,10)||1)*10000+(parseInt(t.trackNo,10)||9999);
const byOrder=(a,b)=>order(a)-order(b)||a.title.localeCompare(b.title);
function albumRecord(name,songs){
  songs.sort(byOrder);
  const artists=new Set(songs.map(t=>t.artist).filter(a=>a&&a!==UNKNOWN));
  return {name,tracks:songs,artist:songs.find(t=>t.albumArtist)?.albumArtist||(artists.size>1?"Various Artists":[...artists][0]||UNKNOWN),
    cover:songs.find(t=>t.art),year:songs.find(t=>t.year)?.year||"",genre:songs.find(t=>t.genre)?.genre||"",added:Math.max(0,...songs.map(t=>t.added||0))};
}
let albumCache=null;
function allAlbums(){
  if(albumCache)return albumCache;
  const groups=new Map;for(const t of library){if(!groups.has(t.album))groups.set(t.album,[]);groups.get(t.album).push(t)}
  return albumCache=[...groups].map(([n,s])=>albumRecord(n,s));
}
const albumFor=t=>t&&allAlbums().find(a=>a.name===t.album);
let viewCache=null;
function albums(){
  if(viewCache)return viewCache;
  let out=[...allAlbums()];
  if(filters.artist)out=out.filter(a=>a.artist===filters.artist);
  if(filters.genre)out=out.filter(a=>a.genre===filters.genre);
  if(filters.year)out=out.filter(a=>a.year===filters.year);
  if(crate==="singles")out=out.filter(a=>a.tracks.length===1);
  else if(crate!=="all")out=out.filter(a=>{const v=prefs.sort==="artist"?a.artist:a.name,c=(v[0]||"").toUpperCase();return (/\p{L}/u.test(c)?c:"#")===crate});
  if(filters.recent){const cut=Date.now()-30*864e5;out=out.filter(a=>a.added>=cut).sort((a,b)=>b.added-a.added)}
  else if(prefs.sort==="artist")out.sort((a,b)=>a.artist.localeCompare(b.artist)||a.name.localeCompare(b.name));
  else out.sort((a,b)=>a.name.localeCompare(b.name));
  if(query)out=out.filter(a=>fold(a.name).includes(query)||fold(a.artist).includes(query)||a.tracks.some(t=>fold(t.title+" "+t.artist).includes(query)));
  return viewCache=out;
}
const changed=()=>{albumCache=null;viewCache=null};
function artUrl(t){if(!t?.art)return"";if(!artUrls.has(t.id))artUrls.set(t.id,URL.createObjectURL(t.art));return artUrls.get(t.id)}
const images=new Map;
function artImage(t){
  if(!t?.art)return Promise.resolve(null);
  if(!images.has(t.id)){const i=new Image;i.src=artUrl(t);images.set(t.id,i.decode().then(()=>i).catch(()=>null));if(images.size>60)images.delete(images.keys().next().value)}
  return images.get(t.id);
}
const forgetArt=id=>{if(artUrls.has(id)){URL.revokeObjectURL(artUrls.get(id));artUrls.delete(id)}images.delete(id)};

/* ---------- colours: skins, accent, and matching the cover ---------- */
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const hexOf=c=>"#"+c.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,"0")).join("");
/* Same recolouring as the desktop tinted(): keeps shading, pulls hue toward the cover accent. */
function tinted(color){
  if(!tint)return color;
  const base=rgb(color),l=.299*base[0]+.587*base[1]+.114*base[2],mid=tint.map(v=>v*.62);
  const mapped=mid.map(m=>l<=92?m*l/92:m+(255-m)*(l-92)/163);
  return hexOf(base.map((b,i)=>b*.15+mapped[i]*.85));
}
const shade=(hex,f)=>hexOf(rgb(hex).map(v=>f>=1?v+(255-v)*(f-1):v*f));
function applyColors(){
  const skin=SKINS[prefs.skin],accent=tint?hexOf(tint):prefs.accent||skin.accent;
  const lcd=tint?tint.map(c=>Math.floor(c*.55+255*.45)):skin.lcd,lcdbg=tint?tint.map(c=>Math.floor(c*.09)):skin.lcdbg;
  const set=(k,v)=>document.documentElement.style.setProperty(k,v);
  const palette={m1:"#e2e2e2",m2:"#9a9a9a",m3:"#5b5b5b",m4:"#2b2b2b",m5:"#111111","m-edge":"#5b5b5b",h1:"#636363",h2:"#484848",h3:"#262626",h4:"#161616",h5:"#0f0f0f",
    r1:"#fafafa",r2:"#9a9a9a",r3:"#404040",b1:"#646464",b2:"#2f2f2f",b3:"#141414",b4:"#373737",o1:"#467abe",o2:"#0e2248",o3:"#040a1a",o4:"#96badc",o5:"#385478",o6:"#c4dcf4",
    trim1:"#eaf4ff",trim2:"#9fc0e0",trim3:"#3f5f86",trim4:"#152235",sel:"#3b3b3b",tube:"#4b5159",knob:"#a6c2dc","knob-edge":"#34506e","knob-top":"#f4faff","knob-low":"#6f8fb0"};
  for(const [k,v] of Object.entries(palette))set("--"+k,tinted(v));
  set("--accent",accent);set("--accent-text",tint?"#f2f2f2":accent);set("--lcd",lcd.join());set("--lcdbg",lcdbg.join());
  set("--fill-a",shade(accent,.9));set("--fill-b",shade(accent,.5));set("--lyric",shade(accent,1.35));
  flow?.invalidate();
}
async function coverAccent(track){
  const image=await artImage(track);if(!image)return null;
  const c=h("canvas",{width:48,height:48}),x=c.getContext("2d",{willReadFrequently:true});x.drawImage(image,0,0,48,48);
  const data=x.getImageData(0,0,48,48).data,bins=Array.from({length:24},()=>({w:0,n:0,h:0,s:0}));
  for(let i=0;i<data.length;i+=4){
    const r=data[i]/255,g=data[i+1]/255,b=data[i+2]/255,max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,sat=max?d/max:0;
    if(sat<.25||max<.2)continue;
    const hue=((max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d)/6+1)%1,bin=bins[Math.floor(hue*24)%24];
    bin.w+=sat*max;bin.n++;bin.h+=hue;bin.s+=sat;
  }
  const best=bins.reduce((a,b)=>b.w>a.w?b:a);
  if(best.n<48*48*.03)return null;
  const hue=best.h/best.n,sat=Math.max(.35,Math.min(.7,best.s/best.n));
  return [5,3,1].map(n=>{const k=(n+hue*6)%6;return Math.floor(255*(1-sat*Math.max(0,Math.min(k,4-k,1))))});
}
async function applyCoverAccent(){
  const track=current,found=prefs.match&&track?await coverAccent(track.art?track:albumFor(track)?.cover):null;
  if(track===current){tint=found;applyColors()}
}

/* ---------- playback ---------- */
function setLyrics(track){
  lyrics=[];lyricText="";lyricLine=-2;
  if(!track)return;
  if(track.lrc){lyrics=parseLrc(track.lrc);if(!lyrics.length)lyricText=track.lrc.trim()}
  if(!lyrics.length&&!lyricText){
    if(track.synced?.length)lyrics=track.synced;
    else if(track.syncedText&&parseLrc(track.syncedText).length)lyrics=parseLrc(track.syncedText);
    else lyricText=track.lyrics||"";
  }
}
function parseLrc(text){
  const rows=[],stamp=/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for(const line of text.split(/\r?\n/)){
    const found=[...line.matchAll(stamp)],words=line.replace(stamp,"").trim();
    if(/^\[(ar|al|ti|by|re|ve|offset|length):/i.test(words))continue;
    for(const m of found)rows.push([Number(m[1])*60+Number(m[2])+Number("0."+(m[3]||"0")),words]);
  }
  return rows.sort((a,b)=>a[0]-b[0]);
}
function playTrack(track,resumeAt=null){
  if(!track)return;
  current=track;pendingResume=resumeAt;
  if(!currentAlbum||currentAlbum.name!==track.album||!currentAlbum.tracks.includes(track))currentAlbum=albumFor(track)||currentAlbum;
  const old=objectUrl;objectUrl=URL.createObjectURL(track.blob);audio.src=objectUrl;if(old)URL.revokeObjectURL(old);
  if(resumeAt===null){
    /* play() has to be called straight from the tap, or iOS refuses it */
    audio.play().catch(err=>{if(err.name!=="AbortError")status(err.name==="NotAllowedError"?"Tap Play to start this track":`This file can't be played on this phone  ·  ${track.title}`)});
    const s=stat(track);s.plays++;s.last=Date.now();saveStats();
    history.push({id:track.id,at:Date.now()});history=history.slice(-200);store("freq-history",history);
  }
  store("freq-resume",{id:track.id,position:resumeAt||0});
  setLyrics(track);applyCoverAccent();setMediaSession(track);
  if(page==="album"||page==="nowplaying"||page==="mini")render();else if(page==="songs")drawSongs();
  updatePlayer();
}
function stopPlayback(){
  audio.pause();audio.removeAttribute("src");audio.load();if(objectUrl)URL.revokeObjectURL(objectUrl);
  objectUrl=null;current=null;setLyrics(null);tint=null;applyColors();store("freq-resume",null);
}
function setMediaSession(t){
  if(!("mediaSession"in navigator))return;
  const artwork=t.art?[{src:artUrl(t),type:t.art.type}]:[{src:"icon-512.png",sizes:"512x512",type:"image/png"}];
  navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:t.artist,album:t.album,artwork});
  const actions={play:()=>audio.play(),pause:()=>audio.pause(),previoustrack:()=>stepTrack(-1),nexttrack:()=>stepTrack(1),seekto:e=>{audio.currentTime=e.seekTime},seekbackward:null,seekforward:null};
  for(const [name,handler] of Object.entries(actions)){try{navigator.mediaSession.setActionHandler(name,handler)}catch{}}
}
function togglePlay(){
  if(!current){
    if(page==="home")openAlbum(flow?.index??flowIndex);
    else if(currentAlbum)playTrack(currentAlbum.tracks[0]);
    else if(library.length)playTrack(albums()[0]?.tracks[0]);
    return;
  }
  if(audio.paused)audio.play().catch(()=>{});else{audio.pause();saveResume()}
}
const saveResume=()=>{if(current&&pendingResume===null)store("freq-resume",{id:current.id,position:Math.round(audio.currentTime*10)/10})};
/* Next and previous follow the desktop: queue first, then Shuffle All, then the song list or album. */
function stepTrack(delta){
  if(delta>0&&queue.length){
    while(queue.length){const t=byId(queue.shift());store("freq-queue",queue);if(t){currentAlbum=albumFor(t);playTrack(t);return}}
  }
  if(shuffle&&shuffleAll&&library.length){const t=pick(library.filter(t=>t!==current))||library[0];currentAlbum=albumFor(t);playTrack(t);return}
  const fromList=songOrder.includes(current);
  let songs=fromList?songOrder:currentAlbum?.tracks||[];
  if(query&&!fromList)songs=songs.filter(t=>fold(t.title+" "+t.artist+" "+t.album).includes(query));
  if(!songs.length)return;
  const i=songs.indexOf(current);
  const t=shuffle&&songs.length>1?pick(songs.filter(s=>s!==current)):songs[(i+delta+songs.length)%songs.length];
  if(fromList)currentAlbum=albumFor(t);
  playTrack(t);
}
function previous(){stepTrack(-1)}
function toggleShuffle(){shuffle=!shuffle;shuffleAll=false;status("Shuffle is "+(shuffle?"on":"off"));updatePlayer()}
function shuffleEverything(){
  songOrder=[];
  if(!library.length){status("Your library is empty  ·  Add music or choose a folder first");return}
  shuffle=true;shuffleAll=true;const t=pick(library);currentAlbum=albumFor(t);page="album";playTrack(t);render();
}
function enqueue(track,front=false){if(!track){status("Choose a song first");return}front?queue.unshift(track.id):queue.push(track.id);store("freq-queue",queue);status(`Queued  ·  ${track.title}`)}
/* Starts a list: first song now, the rest queued (playlists, smart playlists). */
function playList(tracks){songOrder=[];queue=tracks.slice(1).map(t=>t.id);store("freq-queue",queue);currentAlbum=albumFor(tracks[0]);page="album";playTrack(tracks[0]);render()}
function playFrom(track){songOrder=[];currentAlbum=albumFor(track);page="album";playTrack(track);render()}
function startRadio(seed){
  songOrder=[];
  if(!library.length)return;
  seed=seed||current||currentAlbum?.tracks[0];
  if(!seed){status("Choose a song to start radio");return}
  const same=(a,b)=>a&&fold(a)===fold(b);
  const weighted=[];
  for(const t of library){
    if(t===seed)continue;
    const score=Math.max(1,(same(seed.artist,t.artist)?4:0)+(same(seed.genre,t.genre)?3:0)+(same(seed.album,t.album)?1:0)+Math.random()*1.8);
    for(let i=0;i<Math.max(1,Math.round(score));i++)weighted.push(t);
  }
  if(!weighted.length){playFrom(seed);return}
  for(let i=weighted.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[weighted[i],weighted[j]]=[weighted[j],weighted[i]]}
  playList([...new Set(weighted)]);status("Radio started  ·  similar music from your library");
}

/* ---------- navigation ---------- */
function go(next){page=next;render()}
function openAlbum(index){
  songOrder=[];const list=albums();
  if(!list.length){$("file-input").click();return}
  flowIndex=index??0;currentAlbum=list[flowIndex]||list[0];flowName=currentAlbum.name;go("album");
}
function showPlaying(){
  if(!current){status("Nothing is playing yet");return}
  if(!albums().some(a=>a.name===current.album)){query="";$("search").value="";crate="all";filters={artist:"",genre:"",year:"",recent:false};viewCache=null}
  flowName=current.album;flowIndex=Math.max(0,albums().findIndex(a=>a.name===flowName));go("home");
}
function back(){
  if(page==="nowplaying"&&currentAlbum)go("album");
  else{if(currentAlbum)flowName=currentAlbum.name;go("home")}
}

/* ---------- pages ---------- */
function render(){
  cancelAnimationFrame(cdRaf);cdRaf=0;
  if(flow&&page!=="home"){flowIndex=flow.index;flow=null}
  const view=$("view"),scroll=view.dataset.page===page?view.scrollTop:0;view.dataset.page=page;
  document.body.classList.toggle("mini",page==="mini");
  $("back").hidden=page==="home"||page==="mini";
  $("back").textContent=page==="nowplaying"?(currentAlbum?"‹  ALBUM":"‹  LIBRARY"):"‹  ALBUM FLOW";
  if(currentAlbum&&!allAlbums().includes(currentAlbum))currentAlbum=allAlbums().find(a=>a.name===currentAlbum.name)||null;
  if((page==="album"&&!currentAlbum))page="home";
  if(page==="home")drawHome(view);
  else if(page==="album")drawAlbum(view);
  else if(page==="nowplaying")drawNowPlaying(view);
  else if(page==="songs"){view.replaceChildren();drawSongs()}
  else if(page==="mini")drawMini(view);
  view.scrollTop=scroll;
  $("vis").hidden=!(page==="album"||page==="nowplaying");
  updatePlayer();
}
function drawHome(view){
  const list=albums();
  if(flowName){const i=list.findIndex(a=>a.name===flowName);if(i>=0)flowIndex=i;flowName=null}
  flowIndex=Math.max(0,Math.min(flowIndex,list.length-1));
  const crates=h("div",{class:"crates"});
  for(const code of ["all","singles","#",..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"])crates.append(h("button",{type:"button",class:crate===code?"active":"",text:code.toUpperCase(),onclick:()=>{crate=code;viewCache=null;flowIndex=0;flow=null;render()}}));
  const title=h("div",{class:"label f-title"}),artist=h("div",{class:"label f-artist"}),hint=h("div",{class:"label f-hint"});
  const left=h("span",{class:"arrow",style:"left:6px",text:"‹"}),right=h("span",{class:"arrow",style:"right:6px",text:"›"});
  const canvas=sharedFlow?.canvas||h("canvas",{"aria-label":"Album Flow"});
  const box=h("div",{class:"flow"},canvas,title,artist,hint,left,right);
  view.replaceChildren(
    h("div",{class:"intro"},
      h("div",{class:"kicker-mono",text:"FREQUENCIES  /  COLLECTION 01"}),h("h1",{text:"Album Flow"}),
      h("div",{class:"index-box"},"COLLECTION INDEX",h("b",{text:`${String(list.length).padStart(3,"0")} ALBUMS  /  ${String(library.length).padStart(3,"0")} TRACKS`})),
      h("nav",null,btn("SORT: "+prefs.sort.toUpperCase(),()=>{flowName=albums()[flow?.index??0]?.name||null;prefs.sort=prefs.sort==="artist"?"album":"artist";savePrefs();viewCache=null;flow=null;render()},"small"),
        btn("☰  SONG LIST",()=>go("songs"),"small"),btn("◎  SHOW PLAYING",showPlaying,"small"))),
    crates,box);
  const n=list.length;
  const options={
    albums,key:a=>a.name+"|"+(a.cover?a.cover.id+a.cover.art.size:""),art:a=>artImage(a.cover),
    colors:()=>({glow:tint||SKINS[prefs.skin].glow,grid:SKINS[prefs.skin].grid}),
    open:i=>i===null?$("file-input").click():openAlbum(i),
    center:(album,cy,hy,index)=>{
      const size=flow.center,under=Math.max(cy+size/2+4,Math.min(box.clientHeight-64,hy+size*.2));
      if(!album){
        title.textContent=query?"NO MATCHING ALBUMS":"YOUR MUSIC COLLECTION";title.style.top=cy+"px";
        artist.textContent=query?"Try another search.":"Use ＋ MUSIC or FOLDER to add songs.";artist.style.top=(cy+30)+"px";
        hint.textContent="";left.hidden=right.hidden=true;return;
      }
      flowIndex=index;
      title.textContent=album.name;title.style.top=under+"px";
      artist.textContent=`${album.artist}   ·   ${album.tracks.length} SONG${album.tracks.length===1?"":"S"}`;artist.style.top=(under+26)+"px";
      hint.textContent="←  →   SWIPE TO BROWSE     ·     TAP TO OPEN";
      left.style.top=right.style.top=cy+"px";left.hidden=right.hidden=n<2;
    }};
  flow=sharedFlow||(sharedFlow=new Flow(canvas,options));flow.opts=options;flow.velocity=0;flow.sheen=null;
  flow.position=flow.target=flowIndex;
  if(!flow.gl){title.textContent="Album Flow needs graphics support";return}
  requestAnimationFrame(()=>flow?.draw());
}
function trackRow(t,number,onTap,{sub,time=true,menuExtra}={}){
  const s=stats[t.id]||{},marks=(s.favorite?"♥ ":"")+"★".repeat(s.rating||0);
  const main=h("button",{type:"button",class:"main",onclick:onTap},
    number!==null&&h("span",{class:"num",text:String(number).padStart(2,"0")}),
    h("span",{class:"name"},(marks?marks+"  ":"")+t.title,sub&&h("small",{text:sub})),
    time&&h("span",{class:"time",text:fmt(t.duration)}));
  const row=h("div",{class:"row"+(t===current?" on":"")},main,h("button",{type:"button",class:"more",text:"⋯","aria-label":"Options for "+t.title,onclick:()=>trackMenu(t,menuExtra)}));
  onHold(row,()=>trackMenu(t,menuExtra));return row;
}
function cdPlayer(album){
  const canvas=h("canvas",{class:"cd-view"});
  requestAnimationFrame(()=>startCD(canvas,album));
  return canvas;
}
function lyricsPanel(album){
  const head=h("span",{text:current?`${current.title}   ·   ${current.artist}`:"Choose a song to begin"});
  const tracks=album?.tracks||[],i=tracks.indexOf(current);
  const notes=[["ALBUM",album?.name||"YOUR LIBRARY"],["ARTIST",album?.artist||"—"],["YEAR",album?.year||"Unknown"],["GENRE",album?.genre||"Unknown"],
    ["SIDE / TRACK",i>=0?`A  ·  ${String(i+1).padStart(2,"0")} / ${String(tracks.length).padStart(2,"0")}`:"A  ·  —"],
    ["FILE FORMAT",current?(current.path.split(".").pop()||"").toUpperCase():"—"],["LYRIC MODE",lyrics.length?"SYNCED":lyricText?"TEXT ONLY":"NO TAG"],["LENGTH",current?fmt(current.duration):"—"]];
  const bar=h("canvas",{class:"barcode",width:300,height:50}),x=bar.getContext("2d");
  x.fillStyle="#f0f0e9";x.fillRect(0,0,300,50);x.fillStyle="#111";
  let seed=2166136261;for(const c of (album?.name||"")+(album?.artist||""))seed=Math.imul(seed^c.codePointAt(0),16777619)>>>0;
  for(let px=12;px<288;){seed=Math.imul(seed^(seed>>>13),1274126177)>>>0;const w=1+seed%3;x.fillRect(px,5,w,30);px+=w+2}
  x.font="8px monospace";x.textAlign="center";x.fillText("FREQUENCIES  ·  COMPACT DISC",150,46);
  lyricLine=-2;
  const plate=h("div",{class:"plate",id:"plate"});
  requestAnimationFrame(drawLyrics);
  return h("section",{class:"lyrics"},h("header",null,h("b",{text:"LYRICS"}),head),plate,
    h("div",{class:"notes"},h("h4",{text:"RECORD NOTES"}),
      h("dl",null,notes.map(([k,v])=>h("div",{class:"f"},h("dt",{text:k}),h("dd",{text:v})))),
      tracks.length>0&&h("h4",{text:"DISC TRACK INDEX"}),
      tracks.length>0&&h("div",{class:"disc-contents"},tracks.map((t,n)=>trackRow(t,n+1,()=>playFromAlbum(t),{time:false}))),
      bar,h("div",{class:"spine",text:`FREQUENCIES   /   ${album?.name||"AUDIO CD"}`})));
}
function drawLyrics(){
  const plate=$("plate");if(!plate)return;
  const message=(...kids)=>{plate.className="plate";plate.replaceChildren(...kids)};
  if(!current){message(h("div",{class:"note-big",text:"♫"}),h("p",{text:"Synced lyrics will glow here as the song plays"}),h("p",{class:"sub",text:"Add a matching .LRC file to a song to see its lyrics."}));return}
  if(lyricText){plate.className="plate scroll";plate.replaceChildren(h("div",{class:"kicker",text:"UNSYNCED LYRICS  ·  SCROLL TO READ"}),h("div",{class:"plain",text:lyricText}));return}
  if(!lyrics.length){message(h("p",null,h("b",{text:"NO SYNCED LYRICS FOUND"})),h("p",{class:"sub",text:"Tap LYRICS to attach a timed lyric file."}),h("p",{class:"sub",text:"LRC timestamps follow the song automatically."}));return}
  let active=-1;for(let i=0;i<lyrics.length&&lyrics[i][0]<=audio.currentTime;i++)active=i;
  lyricLine=active;
  const focus=active>=0?active:Math.max(0,lyrics.findIndex(r=>r[1].trim())),lines=[];
  for(let i=Math.max(0,focus-3);i<Math.min(lyrics.length,focus+4);i++)
    if(lyrics[i][1])lines.push(h("button",{type:"button",class:"lyric d"+Math.min(3,Math.abs(i-focus)),text:lyrics[i][1],onclick:()=>{audio.currentTime=lyrics[i][0]+.01;pendingResume=null;drawLyrics()}}));
  message(...lines);
}
function playFromAlbum(track){songOrder=[];playTrack(track)}
function drawAlbum(view){
  const album=currentAlbum,playing=album.tracks.includes(current);
  const songs=query?album.tracks.filter(t=>fold(t.title+" "+t.artist+" "+t.album).includes(query)):album.tracks;
  view.replaceChildren(h("div",{class:"page-grid"},
    h("div",null,
      h("div",{class:"kicker",text:playing?"NOW PLAYING":"ALBUM"}),
      h("h2",{text:playing?current.title:album.name}),
      h("div",{class:"sub",text:(playing?`${current.artist}  ·  ${album.name}`:album.artist).toUpperCase()}),
      cdPlayer(album),
      h("div",{class:"section-label",text:`TRACKS   ·   ${songs.length}`}),
      h("div",{class:"tracks"},songs.length?songs.map((t,i)=>trackRow(t,i+1,()=>playFromAlbum(t))):h("p",{class:"sub",text:"No matching songs"}))),
    lyricsPanel(album)));
}
function drawNowPlaying(view){
  const album=current?albumFor(current):currentAlbum;if(album)currentAlbum=album;
  view.replaceChildren(h("div",{class:"page-grid"},
    h("div",null,
      h("div",{class:"kicker",text:"NOW PLAYING  ·  SIDE A"}),
      h("h2",{text:current?current.title:"Choose a song"}),
      h("div",{class:"sub",text:(current?current.artist:"YOUR LIBRARY").toUpperCase()}),
      cdPlayer(album),
      h("div",{class:"side-label",text:(album?album.name.toUpperCase():"FREQUENCIES  ·  YOUR MUSIC")+"     ·     CD PLAYER"}),
      album&&h("div",{class:"section-label",text:"DISC CONTENTS"}),
      album&&h("div",{class:"disc-contents"},album.tracks.map((t,i)=>trackRow(t,i+1,()=>playFromAlbum(t),{time:false})))),
    lyricsPanel(album)));
}
function drawSongs(){
  const view=$("view"),[column,reverse]=songSort;
  const keys={title:(a,b)=>a.title.localeCompare(b.title),artist:(a,b)=>a.artist.localeCompare(b.artist)||a.album.localeCompare(b.album)||byOrder(a,b),
    album:(a,b)=>a.album.localeCompare(b.album)||byOrder(a,b),time:(a,b)=>(a.duration||0)-(b.duration||0),plays:(a,b)=>(stats[a.id]?.plays||0)-(stats[b.id]?.plays||0)};
  const rows=library.filter(t=>!query||fold(t.title+" "+t.artist+" "+t.album).includes(query)).sort(keys[column]);
  if(reverse)rows.reverse();
  const top=view.scrollTop;
  view.replaceChildren(
    h("div",{class:"songs-head"},h("h1",{text:"All Songs"}),h("span",{text:`${rows.length} SONGS   ·   TAP TO PLAY`})),
    h("div",{class:"columns"},Object.keys(keys).map(name=>h("button",{type:"button",text:name.toUpperCase()+(name===column?(reverse?" ▼":" ▲"):""),onclick:()=>{songSort=[name,name===column?!reverse:name==="plays"];drawSongs()}}))),
    h("div",{class:"songs"},rows.map(t=>trackRow(t,null,()=>{songOrder=[...rows];shuffleAll=false;currentAlbum=albumFor(t);playTrack(t)},{sub:`${t.artist}  ·  ${t.album}  ·  ${stats[t.id]?.plays||0} plays`}))));
  view.scrollTop=top;
}
function drawMini(view){
  const album=albumFor(current)||currentAlbum;
  let cover=null;
  if(album){cover=album.cover?h("img",{src:artUrl(album.cover),alt:""}):generatedCover(album.name).cloneNode();if(!album.cover)cover.getContext("2d").drawImage(generatedCover(album.name),0,0)}
  view.replaceChildren(h("div",{class:"mini-player"},
    h("div",{class:"mini-top"},cover,h("div",null,h("b",{text:current?current.title:"Choose a song"}),h("small",{text:current?current.artist:"Your music library"})),btn("FULL PLAYER",()=>{go(returnPage)},"small")),
    h("div",{class:"mini-controls"},btn("◂",previous),btn(current&&!audio.paused?"Ⅱ":"▶",togglePlay,"accent mini-play"),btn("▸",()=>stepTrack(1)),h("span",{id:"mini-time"})),
    h("input",{type:"range",class:"chrome-slider",id:"mini-seek",min:0,max:1000,value:0,"aria-label":"Seek",oninput:e=>seekTo(e.target.value/1000)})));
}

/* ---------- the CD beside its jewel case ---------- */
async function startCD(canvas,album){
  if(!canvas.isConnected)return;
  const image=album?await artImage(album.cover):null;
  if(!canvas.isConnected)return;
  cancelAnimationFrame(cdRaf);
  const art=image||generatedCover(album?.name||"CD");
  const width=Math.min(470,canvas.clientWidth),r=Math.floor(width*.26),height=2*r+20,side=width-2*r-34,cx=width-r-10,cy=r+10;
  const ratio=Math.min(3,window.devicePixelRatio||1);
  canvas.style.height=height+"px";canvas.style.width=width+"px";canvas.width=width*ratio;canvas.height=height*ratio;
  const make=(w,draw)=>{const c=h("canvas",{width:Math.ceil(w*ratio),height:Math.ceil(w*ratio)}),x=c.getContext("2d");x.scale(ratio,ratio);draw(x,w/2);return c};
  const fit=(x,dx,dy,dw)=>{const s=Math.min(art.width,art.height);x.drawImage(art,(art.width-s)/2,(art.height-s)/2,s,s,dx,dy,dw,dw)};
  const ring=(x,c,rad,fill,stroke,w=1)=>{x.beginPath();x.arc(c,c,rad,0,7);if(fill){x.fillStyle=fill;x.fill()}if(stroke){x.strokeStyle=stroke;x.lineWidth=w;x.stroke()}};
  const size=2*r-10;
  const disc=make(size,(x,c)=>{
    const g=x.createLinearGradient(0,0,0,size);g.addColorStop(0,"#dee2e8");g.addColorStop(.5,"#b0b5be");g.addColorStop(1,"#d6dae2");
    ring(x,c,c,g);
    for(let i=0;i<17;i++)ring(x,c,c*(.66+i*.019),null,i%2?"#969ca6":"#e8ecf2",.5);
    x.strokeStyle="#545a66";x.lineWidth=2;for(const start of [20,145,265]){x.beginPath();x.arc(c,c,c*.86,start*Math.PI/180,(start+34)*Math.PI/180);x.stroke()}
    x.save();x.beginPath();x.arc(c,c,c*.64,0,7);x.clip();fit(x,c*.36,c*.36,size*.64);x.restore();
    ring(x,c,c*.645,null,"#f4f6fa",2);ring(x,c,c*.27,"#bcc1ca","#f5f7fa",1.5);ring(x,c,c*.995-1,null,"#f6f8fc",2);
  });
  const glare=make(size,(x,c)=>{x.filter=`blur(${size*.035}px)`;x.save();x.beginPath();x.arc(c,c,c-1.5,0,7);x.clip();
    for(const [start,extent,a] of [[200,34,.47],[20,34,.35],[292,12,.18]]){x.fillStyle=`rgba(255,255,255,${a})`;x.beginPath();x.moveTo(c,c);x.arc(c,c,c,(360-start-extent)*Math.PI/180,(360-start)*Math.PI/180);x.fill()}x.restore()});
  const cs=Math.floor(r*.34);
  const clamp=make(cs,(x,c)=>{for(const [f,col] of [[1,"rgba(30,31,35,.47)"],[.82,"#e8eaee"],[.66,"#60646c"],[.54,"#c4c8d0"],[.18,"#24262a"]])ring(x,c,c*f,col)});
  const ctx=canvas.getContext("2d");
  let angle=0,speed=0,last=performance.now();
  const frame=()=>{
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
    const circle=(rad,col)=>{ctx.fillStyle=col;ctx.beginPath();ctx.arc(cx,cy,rad,0,7);ctx.fill()};
    circle(r+4,"#3a3c42");circle(r,"#0d0e10");
    const top=cy-side/2;ctx.fillStyle="#c4c8d0";ctx.beginPath();ctx.roundRect?ctx.roundRect(8,top,side,side,4):ctx.rect(8,top,side,side);ctx.fill();
    fit(ctx,10,top+2,side-4);
    ctx.save();ctx.translate(cx,cy);ctx.rotate(angle*Math.PI/180);ctx.drawImage(disc,-size/2,-size/2,size,size);ctx.restore();
    ctx.drawImage(glare,cx-size/2,cy-size/2,size,size);ctx.drawImage(clamp,cx-cs/2,cy-cs/2,cs,cs);
  };
  const animate=now=>{
    if(!canvas.isConnected){cdRaf=0;return}
    const dt=Math.min((now-last)/1000,.05);last=now;
    const playing=!!current&&!audio.paused,target=playing?150:0;
    speed+=(target-speed)*(1-Math.exp(-dt*(playing?4:2.5)));
    if(!playing&&speed<2)speed=0;
    if(speed){angle=(angle+speed*dt)%360;frame()}
    cdRaf=requestAnimationFrame(animate);
  };
  frame();cdRaf=requestAnimationFrame(animate);
}

/* ---------- visualizers ----------
   The song is decoded a second time only for drawing; playback stays on the plain audio
   element so it carries on when the phone is locked. */
let pcm=null,pcmId=null;
async function needPCM(){
  if(!current){pcm=null;pcmId=null;return}
  if(pcmId===current.id)return;
  const track=current;pcm=null;pcmId=track.id;
  if((track.duration||0)>1200)return;
  try{
    const Context=window.OfflineAudioContext||window.webkitOfflineAudioContext,ctx=new Context(2,1,22050),data=await track.blob.arrayBuffer();
    const buffer=await new Promise((resolve,reject)=>{ctx.decodeAudioData(data,resolve,reject)?.catch(()=>{})});
    if(pcmId===track.id)pcm={left:buffer.getChannelData(0),right:buffer.getChannelData(buffer.numberOfChannels>1?1:0),rate:buffer.sampleRate};
  }catch(err){console.warn(err)}
}
function samples(){
  if(!pcm||pcmId!==current?.id||audio.paused)return {left:[],right:[],mono:[],rate:22050};
  const at=Math.floor(audio.currentTime*pcm.rate),left=pcm.left.subarray(at,at+1024),right=pcm.right.subarray(at,at+1024);
  return {left,right,mono:Float32Array.from(left,(v,i)=>(v+right[i])/2),rate:pcm.rate};
}
function fft(re,im){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j|=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]]}}
  for(let len=2;len<=n;len<<=1){const a=-2*Math.PI/len;for(let i=0;i<n;i+=len)for(let k=0;k<len/2;k++){const c=Math.cos(a*k),s=Math.sin(a*k),p=i+k,q=p+len/2,tr=re[q]*c-im[q]*s,ti=re[q]*s+im[q]*c;re[q]=re[p]-tr;im[q]=im[p]-ti;re[p]+=tr;im[p]+=ti}}
}
function spectrum(mono,count,rate){
  if(mono.length<1024)return Array(count).fill(0);
  const re=new Float32Array(1024),im=new Float32Array(1024);
  for(let i=0;i<1024;i++)re[i]=mono[i]*(.5-.5*Math.cos(2*Math.PI*i/1023));
  fft(re,im);
  const low=40,high=Math.min(11000,rate/2),out=[];
  for(let band=0;band<count;band++){
    let a=Math.floor(low*(high/low)**(band/count)*1024/rate);const b=Math.floor(low*(high/low)**((band+1)/count)*1024/rate);
    a=Math.max(1,Math.min(a,511));let peak=0;for(let i=a;i<Math.max(a+1,b);i++)peak=Math.max(peak,Math.hypot(re[i],im[i])/256);
    out.push(Math.max(0,Math.min(1,(20*Math.log10(peak+1e-9)+18*band/count+55)/50)));
  }
  return out;
}
const miniLevels=Array(16).fill(0),miniPeaks=Array(16).fill(0);
function drawMiniVis(){
  const c=$("vis");if(c.hidden)return;
  needPCM();
  const x=c.getContext("2d"),W=150,H=46;x.setTransform(2,0,0,2,0,0);
  const css=getComputedStyle(document.documentElement),lcd=css.getPropertyValue("--lcd").split(",").map(Number),bg=css.getPropertyValue("--lcdbg").split(",").map(Number);
  const fg=`rgb(${lcd})`,dim=`rgb(${lcd.map((v,i)=>Math.floor(v*.22+bg[i]*.78))})`;
  x.fillStyle=`rgb(${bg})`;x.fillRect(0,0,W,H);
  const s=samples(),mode=prefs.visualizer;
  if(mode==="spectrum"){
    const targets=spectrum(s.mono,16,s.rate);
    for(let i=0;i<16;i++){const target=Math.max(.04,targets[i]);miniLevels[i]+=(target-miniLevels[i])*(target>miniLevels[i]?.65:.25);miniPeaks[i]=Math.max(miniLevels[i],miniPeaks[i]-.025);
      x.fillStyle=fg;x.fillRect(5+i*9,H-4-miniLevels[i]*(H-10),6,miniLevels[i]*(H-10));x.fillRect(5+i*9,H-6-miniPeaks[i]*(H-10),6,2)}
    x.fillStyle=`rgb(${bg})`;for(let y=4;y<H-2;y+=4)x.fillRect(0,y,W,1);
  }else if(mode==="waveform"){
    x.strokeStyle=s.mono.length?fg:dim;x.lineWidth=2;x.beginPath();
    for(let i=0;i<72;i++){const v=s.mono.length?s.mono[Math.floor(i*s.mono.length/72)]:0,y=23-Math.max(-1,Math.min(1,v*1.4))*19;i?x.lineTo(3+i*2.03,y):x.moveTo(3,y)}
    x.stroke();
  }else{
    [s.left,s.right].forEach((ch,i)=>{let sum=0;for(const v of ch)sum+=v*v;const rms=ch.length?Math.sqrt(sum/ch.length):0,level=Math.max(0,Math.min(1,(20*Math.log10(rms+1e-9)+45)/42));
      miniLevels[i]+=(level-miniLevels[i])*(level>miniLevels[i]?.55:.18);const height=3+miniLevels[i]*(H-12),px=38+i*60;
      x.fillStyle=dim;x.fillRect(px,4,14,H-8);x.fillStyle=fg;x.fillRect(px+2,H-5-height,10,height)});
  }
}
function fullVisualizer(){
  const d=makeDialog("fullviz"),view=h("canvas"),smooth=Array(64).fill(0);
  let mode="SPECTRUM",raf=0;const started=performance.now();
  const modes=["SPECTRUM","OSCILLOSCOPE","SWIRL"].map(name=>btn(name,()=>{mode=name;modes.forEach(b=>b.classList.toggle("on",b.textContent===name))},"small"+(name===mode?" on":"")));
  d.append(h("div",{class:"viz-head"},h("b",{text:"FREQUENCIES   /   LIVE VISUALIZER"}),...modes,btn("EXIT  ✕",()=>d.close(),"small")),view);
  d.onclosed=()=>cancelAnimationFrame(raf);
  d.showModal();
  const frame=now=>{
    needPCM();
    const w=view.clientWidth,hgt=view.clientHeight,ratio=Math.min(2,devicePixelRatio||1);
    if(view.width!==Math.round(w*ratio)){view.width=Math.round(w*ratio);view.height=Math.round(hgt*ratio)}
    const x=view.getContext("2d");x.setTransform(ratio,0,0,ratio,0,0);x.fillStyle="#050505";x.fillRect(0,0,w,hgt);
    const accent=getComputedStyle(document.documentElement).getPropertyValue("--accent"),fg=mode==="SWIRL"?accent:"#d9d9d9",t=(now-started)/1000,s=samples();
    x.textAlign="center";x.fillStyle=fg;x.font="700 17px Consolas,Menlo,monospace";x.fillText(current?.title||"FREQUENCIES",w/2,35,w-20);
    x.fillStyle="#777";x.font="700 10px Consolas,Menlo,monospace";x.fillText(current?.artist||"FULL-SCREEN AUDIO DISPLAY",w/2,56,w-20);
    spectrum(s.mono,64,s.rate).forEach((v,i)=>smooth[i]+=(v-smooth[i])*(v>smooth[i]?.65:.2));
    if(mode==="SPECTRUM"){
      const gap=1.5,bw=Math.max(1.5,(w-24-gap*63)/64);
      smooth.forEach((v,i)=>{const bh=Math.max(.01,v)*hgt*.67,px=12+i*(bw+gap);x.fillStyle=fg;x.fillRect(px,hgt-45-bh,bw,bh);x.fillStyle="#5a5a5a";x.fillRect(px,hgt-48-bh,bw,3)});
    }else if(mode==="OSCILLOSCOPE"){
      x.strokeStyle=fg;x.lineWidth=3;x.beginPath();
      for(let i=0;i<256;i++){const v=s.mono.length?s.mono[Math.floor(i*s.mono.length/256)]:0,y=hgt*.55-Math.max(-1,Math.min(1,v*1.4))*hgt*.32;i?x.lineTo(i*w/255,y):x.moveTo(0,y)}
      x.stroke();
    }else{
      for(let ring=0;ring<18;ring++){const level=smooth[Math.floor(ring*64/18)],radius=20+ring*Math.max(7,Math.min(w,hgt)*.024),start=(t*46+ring*29)%360*Math.PI/180;
        x.strokeStyle=ring%3===0?fg:"#777";x.lineWidth=1+level*9;x.beginPath();x.arc(w/2,hgt*.55,radius,-start,-start-(40+level*300)*Math.PI/180,true);x.stroke()}
    }
    raf=requestAnimationFrame(frame);
  };
  raf=requestAnimationFrame(frame);
}

/* ---------- player bar ---------- */
function marquee(node,text){
  if(node.dataset.text===text&&node.clientWidth===+node.dataset.width)return;
  node.dataset.text=text;node.dataset.width=node.clientWidth;node.classList.remove("run");
  const span=node.firstElementChild;span.textContent=text;
  if(span.offsetWidth>node.clientWidth){const gap="\u2003\u2003\u2003";span.textContent=text+gap+text+gap;node.style.setProperty("--dur",(span.offsetWidth/2/36)+"s");node.classList.add("run")}
}
function updatePlayer(){
  const active=!!current&&!audio.paused,pos=current?(pendingResume??audio.currentTime):0,dur=current?(Number.isFinite(audio.duration)&&audio.duration||current.duration||0):0;
  marquee($("lcd-title"),current?current.title:"Choose an album");
  marquee($("lcd-artist"),current?current.artist:"Your music library");
  $("lcd-state").className=active?"playing":"paused";
  $("lcd-time").textContent=(timeRemaining?"-":"")+fmt(timeRemaining?dur-pos:pos);$("lcd-total").textContent="/ "+fmt(dur);
  $("play").firstElementChild.className=active?"i-pause":"i-play";$("play").setAttribute("aria-label",active?"Pause":"Play");
  $("shuffle").classList.toggle("on",shuffle);
  const fraction=dur?pos/dur:0;
  for(const seek of [$("seek"),$("mini-seek")]){if(seek&&!seek.matches(":active"))seek.value=Math.round(fraction*1000);seek?.style.setProperty("--fill",seek.value/10+"%")}
  if($("mini-time"))$("mini-time").textContent=`${fmt(pos)} / ${fmt(dur)}`;
  const mini=document.querySelector(".mini-play");if(mini)mini.textContent=active?"Ⅱ":"▶";
  document.title=current?`♪ ${current.title}  —  ${current.artist}   ·   Frequencies`:"Frequencies  ·  Music Player";
}
function seekTo(fraction){
  if(!current||!audio.duration)return;
  pendingResume=null;audio.currentTime=audio.duration*fraction;updatePlayer();
}

/* ---------- ticking: time, lyrics, listening stats, gapless ---------- */
function tick(){
  const now=Date.now(),elapsed=Math.min(1,Math.max(0,(now-lastTick)/1000));lastTick=now;
  if(current&&!audio.paused){
    stat(current).listened+=elapsed;
    if(now-lastSave>15000){saveStats();saveResume();lastSave=now}
    if(prefs.gapless&&audio.duration&&audio.duration-audio.currentTime<.12&&audio.duration-audio.currentTime>0)stepTrack(1);
  }
  updatePlayer();
  if(lyrics.length&&$("plate")){let line=-1;for(let i=0;i<lyrics.length&&lyrics[i][0]<=audio.currentTime;i++)line=i;if(line!==lyricLine)drawLyrics()}
}

/* ---------- importing ---------- */
function readDuration(file){
  return new Promise(resolve=>{
    const u=URL.createObjectURL(file),a=document.createElement("audio");let done=false;
    const finish=d=>{if(done)return;done=true;clearTimeout(timer);a.removeAttribute("src");URL.revokeObjectURL(u);resolve(Number.isFinite(d)?d:0)};
    const timer=setTimeout(()=>finish(0),5000);
    a.preload="metadata";a.onloadedmetadata=()=>finish(a.duration);a.onerror=()=>finish(0);a.src=u;
  });
}
async function shrinkImage(picture,max){
  if(!picture)return null;
  try{
    const bitmap=await createImageBitmap(picture),scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));
    const c=h("canvas",{width:Math.round(bitmap.width*scale),height:Math.round(bitmap.height*scale)});
    c.getContext("2d").drawImage(bitmap,0,0,c.width,c.height);bitmap.close?.();
    return await new Promise(resolve=>c.toBlob(resolve,"image/jpeg",.9));
  }catch{return null}
}
async function describe(file,relative){
  const tags=await readTags(file),parts=relative.split("/").filter(Boolean),stem=parts[parts.length-1].replace(/\.[^.]+$/,""),number=stem.match(/^(\d{1,3})[ ._-]+/);
  return {title:norm(tags.title)||stem.replace(/^\d{1,3}[ ._-]+/,"").trim()||stem,artist:norm(tags.artist||tags.albumArtist)||UNKNOWN,albumArtist:norm(tags.albumArtist),
    album:norm(tags.album)||(parts.length>1?parts[parts.length-2]:LOOSE),trackNo:parseInt(tags.track,10)||(number?Number(number[1]):0),disc:parseInt(tags.disc,10)||0,
    year:norm(tags.year).slice(0,4),genre:norm(tags.genre),lyrics:tags.lyrics||"",syncedText:tags.syncedText||"",synced:tags.synced||null,
    art:await shrinkImage(tags.picture,900),meta:META};
}
const stemOf=name=>fold(name.split("/").pop().replace(/\.[^.]+$/,""));
function sameSong(a,b){
  if(a.artist===UNKNOWN||fold(a.title)!==fold(b.title)||fold(a.artist)!==fold(b.artist)||fold(a.album)!==fold(b.album))return false;
  return a.duration>0&&b.duration>0&&Math.abs(a.duration-b.duration)<=2;
}
async function importFiles(input){
  const files=[...input.files];input.value="";
  if(importing||!files.length)return;
  const audioFiles=files.filter(f=>/\.(mp3|m4a|aac|wav|flac|ogg|opus|aif|aiff)$/i.test(f.name)||f.type.startsWith("audio/")&&!/\.(mid|midi|wma)$/i.test(f.name));
  const lrcFiles=files.filter(f=>/\.lrc$/i.test(f.name));
  if(!audioFiles.length&&!lrcFiles.length){status("No supported audio files selected");return}
  importing=true;let added=0,skipped=0,done=0,attached=0;
  for(const file of audioFiles){
    status(`Adding music  ·  ${++done} of ${audioFiles.length}  ·  ${file.name.slice(0,42)}`);
    try{
      const relative=file.webkitRelativePath||file.name,id=`${relative.toLowerCase()}|${file.size}|${file.lastModified}`;
      if(byId(id)){skipped++;continue}
      const track={id,path:relative,...await describe(file,relative),duration:await readDuration(file),blob:file,added:Date.now()};
      if(library.some(t=>sameSong(t,track))){skipped++;continue}
      await put("tracks",track);library.push(track);added++;
    }catch(err){console.error(err);skipped++}
  }
  /* .lrc files picked along with songs attach to the song with the same file name */
  for(const file of lrcFiles){
    const track=library.find(t=>stemOf(t.path)===stemOf(file.name));
    if(!track)continue;
    track.lrc=await file.text();await put("tracks",track);attached++;
    if(track===current)setLyrics(track);
  }
  importing=false;changed();render();
  status(`Added ${added} songs`+(attached?`  ·  ${attached} lyric files`:"")+(skipped?`  ·  skipped ${skipped}`:""));
}
/* Songs from earlier versions are re-read so nothing has to be added again. */
async function upgradeLibrary(){
  const old=library.filter(t=>t.meta!==META);
  if(!old.length)return;
  status("Reading song tags…");
  for(const t of old){
    try{
      const path=t.path||t.id.split("|").slice(0,-2).join("|");
      const relative=t.blob.name&&t.blob.name.toLowerCase()===path.toLowerCase()?t.blob.name:path;
      const info=await describe(t.blob,relative);
      if(!t.meta&&!path.includes("/")&&info.album===t.title)info.album=LOOSE;
      Object.assign(t,info,{path:relative});await put("tracks",t);
    }catch(err){console.warn("Could not upgrade",t.id,err)}
  }
  changed();render();status("Library updated");
}

/* ---------- removing ---------- */
async function removeTracks(tracks){
  const gone=new Set(tracks.map(t=>t.id));
  try{
    for(const id of gone)await del("tracks",id);
    for(const [name,ids] of Object.entries(playlists))if(ids.some(id=>gone.has(id)))await savePlaylist(name,ids.filter(id=>!gone.has(id)));
  }catch(err){console.error(err);status("Could not remove from this phone's storage");return}
  library=library.filter(t=>!gone.has(t.id));queue=queue.filter(id=>!gone.has(id));songOrder=songOrder.filter(t=>!gone.has(t.id));history=history.filter(e=>!gone.has(e.id));
  for(const id of gone){delete stats[id];forgetArt(id)}
  saveStats();store("freq-queue",queue);store("freq-history",history);changed();
  if(current&&gone.has(current.id))stopPlayback();
  currentAlbum=null;if(page!=="songs")page="home";
  render();refreshWindows();status(gone.size===1?"Removed from library":`Removed ${gone.size} songs`);
}
function removeSong(t){if(confirm(`Remove "${t.title}" from the library?\n\nThe original audio file will be kept.`))removeTracks([t])}
function clearLibrary(){
  if(importing){status("Wait for the current import to finish.");return}
  if(!library.length){status("Your library is already empty.");return}
  if(confirm(`Remove all ${library.length} songs from the library?\n\nThis also clears the queue and songs in your playlists. Your original audio files will be kept.`))removeTracks([...library]).then(()=>status("Library cleared"));
}

/* ---------- per-song menu ---------- */
function setMark(t,key,value){stat(t)[key]=value;saveStats();if(page!=="home")render();refreshWindows();status(key==="favorite"?"Favorite saved":"Rating saved")}
function trackMenu(t,extra=[]){
  const s=stats[t.id]||{};
  menu(t.title,[
    ["Play Now",()=>playTrack(t)],["Play Next",()=>enqueue(t,true)],["Add to Queue",()=>enqueue(t)],["Start Radio from This Song",()=>startRadio(t)],null,
    [s.favorite?"♥ Remove Favorite":"♡ Add to Favorites",()=>setMark(t,"favorite",!s.favorite)],
    ["Rate Song  ▸",()=>menu("Rate Song",[...[1,2,3,4,5].map(n=>[`${"★".repeat(n)}  ${n} star${n===1?"":"s"}`,()=>setMark(t,"rating",n)]),["Clear Rating",()=>setMark(t,"rating",0)]])],
    ["Add to Playlist  ▸",()=>menu("Add to Playlist",[...playlistNames().map(name=>[name,()=>addToPlaylist(name,[t])]),null,["New Playlist…",()=>newPlaylist([t])]])],
    ...extra,null,["Remove from Library",()=>removeSong(t)]]);
}
async function addToPlaylist(name,tracks){
  await savePlaylist(name,[...new Set([...(playlists[name]||[]),...tracks.filter(Boolean).map(t=>t.id)])]);
  refreshWindows();status(`Added to playlist  ·  ${name}`);
}
async function newPlaylist(tracks=[]){
  const name=norm(prompt("Playlist name:"));if(!name)return null;
  if(playlists[name]){status("Choose another playlist name.");return null}
  await savePlaylist(name,[]);if(tracks.length)await addToPlaylist(name,tracks);return name;
}

/* ---------- Tools windows ---------- */
const line=t=>`${t.title}   ·   ${t.artist}`;
function queueWindow(){
  const selected=new Set;
  openWindow("UP NEXT",(body,win)=>{
    const tracks=tracksOf(queue);
    const move=d=>{const i=[...selected][0];if(i===undefined)return;const j=Math.max(0,Math.min(queue.length-1,i+d));[queue[i],queue[j]]=[queue[j],queue[i]];selected.clear();selected.add(j);store("freq-queue",queue);win.refresh()};
    const save=()=>{store("freq-queue",queue);win.refresh()};
    body.append(h("p",{text:"Queue a track or album; tracks play in order before the album continues."}),
      listBox(tracks.map((t,i)=>`${String(i+1).padStart(2,"0")}   ${line(t)}`),selected,(i,box)=>single(selected,i,box)),
      h("div",{class:"actions"},
        btn("ADD CURRENT",()=>{enqueue(current);win.refresh()},"small"),
        btn("ADD ALBUM",()=>{(currentAlbum?.tracks||[]).forEach(t=>enqueue(t));win.refresh()},"small"),
        btn("↑",()=>move(-1),"small"),btn("↓",()=>move(1),"small"),
        btn("REMOVE",()=>{const i=[...selected][0];if(i!==undefined){queue.splice(i,1);selected.clear();save()}},"small"),
        btn("SAVE QUEUE",async()=>{if(!queue.length)return;const name=norm(prompt("Playlist name:"));if(!name||playlists[name]&&!confirm(`Replace '${name}' with this queue?`))return;await savePlaylist(name,[...queue]);status(`Queue saved  ·  ${name}`)},"small"),
        btn("PLAY SELECTED",()=>{const i=[...selected][0];if(i===undefined)return;const [id]=queue.splice(i,1);selected.clear();save();const t=byId(id);if(t){win.close();playFrom(t)}},"small accent end"),
        btn("CLEAR QUEUE",()=>{queue=[];selected.clear();save()},"small end")));
  });
}
function playlistWindow(){
  let name=null;const chosen=new Set,song=new Set;
  openWindow("PLAYLISTS",(body,win)=>{
    const names=playlistNames();if(!playlists[name]){name=null;chosen.clear()}else{chosen.clear();chosen.add(names.indexOf(name))}
    const tracks=name?tracksOf(playlists[name]):[];
    body.append(listBox(names,chosen,i=>{name=names[i];song.clear();win.refresh()},"short"),
      listBox(tracks.map(line),song,(i,box)=>single(song,i,box)),
      h("div",{class:"actions"},
        btn("NEW",async()=>{const made=await newPlaylist();if(made){name=made;win.refresh()}},"small"),
        btn("ADD TRACK",()=>{if(name&&current)addToPlaylist(name,[current])},"small"),
        btn("ADD ALBUM",()=>{if(name&&currentAlbum)addToPlaylist(name,currentAlbum.tracks)},"small"),
        btn("REMOVE SONG",async()=>{const i=[...song][0];if(name&&i!==undefined){song.clear();await savePlaylist(name,tracks.filter((_,n)=>n!==i).map(t=>t.id));win.refresh()}},"small"),
        btn("DELETE PLAYLIST",async()=>{if(name&&confirm(`Delete '${name}'?`)){await del("playlists",name);delete playlists[name];name=null;win.refresh()}},"small"),
        btn("PLAY",()=>{if(!tracks.length){status("Choose a playlist with songs in it");return}const i=[...song][0]??0;win.close();playList(tracks.slice(i))},"accent end")));
  });
}
const RULES={favorite:"Favorites",rated:"Rated 4+ stars",never:"Never played",forgotten:"Forgotten (30+ days)",recent:"Recently played (25)",most_played:"Most played (25)",genre:"Genre",artist:"Artist"};
function smartTracks(rule){
  const s=t=>stats[t.id]||{},cut=Date.now()-30*864e5;
  switch(rule.type){
    case"favorite":return library.filter(t=>s(t).favorite);
    case"rated":return library.filter(t=>s(t).rating>=4);
    case"genre":case"artist":return library.filter(t=>fold(t[rule.type])===fold(rule.value));
    case"never":return library.filter(t=>!s(t).plays);
    case"forgotten":return library.filter(t=>!s(t).last||s(t).last<cut);
    case"recent":return library.filter(t=>s(t).last).sort((a,b)=>s(b).last-s(a).last).slice(0,25);
    case"most_played":return library.filter(t=>s(t).plays).sort((a,b)=>s(b).plays-s(a).plays).slice(0,25);
    default:return [];
  }
}
function smartWindow(){
  let name=null;const chosen=new Set,song=new Set;
  openWindow("SMART PLAYLISTS",(body,win)=>{
    const names=Object.keys(smart).sort((a,b)=>a.localeCompare(b));if(!smart[name])name=null;
    chosen.clear();if(name)chosen.add(names.indexOf(name));
    const tracks=name?smartTracks(smart[name]):[];
    const create=()=>{
      const title=norm(prompt("Name this smart playlist:"));if(!title)return;
      const add=(type,value="")=>{smart[title]={type,value};store("freq-smart",smart);name=title;win.refresh()};
      menu("Choose a rule",Object.entries(RULES).map(([type,label])=>[label,()=>{
        if(type!=="genre"&&type!=="artist")return add(type);
        const values=[...new Set(library.map(t=>t[type]).filter(Boolean))].sort();
        menu(`Match which ${type}?`,values.map(v=>[v,()=>add(type,v)]));
      }]));
    };
    body.append(listBox(names,chosen,i=>{name=names[i];song.clear();win.refresh()},"short"),
      listBox(tracks.map(line),song,(i,box)=>single(song,i,box)),
      h("div",{class:"actions"},btn("NEW SMART PLAYLIST",create,"small accent"),
        btn("DELETE",()=>{if(name){delete smart[name];store("freq-smart",smart);name=null;win.refresh()}},"small"),
        btn("PLAY",()=>{if(!tracks.length){status("This smart playlist has no matching tracks yet.");return}win.close();playList(tracks.slice([...song][0]??0))},"accent end")));
  });
}
const stamp=ms=>ms?new Date(ms).toLocaleString(undefined,{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}):"Never played";
function statsWindow(){
  let tab="MOST PLAYED";
  openWindow("YOUR LISTENING",(body,win)=>{
    const hours=Math.floor(library.reduce((n,t)=>n+(stats[t.id]?.listened||0),0)/3600),artists=new Set(library.map(t=>t.artist).filter(a=>a!==UNKNOWN)).size;
    const lists={
      "MOST PLAYED":[...library].sort((a,b)=>(stats[b.id]?.plays||0)-(stats[a.id]?.plays||0)).slice(0,30).map(t=>[t,stats[t.id]?.last]),
      "RECENTLY PLAYED":library.filter(t=>stats[t.id]?.last).sort((a,b)=>stats[b.id].last-stats[a.id].last).slice(0,30).map(t=>[t,stats[t.id].last]),
      "PLAY HISTORY":history.slice(-60).reverse().map(e=>[byId(e.id),e.at]).filter(r=>r[0])};
    const rows=lists[tab];
    body.append(h("p",{text:`${library.length} tracks  ·  ${artists} artists  ·  ${hours} hours listened`}),
      h("div",{class:"actions"},Object.keys(lists).map(k=>btn(k,()=>{tab=k;win.refresh()},"small"+(k===tab?" accent":"")))),
      listBox(rows.map(([t,at])=>`${line(t)}  ·  ${tab==="PLAY HISTORY"?stamp(at):`${stats[t.id]?.plays||0} plays  ·  ${stamp(at)}`}`),new Set,i=>{win.close();playFrom(rows[i][0])}),
      h("p",{text:"Tap a song to play it."}));
  });
}
function discoverWindow(){
  let mode="Forgotten (30+ days)",results=null;const selected=new Set;
  openWindow("REDISCOVER YOUR COLLECTION",(body,win)=>{
    if(!results){
      const cut=Date.now()-30*864e5;
      results=(mode==="Never played"?library.filter(t=>!stats[t.id]?.plays):mode==="Random picks"?[...library].sort(()=>Math.random()-.5).slice(0,25):library.filter(t=>!stats[t.id]?.last||stats[t.id].last<cut)).slice(0,100);
    }
    const select=h("select",{class:"text-input",onchange:e=>{mode=e.target.value;results=null;selected.clear();win.refresh()}},["Never played","Forgotten (30+ days)","Random picks"].map(v=>h("option",{text:v,selected:v===mode})));
    body.append(h("div",{class:"field"},select),listBox(results.map(line),selected,(i,box)=>single(selected,i,box)),
      h("div",{class:"actions"},btn("ADD ALL TO QUEUE",()=>{queue.push(...results.map(t=>t.id));store("freq-queue",queue);status(`Added ${results.length} discoveries to queue`)},"small"),
        btn("PLAY SELECTED",()=>{const i=[...selected][0];if(i!==undefined){win.close();playFrom(results[i])}},"small accent end")));
  });
}
function burnWindow(){
  const tracks=[...library].sort((a,b)=>a.artist.localeCompare(b.artist)||a.title.localeCompare(b.title)),chosen=[],left=new Set,right=new Set;
  const name=h("input",{class:"text-input",value:"Burn Mix","aria-label":"Playlist name"});
  openWindow("BURN A MIX",(body,win)=>{
    const used=chosen.reduce((n,t)=>n+(t.duration||0),0);
    const add=()=>{let total=used;for(const i of left){const t=tracks[i];if(chosen.includes(t))continue;if(total+(t.duration||0)>MAX_CD){status(`CD is full  ·  ${t.title} would exceed the 80 minute limit.`);continue}chosen.push(t);total+=t.duration||0}left.clear();win.refresh()};
    const leftTop=body.querySelector(".box")?.scrollTop||0;
    const lib=listBox(tracks.map(t=>`${t.artist}  ·  ${t.title}  ·  ${fmt(t.duration)}`),left,(i,box)=>toggle(left,i,box));
    body.replaceChildren(h("p",{text:"Pick tracks and add them to the blank CD. Save the finished disc as a playlist."}),
      h("div",{class:"section-label",text:"LIBRARY"}),lib,
      h("div",{class:"section-label",text:"CD-R  ·  80 MINUTES"}),
      listBox(chosen.map(t=>`${t.title}  ·  ${fmt(t.duration)}`),right,(i,box)=>toggle(right,i,box),"short"),
      h("div",{class:"meter"},h("i",{style:`width:${Math.min(100,used/MAX_CD*100)}%`}),h("span",{text:`${fmt(used)} / 80:00`})),
      h("div",{class:"section-label",text:`${fmt(used)} / 80:00   ·   ${chosen.length} TRACK${chosen.length===1?"":"S"}`}),
      h("div",{class:"actions"},btn("ADD SELECTED  →",add,"small"),
        btn("REMOVE FROM CD",()=>{for(const i of [...right].sort((a,b)=>b-a))chosen.splice(i,1);right.clear();win.refresh()},"small")),
      h("div",{class:"actions"},name,btn("SAVE AS PLAYLIST",async()=>{
        if(!chosen.length){status("Add at least one track first.");return}
        const title=norm(name.value)||"Burn Mix";if(playlists[title]&&!confirm(`Replace '${title}'?`))return;
        await savePlaylist(title,chosen.map(t=>t.id));win.close();status(`Saved ${chosen.length} tracks as '${title}'.`)},"accent end")));
    lib.scrollTop=leftTop;
  });
}
function filterWindow(){
  openWindow("LIBRARY FILTERS",(body,win)=>{
    const selects={},values=key=>["Any",...[...new Set(library.map(t=>t[key]).filter(Boolean))].sort((a,b)=>a.localeCompare(b))];
    for(const [label,key] of [["ARTIST","artist"],["GENRE","genre"],["YEAR","year"]]){
      selects[key]=h("select",null,values(key).map(v=>h("option",{text:v,selected:v===(filters[key]||"Any")})));
      body.append(h("label",{class:"field"},label,selects[key]));
    }
    const recent=h("input",{type:"checkbox",checked:filters.recent});
    body.append(h("label",{class:"field"},"Recently added (last 30 days)",recent),
      h("div",{class:"actions"},btn("RESET",()=>{for(const s of Object.values(selects))s.value="Any";recent.checked=false},"small"),
        btn("APPLY FILTERS",()=>{for(const [k,s] of Object.entries(selects))filters[k]=s.value==="Any"?"":s.value;filters.recent=recent.checked;viewCache=null;flowIndex=0;win.close();go("home")},"accent end")));
  });
}
function playbackWindow(){
  openWindow("PLAYBACK POLISH",(body,win)=>{
    const gapless=h("input",{type:"checkbox",checked:prefs.gapless});
    body.append(h("label",{class:"field"},"CROSSFADE",h("select",{disabled:true},h("option",{text:"Off"}))),
      h("p",{text:"Crossfade isn't available: iPhone web apps can't fade one song's volume into another without losing lock-screen playback."}),
      h("label",{class:"field"},"Gapless album playback",gapless),
      h("div",{class:"actions"},btn("SAVE",()=>{prefs.gapless=gapless.checked;savePrefs();win.close()},"accent end")));
  });
}
function albumDetails(){
  const a=currentAlbum;
  if(!a){status("Open an album first to see its details.");return}
  alert(`${a.name}\n${a.artist}\n\nYear: ${a.year||"Unknown"}\nGenre: ${a.genre||"Unknown"}\nTracks: ${a.tracks.length}`);
}
let coverAlbum=null;
function replaceCover(){if(!currentAlbum){status("Open an album before changing its artwork.");return}coverAlbum=currentAlbum.name;$("cover-input").click()}
async function coverChosen(input){
  const file=input.files[0];input.value="";if(!file)return;
  const art=await shrinkImage(file,1200);
  if(!art){status("Couldn't use this image");return}
  for(const t of library.filter(t=>t.album===coverAlbum)){t.art=art;forgetArt(t.id);await put("tracks",t)}
  changed();currentAlbum=allAlbums().find(a=>a.name===coverAlbum)||null;render();applyCoverAccent();status("Album cover replaced");
}
function miniPlayer(){if(page!=="mini"){returnPage=page;go("mini")}}
function toolsMenu(){
  menu("TOOLS",[
    ["Play Queue",queueWindow],["Playlists",playlistWindow],["Smart Playlists…",smartWindow],["Listening Stats & History…",statsWindow],["Discover Forgotten Music…",discoverWindow],
    ["Start Radio from Current Track",()=>startRadio(current)],
    ["Start Radio from Current Album",()=>{const t=currentAlbum?.tracks;if(!t){status("Open an album to start album radio");return}startRadio(t.includes(current)?current:t[0])}],
    ["Mini Player",miniPlayer],["Full-screen Visualizer…",fullVisualizer],["Burn a Mix…",burnWindow],["Library Filters…",filterWindow],["Clear Library…",clearLibrary],
    ["Visualizer  ▸",()=>menu("Visualizer",[["spectrum","Spectrum Bars"],["waveform","Waveform"],["vu","Dual VU Meter"]].map(([mode,label])=>[(prefs.visualizer===mode?"✓  ":"      ")+label,()=>{prefs.visualizer=mode;savePrefs()}]))],
    ["Playback Options…",playbackWindow],null,
    ["Album Details…",albumDetails],["Replace Album Cover…",replaceCover],["Add Current Track to Queue",()=>enqueue(current)]]);
}
function styleMenu(){
  const restyle=()=>{savePrefs();applyCoverAccent();render()};
  menu("STYLE",[
    ...Object.keys(SKINS).map(name=>[(name===prefs.skin?"✓  ":"      ")+name,()=>{prefs.skin=name;prefs.accent=SKINS[name].accent;restyle()}]),null,
    ["      Accent colour only  ▸",()=>menu("Accent colour only",Object.entries(SKINS).map(([name,s])=>[name,()=>{prefs.accent=s.accent;restyle()}]))],
    [(prefs.match?"✓  ":"      ")+"Match colours to cover art",()=>{prefs.match=!prefs.match;restyle()}],
    [(prefs.sounds?"✓  ":"      ")+"Button click sounds",()=>{prefs.sounds=!prefs.sounds;savePrefs();click()}]]);
}
function importLyrics(){if(!current){status("Start a song first, then attach its timed .LRC lyrics.");return}$("lyrics-input").click()}
async function lyricsChosen(input){
  const file=input.files[0];input.value="";if(!file||!current)return;
  current.lrc=await file.text();await put("tracks",current);setLyrics(current);
  if(page==="album"||page==="nowplaying")render();else go("nowplaying");
  status(`${lyrics.length?"Synced lyrics":"Lyrics"} loaded  ·  ${file.name}`);
}
let clickContext=null;
function click(){
  if(!prefs.sounds)return;
  clickContext=clickContext||new (window.AudioContext||window.webkitAudioContext)();
  const c=clickContext,o=c.createOscillator(),g=c.createGain();o.frequency.value=2100;g.gain.setValueAtTime(.12,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.015);o.connect(g).connect(c.destination);o.start();o.stop(c.currentTime+.02);
}

/* ---------- start ---------- */
function bind(){
  document.addEventListener("pointerdown",e=>{if(e.target.closest("button"))click()});
  $("back").onclick=back;$("shuffle-all").onclick=shuffleEverything;
  $("add-music").onclick=()=>$("file-input").click();$("add-folder").onclick=()=>$("folder-input").click();
  $("file-input").onchange=$("folder-input").onchange=e=>importFiles(e.target);
  $("lyrics-input").onchange=e=>lyricsChosen(e.target);$("cover-input").onchange=e=>coverChosen(e.target);
  $("style-button").onclick=styleMenu;$("tools-button").onclick=toolsMenu;$("lyrics-button").onclick=importLyrics;
  $("search").oninput=()=>{query=fold($("search").value);viewCache=null;flowIndex=0;if(page==="mini"||page==="nowplaying")return;if(page==="songs")drawSongs();else render()};
  $("search").onkeydown=e=>{if(e.key==="Enter")e.target.blur()};
  $("lcd").onclick=()=>{timeRemaining=!timeRemaining;updatePlayer()};
  $("now-button").onclick=()=>go("nowplaying");
  $("shuffle").onclick=toggleShuffle;$("prev").onclick=previous;$("next").onclick=()=>stepTrack(1);$("play").onclick=togglePlay;
  $("seek").oninput=()=>{$("seek").style.setProperty("--fill",$("seek").value/10+"%");seekTo($("seek").value/1000)};
  /* iOS ignores volume set by web pages, so the slider only appears where it works */
  if(isIOS)$("volume-row").hidden=true;
  else{const v=$("volume");v.value=prefs.volume;const apply=()=>{audio.volume=v.value/100;v.style.setProperty("--fill",v.value+"%")};apply();v.oninput=()=>{apply();prefs.volume=+v.value;savePrefs()}}
  audio.onplay=()=>updatePlayer();audio.onpause=()=>{updatePlayer();saveResume()};audio.onended=()=>stepTrack(1);audio.ontimeupdate=tick;
  audio.onloadedmetadata=()=>{
    if(pendingResume!==null){audio.currentTime=pendingResume>audio.duration-5?0:pendingResume;pendingResume=null}
    if(current&&!current.duration&&Number.isFinite(audio.duration)){current.duration=audio.duration;put("tracks",current).catch(()=>{})}
    updatePlayer();
  };
  addEventListener("pagehide",()=>{saveStats();saveResume()});
  addEventListener("resize",()=>{if(page==="home"){flow?.draw()}else if(page==="album"||page==="nowplaying")render()});
  addEventListener("keydown",e=>{if(e.target.tagName==="INPUT"||document.querySelector("dialog[open]"))return;
    if(e.code==="Space"){e.preventDefault();togglePlay()}else if(e.key==="ArrowLeft")flow?.move(-1);else if(e.key==="ArrowRight")flow?.move(1);else if(e.key==="Enter"&&page==="home"&&flow)openAlbum(flow.index)});
  setInterval(()=>{if(!document.hidden)drawMiniVis()},60);
}
async function start(){
  applyColors();
  try{
    db=await openDB();library=await getAll("tracks");
    playlists=Object.fromEntries((await getAll("playlists")).map(p=>[p.name,p.ids]));
  }catch(err){console.error(err);status("Local music storage is unavailable in this browser");return}
  for(const t of library){t.album=t.album||LOOSE;t.artist=t.artist||UNKNOWN;t.path=t.path||t.id.split("|").slice(0,-2).join("|")}
  bind();render();
  navigator.storage?.persist?.().catch(()=>{});
  if("serviceWorker"in navigator&&location.protocol.startsWith("http"))navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).catch(()=>{});
  await upgradeLibrary();
  const saved=load("freq-resume",null),track=saved&&byId(saved.id);
  if(track&&!current){currentAlbum=albumFor(track);playTrack(track,saved.position||0)}
}
start();
})();
