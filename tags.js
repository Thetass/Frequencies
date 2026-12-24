/* Reads title, artist, album, track number and cover art (ID3, MP4, FLAC, WAV/AIFF). */
(()=>{"use strict";
const MAX_BLOCK=24*1024*1024;
const bytes=async(file,start,len)=>new Uint8Array(await file.slice(start,start+len).arrayBuffer());
const ascii=(b,i,n)=>String.fromCharCode(...b.subarray(i,i+n));
const be=(b,i,n=4)=>{let v=0;for(let k=0;k<n;k++)v=v*256+b[i+k];return v};
const le=(b,i)=>b[i]+b[i+1]*256+b[i+2]*65536+b[i+3]*16777216;
const syncsafe=(b,i)=>(b[i]&127)*2097152+(b[i+1]&127)*16384+(b[i+2]&127)*128+(b[i+3]&127);
const GENRES="Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,AlternRock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock".split(",");
const genreName=g=>{const m=g.match(/^\(?(\d+)\)?$/);return m?GENRES[m[1]]||g:g.replace(/^\(\d+\)/,"")};
/* Splits encoded ID3 text at its first terminator. */
function cut(data,enc){
  let p=0;const wide=enc===1||enc===2;
  if(wide){while(p+1<data.length&&(data[p]||data[p+1]))p+=2;return [data.subarray(0,p),data.subarray(p+2)]}
  while(p<data.length&&data[p])p++;
  return [data.subarray(0,p),data.subarray(p+1)];
}
const unsync=b=>{const out=new Uint8Array(b.length);let n=0;for(let i=0;i<b.length;i++){out[n++]=b[i];if(b[i]===255&&b[i+1]===0)i++}return out.subarray(0,n)};
const imageType=b=>b[0]===0x89&&b[1]===0x50?"image/png":"image/jpeg";
function decode(data,enc){
  let label=["windows-1252","utf-16le","utf-16be","utf-8"][enc]||"windows-1252";
  if(enc===1&&data[0]===0xfe&&data[1]===0xff)label="utf-16be";
  return new TextDecoder(label).decode(data).replace(/^\ufeff/,"").split("\0")[0].trim();
}
function decodeAll(data,enc){
  let label=["windows-1252","utf-16le","utf-16be","utf-8"][enc]||"windows-1252";
  if(data[0]===0xfe&&data[1]===0xff)label="utf-16be";else if(data[0]===0xff&&data[1]===0xfe)label="utf-16le";
  return new TextDecoder(label).decode(data).replace(/^\ufeff/,"").replace(/\0+$/,"").replace(/\r\n?/g,"\n").trim();
}
function parseID3(b,tags){
  if(ascii(b,0,3)!=="ID3")return;
  const ver=b[3],flags=b[5];
  if(ver<2||ver>4)return;
  let body=b.subarray(10,10+syncsafe(b,6));
  if(flags&128&&ver<4)body=unsync(body);
  let i=0;
  if(flags&64&&ver>2)i=ver===4?syncsafe(body,0):be(body,0)+4;
  const idLen=ver===2?3:4,head=ver===2?6:10;
  const names={TIT2:"title",TT2:"title",TPE1:"artist",TP1:"artist",TPE2:"albumArtist",TP2:"albumArtist",TALB:"album",TAL:"album",TRCK:"track",TRK:"track",TPOS:"disc",TPA:"disc",TDRC:"year",TYER:"year",TYE:"year",TCON:"genre",TCO:"genre"};
  while(i+head<=body.length&&body[i]){
    const id=ascii(body,i,idLen),size=ver===2?be(body,i+3,3):ver===4?syncsafe(body,i+4):be(body,i+4);
    const format=ver===2?0:body[i+9];
    let data=body.subarray(i+head,i+head+size);
    i+=head+size;
    if(ver===4){if(format&12)continue;if(format&1)data=data.subarray(4);if(format&2||flags&128)data=unsync(data)}
    else if(format&192)continue;
    if(names[id])tags[names[id]]=decode(data.subarray(1),data[0]);
    else if(id==="USLT"||id==="ULT"){const text=decodeAll(cut(data.subarray(4),data[0])[1],data[0]);if(text)tags.lyrics=text}
    else if((id==="SYLT"||id==="SLT")&&data[4]===2){
      let rest=cut(data.subarray(6),data[0])[1];const rows=[];
      while(rest.length>4){const [text,after]=cut(rest,data[0]);if(after.length<4)break;const line=decodeAll(text,data[0]).trim();if(line)rows.push([be(after,0)/1000,line]);rest=after.subarray(4)}
      if(rows.length)tags.synced=rows;
    }
    else if((id==="APIC"||id==="PIC")&&!tags.picture){
      const enc=data[0];let p=1;
      if(id==="PIC")p=4;else{while(p<data.length&&data[p])p++;p++}
      p++; /* picture type */
      if(enc===1||enc===2){while(p+1<data.length&&(data[p]||data[p+1]))p+=2;p+=2}else{while(p<data.length&&data[p])p++;p++}
      const img=data.slice(p);
      if(img.length)tags.picture=new Blob([img],{type:imageType(img)});
    }
  }
}
function atoms(b,start,end){
  const out=[];
  for(let i=start;i+8<=end;){
    let size=be(b,i),head=8;
    if(size===1){size=be(b,i+8,8);head=16}
    if(size===0)size=end-i;
    if(size<head)break;
    out.push({type:ascii(b,i+4,4),start:i+head,end:Math.min(end,i+size)});
    i+=size;
  }
  return out;
}
function parseMoov(b,tags){
  const child=(box,type,skip=0)=>box&&atoms(b,box.start+skip,box.end).find(a=>a.type===type);
  const moov={start:0,end:b.length};
  const meta=child(child(moov,"udta"),"meta")||child(moov,"meta");
  const ilst=child(meta,"ilst",4);
  if(!ilst)return;
  for(const item of atoms(b,ilst.start,ilst.end)){
    const d=child(item,"data");
    if(!d)continue;
    const value=b.subarray(d.start+8,d.end);
    const key={"\xa9nam":"title","\xa9ART":"artist",aART:"albumArtist","\xa9alb":"album","\xa9day":"year","\xa9gen":"genre"}[item.type];
    if(key)tags[key]=decode(value,3);
    else if(item.type==="\xa9lyr")tags.lyrics=decodeAll(value,3);
    else if(item.type==="gnre")tags.genre=GENRES[be(value,0,2)-1]||"";
    else if(item.type==="trkn")tags.track=String(be(value,2,2));
    else if(item.type==="disk")tags.disc=String(be(value,2,2));
    else if(item.type==="covr"&&value.length)tags.picture=new Blob([value.slice()],{type:imageType(value)});
  }
}
async function parseMP4(file,tags){
  for(let pos=0;pos+8<=file.size;){
    const h=await bytes(file,pos,16);
    let size=be(h,0),head=8;
    if(size===1){size=be(h,8,8);head=16}
    if(size===0)size=file.size-pos;
    if(size<head)return;
    if(ascii(h,4,4)==="moov"){if(size<=MAX_BLOCK)parseMoov(await bytes(file,pos+head,size-head),tags);return}
    pos+=size;
  }
}
async function parseFLAC(file,offset,tags){
  for(let pos=offset+4;pos+4<=file.size;){
    const h=await bytes(file,pos,4),type=h[0]&127,size=be(h,1,3);
    if(type===4){
      const b=await bytes(file,pos+4,size);
      let i=4+le(b,0);
      const count=le(b,i);i+=4;
      for(let n=0;n<count&&i+4<=b.length;n++){
        const len=le(b,i),text=new TextDecoder().decode(b.subarray(i+4,i+4+len));i+=4+len;
        const eq=text.indexOf("=");
        const key={TITLE:"title",ARTIST:"artist",ALBUMARTIST:"albumArtist",ALBUM:"album",TRACKNUMBER:"track",DISCNUMBER:"disc",DATE:"year",YEAR:"year",GENRE:"genre",LYRICS:"lyrics",UNSYNCEDLYRICS:"lyrics",SYNCEDLYRICS:"syncedText",SYNCED_LYRICS:"syncedText"}[text.slice(0,eq).toUpperCase()];
        if(key&&!tags[key])tags[key]=text.slice(eq+1).trim();
      }
    }else if(type===6&&!tags.picture){
      const b=await bytes(file,pos+4,size);
      let i=4;i+=4+be(b,i);i+=4+be(b,i);i+=16;
      const len=be(b,i);
      if(len)tags.picture=new Blob([b.slice(i+4,i+4+len)],{type:imageType(b.subarray(i+4))});
    }
    if(h[0]&128)return;
    pos+=4+size;
  }
}
async function parseChunks(file,little,tags){
  for(let pos=12;pos+8<=file.size;){
    const h=await bytes(file,pos,8),size=little?le(h,4):be(h,4);
    if(ascii(h,0,4).toLowerCase()==="id3 "&&size<=MAX_BLOCK){parseID3(await bytes(file,pos+8,size),tags);return}
    pos+=8+size+(size&1);
  }
}
window.readTags=async file=>{
  const tags={};
  try{
    let h=await bytes(file,0,12),offset=0;
    if(ascii(h,0,3)==="ID3"){
      const size=syncsafe(h,6)+10;
      if(size<=MAX_BLOCK)parseID3(await bytes(file,0,size),tags);
      offset=size;h=await bytes(file,offset,12);
    }
    if(ascii(h,0,4)==="fLaC")await parseFLAC(file,offset,tags);
    else if(ascii(h,4,4)==="ftyp")await parseMP4(file,tags);
    else if(ascii(h,0,4)==="RIFF")await parseChunks(file,true,tags);
    else if(ascii(h,0,4)==="FORM")await parseChunks(file,false,tags);
    if(!tags.title&&file.size>128){
      const t=await bytes(file,file.size-128,128);
      if(ascii(t,0,3)==="TAG"){
        const field=(a,n)=>decode(t.subarray(a,a+n),0);
        tags.title=field(3,30);tags.artist=tags.artist||field(33,30);tags.album=tags.album||field(63,30);
        if(!t[125]&&t[126])tags.track=tags.track||String(t[126]);
      }
    }
  }catch(err){console.warn("Could not read tags",err)}
  if(tags.genre)tags.genre=genreName(tags.genre);
  return tags;
};
})();
