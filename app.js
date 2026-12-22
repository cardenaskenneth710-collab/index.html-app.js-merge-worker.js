import LibRaw from './vendor/entry.js';
const $=id=>document.getElementById(id);
let items=[],job=0,raw,worker,abort,blob;
const log=m=>$('log').textContent+=m+'\n';
const status=m=>{$('status').textContent=m;log(m)};
const stopAll=()=>{raw?.worker?.terminate();worker?.terminate();raw=worker=null};
function guard(p){return Promise.race([p,new Promise((_,no)=>{abort=no;setTimeout(()=>no(Error('Timed out after 3 minutes')),180000)})])}

async function decode(file,half){
  raw=new LibRaw();
  await guard(raw.open(new Uint8Array(await file.arrayBuffer()),{halfSize:half,outputBps:16,useCameraWb:true,outputColor:1,noAutoBright:true,gamm:[1,1]}));
  const meta=await guard(raw.metadata());
  const img=await guard(raw.imageData());
  raw.worker?.terminate();raw=null;
  if(!img?.data||img.colors!==3||img.bits!==16)throw Error('Unexpected decoder output: '+JSON.stringify({w:img?.width,c:img?.colors,b:img?.bits}));
  const d=img.data;
  const data=d instanceof Uint16Array?d:new Uint16Array(d.buffer,d.byteOffset,d.byteLength/2);
  return{data,w:img.width,h:img.height,meta};
}
const srgb=v=>255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055);
function thumb(p){
  const c=document.createElement('canvas');c.width=192;c.height=Math.round(192*p.h/p.w);
  const x=c.getContext('2d'),im=x.createImageData(c.width,c.height);let sum=0;
  for(let j=0;j<c.height;j++)for(let i=0;i<c.width;i++){
    const s=(Math.floor(j*p.h/c.height)*p.w+Math.floor(i*p.w/c.width))*3,o=(j*c.width+i)*4;
    for(let k=0;k<3;k++){const v=p.data[s+k]/65535;sum+=v;im.data[o+k]=srgb(v)}
    im.data[o+3]=255;
  }
  x.putImageData(im,0,0);return{c,mean:sum/(c.width*c.height*3)};
}
function render(){
  $('list').replaceChildren(...items.map((it,n)=>{
    const li=document.createElement('li'),t=document.createElement('span'),b=document.createElement('button');
    const m=it.meta||{};
    t.textContent=`${it.file.name}: ${m.shutter?m.shutter.toFixed(4)+' s':'shutter ?'}, f/${m.aperture||'?'}, ISO ${m.iso_speed||'?'}`;
    b.textContent='Up';b.disabled=!n;b.onclick=()=>{[items[n-1],items[n]]=[items[n],items[n-1]];render()};
    li.append(it.c,t,b);return li;
  }));
  $('go').disabled=items.length!==3;
}
const ev=m=>m?.shutter&&m.aperture&&m.iso_speed?m.shutter*m.iso_speed/m.aperture**2:0;
$('files').onchange=async e=>{
  const files=[...e.target.files];e.target.value='';
  if(files.length!==3)return status('Choose exactly 3 files.');
  const me=++job;items=[];render();
  try{
    for(const file of files){
      status('Reading '+file.name);
      const p=await decode(file,true);if(me!==job)return;
      log(JSON.stringify({size:[p.w,p.h],meta:p.meta}));
      items.push({file,meta:p.meta,...thumb(p)});
    }
    const all=items.every(i=>ev(i.meta));
    items.sort((a,b)=>all?ev(a.meta)-ev(b.meta):a.mean-b.mean);
    render();status('Ready. Check the order, then merge.');
  }catch(err){stopAll();status('Could not read: '+err.message)}
};
$('go').onclick=async()=>{
  const me=++job,half=$('size').value==='half';
  $('go').disabled=true;$('save').disabled=true;blob=null;
  try{
    const frames=[];
    for(const it of items){
      status('Decoding '+it.file.name);
      const p=await decode(it.file,half);if(me!==job)return;
      frames.push({data:p.data,w:p.w,h:p.h,ev:ev(it.meta)});
    }
    worker=new Worker('merge-worker.js');
    const r=await guard(new Promise((ok,no)=>{
      worker.onmessage=e=>e.data.rgba?ok(e.data):status(e.data.status);
      worker.onerror=e=>no(Error(e.message));
      worker.postMessage(frames,frames.map(f=>f.data.buffer));
    }));
    if(me!==job)return;stopAll();
    const c=$('out');c.width=r.w;c.height=r.h;
    const x=c.getContext('2d');x.putImageData(new ImageData(r.rgba,r.w,r.h),0,0);
    if(!x.getImageData(r.w-1,r.h-1,1,1).data[3])throw Error(`Safari cannot hold a ${r.w}x${r.h} canvas. Use half size.`);
    blob=await new Promise(ok=>c.toBlob(ok,'image/jpeg',.95));
    if(!blob)throw Error('JPEG export failed. Use half size.');
    $('save').disabled=false;status(`Done: ${r.w}x${r.h}. ${r.note}`);
  }catch(err){stopAll();status('Merge failed: '+err.message)}
  $('go').disabled=false;
};
$('stop').onclick=()=>{job++;stopAll();abort?.(Error('Cancelled'));status('Cancelled.');$('go').disabled=items.length!==3};
$('save').onclick=async()=>{
  const file=new File([blob],'hdr.jpg',{type:'image/jpeg'});
  if(navigator.canShare?.({files:[file]}))return navigator.share({files:[file]}).catch(()=>{});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=file.name;a.click();
};
log(navigator.userAgent);
