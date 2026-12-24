/* Online: always fetch the newest files. Offline or very slow: use the saved copy. */
const CACHE="frequencies-phone-v3";
const FILES=["./","./index.html","./style.css","./tags.js","./flow.js","./app.js","./manifest.webmanifest","./icon-180.png","./icon-512.png"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES.map(f=>new Request(f,{cache:"reload"})))).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("frequencies-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=="GET"||url.origin!==location.origin)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const network=fetch(request.url,{cache:"no-cache"}).then(async response=>{if(response.ok)await cache.put(request,response.clone());return response});
    const saved=await cache.match(request,{ignoreSearch:true})||(request.mode==="navigate"?await cache.match("./index.html"):undefined);
    if(!saved)return network;
    const slow=new Promise(resolve=>setTimeout(()=>resolve(saved),3000));
    return Promise.race([network.then(r=>r.ok?r:saved),slow]).catch(()=>saved);
  })());
});
