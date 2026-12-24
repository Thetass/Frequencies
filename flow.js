/* Album Flow. Same camera, cover geometry and floor reflection as the desktop GPU renderer. */
(()=>{"use strict";
const CAM=1100,FOLD=33*Math.PI/180,FLOOR_LENGTH=.85,REFLECT=.62,REFLECTION=.62,TEX=512,SPEED=15;
class Flow{
  constructor(canvas,opts){
    this.canvas=canvas;this.opts=opts;this.position=0;this.target=0;this.velocity=0;this.raf=0;this.textures=new Map;this.hits=[];this.sheen=null;
    const gl=this.gl=canvas.getContext("webgl",{antialias:true,alpha:false});
    if(!gl)return;
    const shader=(type,src)=>{const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);return s};
    const p=gl.createProgram();
    gl.attachShader(p,shader(gl.VERTEX_SHADER,`attribute vec3 p;attribute vec2 t;attribute float a;uniform vec3 s;varying vec2 v;varying float f;
      void main(){float w=${CAM.toFixed(1)}-p.z;gl_Position=vec4(2.0*p.x*${CAM.toFixed(1)}/s.x,(1.0-2.0*s.z/s.y)*w+2.0*p.y*${CAM.toFixed(1)}/s.y,0.0,w);v=t;f=a;}`));
    gl.attachShader(p,shader(gl.FRAGMENT_SHADER,`precision mediump float;uniform sampler2D u;uniform vec4 c;varying vec2 v;varying float f;void main(){gl_FragColor=texture2D(u,v)*c*vec4(1.0,1.0,1.0,f);}`));
    gl.linkProgram(p);gl.useProgram(p);
    this.loc={p:gl.getAttribLocation(p,"p"),t:gl.getAttribLocation(p,"t"),a:gl.getAttribLocation(p,"a"),s:gl.getUniformLocation(p,"s"),c:gl.getUniformLocation(p,"c")};
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    for(const [name,size,offset] of [["p",3,0],["t",2,12],["a",1,20]]){gl.enableVertexAttribArray(this.loc[name]);gl.vertexAttribPointer(this.loc[name],size,gl.FLOAT,false,24,offset)}
    gl.enable(gl.BLEND);
    this.glowTex=this.upload(makeGlow());this.sheenTex=this.upload(makeSheen());
    this.bind();
  }
  upload(source,tex){
    const gl=this.gl;tex=tex||gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    for(const [k,v] of [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]])gl.texParameteri(gl.TEXTURE_2D,k,v);
    return tex;
  }
  texture(album){
    const key=this.opts.key(album);let e=this.textures.get(key);
    if(!e){
      e={tex:this.upload(makeCover(null,album))};this.textures.set(key,e);
      this.opts.art(album).then(image=>{if(image&&this.textures.get(key)===e){this.upload(makeCover(image,album),e.tex);this.draw()}});
      while(this.textures.size>40){const [old,v]=this.textures.entries().next().value;this.gl.deleteTexture(v.tex);this.textures.delete(old)}
    }else{this.textures.delete(key);this.textures.set(key,e)}
    return e.tex;
  }
  quad(tex,verts,color=[1,1,1,1],mode){
    const gl=this.gl;gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform4fv(this.loc.c,color);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts.flat()),gl.STREAM_DRAW);
    gl.drawArrays(mode===undefined?gl.TRIANGLE_FAN:mode,0,verts.length);
  }
  rect(tex,x,y,w,h,color){
    const X=x-this.w/2,Y=this.hy-y;
    this.quad(tex,[[X,Y,0,0,0,1],[X+w,Y,0,1,0,1],[X+w,Y-h,0,1,1,1],[X,Y-h,0,0,1,1]],color);
  }
  invalidate(){this.backdropKey=null;this.draw()}
  draw(){
    const gl=this.gl,c=this.canvas;if(!gl||!c.isConnected)return;
    const w=c.clientWidth,h=c.clientHeight;if(w<8||h<8)return;
    const ratio=Math.min(3,window.devicePixelRatio||1);
    if(c.width!==Math.round(w*ratio)||c.height!==Math.round(h*ratio)){c.width=Math.round(w*ratio);c.height=Math.round(h*ratio)}
    const center=Math.min(420,w*.62,h*.56),cx=w/2,cy=center/2+Math.max(10,h*.05),hy=Math.round(cy+center*.55)+.5;
    this.w=w;this.hy=hy;this.center=center;
    gl.viewport(0,0,c.width,c.height);gl.uniform3f(this.loc.s,w,h,hy);
    const colors=this.opts.colors(),bkey=[w,h,colors.glow,colors.grid].join();
    if(bkey!==this.backdropKey){this.backdropKey=bkey;this.backdrop=this.upload(makeBackdrop(w,h,cy,hy,colors),this.backdrop)}
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    this.rect(this.backdrop,0,0,w,h);
    const albums=this.opts.albums(),n=albums.length;this.hits=[];
    if(!n){this.opts.center(null,cy,hy);return}
    const position=n>1?this.position:0,base=Math.floor(position+.5),index=((base%n)+n)%n;
    const gap=center*.69,spacing=center*.42,seen=new Set,items=[];
    for(const offset of [0,-1,1,-2,2,-3,3,-4,4,-5,5].sort((a,b)=>Math.abs(a-(position-base))-Math.abs(b-(position-base)))){
      const idx=(((base+offset)%n)+n)%n,rel=offset-(position-base),distance=Math.abs(rel);
      if((seen.has(idx)&&n!==2)||(n===2&&distance>1.35)||n===1&&offset)continue;
      seen.add(idx);
      const side=Math.max(-1,Math.min(1,rel)),size=center*900/(900+Math.abs(side)*220),angle=-side*58;
      const x=cx+side*gap+(rel-side)*spacing;
      if(x<-size/2||x>w+size/2)continue;
      items.push({distance,x,idx,size,angle});this.hits.push({x,idx,distance,size});
    }
    items.sort((a,b)=>b.distance-a.distance);
    const near=items[items.length-1];
    if(near){
      const gs=near.size*2.1,strength=Math.max(0,1-near.distance*1.1)*.30,g=colors.glow;
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
      this.rect(this.glowTex,near.x-gs/2,cy-gs/2,gs,gs,[g[0]/255,g[1]/255,g[2]/255,strength]);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    }
    for(const it of items)Object.assign(it,geometry(it,w,cy,hy),{tex:this.texture(albums[it.idx])});
    for(const it of items){
      const [l,r]=it.hinge,length=it.side*FLOOR_LENGTH,strip=[];
      for(let i=0;i<=18;i++){
        const u=i/18,d=u*length,alpha=REFLECT*Math.pow(1-u,1.45),v=1-u*REFLECTION;
        for(const [pt,tx] of [[l,0],[r,1]])strip.push([pt[0],pt[1]-Math.sin(FOLD)*d,pt[2]+Math.cos(FOLD)*d,tx,v,alpha]);
      }
      this.quad(it.tex,strip,[1,1,1,1],gl.TRIANGLE_STRIP);
    }
    const uv=[[0,0],[1,0],[1,1],[0,1]],face=it=>it.corners.map((p,i)=>[...p,...uv[i],1]);
    for(const it of items)this.quad(it.tex,face(it));
    if(this.sheen!==null&&near){
      const centre=-.3+1.6*this.sheen;gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
      this.quad(this.sheenTex,near.corners.map((p,i)=>[...p,.5+(uv[i][0]-centre)-(uv[i][1]-.5)*.35,uv[i][1],1]),[1,1,1,.5]);
    }
    this.opts.center(albums[index],cy,hy,index);
  }
  get index(){const n=this.opts.albums().length;return n?((Math.round(this.position)%n)+n)%n:0}
  jump(i){this.position=this.target=i;this.velocity=0;this.draw()}
  animate(){
    if(this.raf)return;
    this.sheen=null;let last=performance.now();
    const step=now=>{
      if(!this.canvas.isConnected){this.raf=0;return}
      const dt=Math.min((now-last)/1000,.05);last=now;
      let offset=this.position-this.target,v=this.velocity;
      const decay=Math.exp(-SPEED*dt),push=(v+SPEED*offset)*dt;
      v=(v-SPEED*push)*decay;offset=(offset+push)*decay;
      this.velocity=v;this.position=this.target+offset;
      if(!this.dragging&&Math.abs(offset)<.0008&&Math.abs(v)<.02){this.position=this.target;this.velocity=0;this.raf=0;this.shine();return}
      this.draw();this.raf=requestAnimationFrame(step);
    };
    this.raf=requestAnimationFrame(step);
  }
  shine(){
    const start=performance.now();
    const step=now=>{
      if(this.raf||!this.canvas.isConnected)return;
      const t=(now-start)/500;this.sheen=t<1?Math.max(0,t):null;this.draw();if(t<1)requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  move(delta){if(this.opts.albums().length<2)return;this.target=Math.round(this.target)+delta;this.animate()}
  select(i){const n=this.opts.albums().length;if(!n)return;this.target+=((i-this.target+n/2)%n+n)%n-n/2;this.animate()}
  bind(){
    const c=this.canvas;let start=null;
    c.addEventListener("pointerdown",e=>{start={x:e.clientX,target:this.target,moved:false,t:performance.now(),lastX:e.clientX,speed:0,lastT:performance.now()};try{c.setPointerCapture(e.pointerId)}catch{}});
    c.addEventListener("pointermove",e=>{
      if(!start)return;const dx=e.clientX-start.x;
      if(Math.abs(dx)<6&&!start.moved)return;
      start.moved=this.dragging=true;
      const now=performance.now();start.speed=(e.clientX-start.lastX)/Math.max(1,now-start.lastT);start.lastX=e.clientX;start.lastT=now;
      this.target=start.target-dx/Math.max(90,this.center*.42);this.animate();
    });
    const end=e=>{
      if(!start)return;const s=start;start=null;this.dragging=false;
      if(s.moved){const fling=performance.now()-s.lastT<80?Math.max(-4,Math.min(4,-s.speed*2.2)):0;this.target=Math.round(this.target+fling);this.animate();return}
      if(e.type==="pointercancel")return;
      const rect=c.getBoundingClientRect(),x=e.clientX-rect.left;
      if(!this.opts.albums().length){this.opts.open(null);return}
      if(x<34)return this.move(-1);
      if(x>rect.width-34)return this.move(1);
      const near=[...this.hits].sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x))[0];
      if(!near)return;
      if(near.distance<.22&&Math.abs(near.x-x)<near.size*.55)this.opts.open(near.idx);else this.select(near.idx);
    };
    c.addEventListener("pointerup",end);c.addEventListener("pointercancel",end);
    c.addEventListener("wheel",e=>{e.preventDefault();this.target=Math.round(this.target+Math.sign(e.deltaY||e.deltaX));this.animate()},{passive:false});
  }
}
function geometry({x,size,angle},w,cy,hy){
  const phi=angle*Math.PI/180,sin=Math.sin(phi),cos=Math.cos(phi);
  const side=size*CAM/(CAM+size*Math.abs(sin)/2),half=side/2,bx=x-w/2,by=hy-cy;
  const point=(lx,ly)=>[bx+lx*cos,by+ly,lx*sin];
  return {side,corners:[point(-half,half),point(half,half),point(half,-half),point(-half,-half)],hinge:[point(-half,-half),point(half,-half)]};
}
function canvas(w,h){const c=document.createElement("canvas");c.width=w;c.height=h;return c}
function makeCover(image,album){
  const c=canvas(TEX,TEX),x=c.getContext("2d"),rim=7;
  const g=x.createLinearGradient(0,0,0,TEX);
  for(const [p,col] of [[0,"#f5fbff"],[.24,"#6f8fa7"],[.48,"#283d52"],[.53,"#d9ecfa"],[1,"#5c7994"]])g.addColorStop(p,col);
  x.fillStyle=g;x.fillRect(0,0,TEX,TEX);
  const art=image||generatedCover(album.name),s=Math.min(art.width,art.height);
  x.drawImage(art,(art.width-s)/2,(art.height-s)/2,s,s,rim,rim,TEX-2*rim,TEX-2*rim);
  return c;
}
const covers=new Map;
function generatedCover(name){
  if(covers.has(name))return covers.get(name);
  const size=TEX,c=canvas(size,size),x=c.getContext("2d");
  const palette=[["#27102e","#9c60b7"],["#30213c","#b78aff"],["#772e45","#ef7765"],["#344e38","#aed286"],["#65472a","#e4aa4d"],["#242424","#888888"]];
  const [c1,c2]=palette[[...name].reduce((n,ch)=>n+ch.codePointAt(0),0)%palette.length];
  const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
  const g=x.createLinearGradient(0,0,0,size);
  g.addColorStop(0,c1);g.addColorStop(1,`rgb(${hex(c2).map(v=>Math.round(v*.57))})`);
  x.fillStyle=g;x.fillRect(0,0,size,size);
  const ring=(a,b,col,width)=>{x.strokeStyle=col;x.lineWidth=width;x.beginPath();x.ellipse(size*(a+b)/2,size*((a+b)/2-.05),size*(b-a)/2,size*(b-a)/2,0,0,7);x.stroke()};
  ring(.17,.82,"#bda4c8",size/100);ring(.28,.72,"#806c88",size/140);
  x.fillStyle="#f4f4eb";x.beginPath();x.arc(size*.5,size*.45,size*.06,0,7);x.fill();
  x.fillStyle="#fff";x.font=`700 ${size/12}px -apple-system,"Segoe UI",sans-serif`;x.textBaseline="top";
  x.fillText(name.split(/\s+/).slice(0,3).map(s=>s[0]||"").join("").toUpperCase()||"♫",size*.09,size*.78);
  covers.set(name,c);if(covers.size>60)covers.delete(covers.keys().next().value);
  return c;
}
function makeBackdrop(w,h,cy,hy,colors){
  const scale=Math.min(2,window.devicePixelRatio||1),c=canvas(Math.round(w*scale),Math.round(h*scale)),x=c.getContext("2d");x.scale(scale,scale);
  const g=x.createLinearGradient(0,0,0,h);[8,29,14,4].forEach((v,i)=>g.addColorStop(i/3,`rgb(${v},${v},${v})`));
  x.fillStyle=g;x.fillRect(0,0,w,h);
  const [r,gr,b]=colors.glow;
  x.save();x.translate(w/2,cy+h*.05);x.scale(w*.6,h*.5);
  const spot=x.createRadialGradient(0,0,0,0,0,1);
  spot.addColorStop(0,`rgba(${r},${gr},${b},.40)`);spot.addColorStop(.5,`rgba(${r},${gr},${b},.14)`);spot.addColorStop(1,`rgba(${r},${gr},${b},0)`);
  x.fillStyle=spot;x.beginPath();x.arc(0,0,1,0,7);x.fill();x.restore();
  const fade=x.createRadialGradient(w/2,hy,0,w/2,hy,Math.max(w*.75,h-hy));
  fade.addColorStop(0,`rgba(${colors.grid},.5)`);fade.addColorStop(1,`rgba(${colors.grid},0)`);
  x.strokeStyle=fade;x.lineWidth=1;x.beginPath();
  for(let i=1;i<8;i++){const y=hy+(h-hy)*Math.pow(i/8,1.7);x.moveTo(0,y);x.lineTo(w,y)}
  for(let i=-8;i<=8;i++){x.moveTo(w/2+i*32,hy);x.lineTo(w/2+i*w/5,h)}
  x.stroke();
  x.fillStyle="#6f8296";x.fillRect(0,hy,w,1);x.fillStyle="#1c242c";x.fillRect(0,hy+1,w,1);
  return c;
}
function makeGlow(){
  const c=canvas(128,128),x=c.getContext("2d"),g=x.createRadialGradient(64,64,0,64,64,64);
  for(let i=0;i<=8;i++)g.addColorStop(i/8,`rgba(255,255,255,${Math.pow(1-i/8,2.2)})`);
  x.fillStyle=g;x.fillRect(0,0,128,128);return c;
}
function makeSheen(){
  const c=canvas(256,8),x=c.getContext("2d");
  for(let i=0;i<256;i++){x.fillStyle=`rgba(255,255,255,${Math.exp(-((((i/255)-.5)/.07)**2))})`;x.fillRect(i,0,1,8)}
  return c;
}
window.Flow=Flow;window.generatedCover=generatedCover;
})();
