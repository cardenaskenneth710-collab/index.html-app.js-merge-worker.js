onmessage=({data:f})=>{
  const{w,h}=f[1];
  if(f.some(x=>x.w!==w||x.h!==h))throw Error('Photos have different dimensions');
  const lum=(a,x,y)=>a.data[(y*w+x)*3+1];
  // Median-threshold alignment: translation only, coarse to fine
  const median=(a)=>{const s=[];for(let y=0;y<h;y+=16)for(let x=0;x<w;x+=16)s.push(lum(a,x,y));return s.sort((p,q)=>p-q)[s.length>>1]};
  const mid=median(f[1]);
  const shift=a=>{
    const m=median(a);let bx=0,by=0;
    for(let step=32;step>=1;step>>=1){
      let best=Infinity,cx=bx,cy=by;
      for(let dy=-step;dy<=step;dy+=step)for(let dx=-step;dx<=step;dx+=step){
        let bad=0,n=0;
        for(let y=80;y<h-80;y+=13)for(let x=80;x<w-80;x+=13){
          const X=x+cx+dx,Y=y+cy+dy;if(X<0||Y<0||X>=w||Y>=h)continue;
          n++;if((lum(f[1],x,y)>mid)!==(lum(a,X,Y)>m))bad++;
        }
        if(bad/n<best){best=bad/n;bx=cx+dx;by=cy+dy}
      }
    }
    return[bx,by];
  };
  postMessage({status:'Aligning'});
  const off=[shift(f[0]),[0,0],shift(f[2])];
  // Exposure relative to the middle frame
  const ratio=i=>{
    if(f[i].ev&&f[1].ev)return f[i].ev/f[1].ev;
    const r=[];for(let y=0;y<h;y+=16)for(let x=0;x<w;x+=16){const a=lum(f[i],x,y),b=lum(f[1],x,y);if(a>1000&&a<60000&&b>1000&&b<60000)r.push(a/b)}
    if(!r.length)throw Error('Cannot estimate exposure');
    return r.sort((p,q)=>p-q)[r.length>>1];
  };
  const k=[ratio(0),1,ratio(2)];
  const out=new Uint8ClampedArray(w*h*4),px=[0,0,0],sum=[0,0,0];
  const lut=new Uint8Array(4096);
  for(let i=0;i<4096;i++){const v=i/4095;lut[i]=Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055))}
  let ghost=0,clip=0;
  for(let y=0;y<h;y++){
    if(!(y%200))postMessage({status:`Merging ${Math.round(100*y/h)}%`});
    for(let x=0;x<w;x++){
      const ref=(y*w+x)*3,rd=f[1].data;
      const rm=Math.max(rd[ref],rd[ref+1],rd[ref+2])/65535,rg=rd[ref+1]/65535;
      let W=0;sum[0]=sum[1]=sum[2]=0;
      for(let n=0;n<3;n++){
        const X=Math.min(w-1,Math.max(0,x+off[n][0])),Y=Math.min(h-1,Math.max(0,y+off[n][1]));
        const s=(Y*w+X)*3,d=f[n].data;
        for(let c=0;c<3;c++)px[c]=d[s+c]/65535;
        const max=Math.max(px[0],px[1],px[2]);
        let q=max>.97?0:Math.min(1,(.97-max)/.15)*Math.max(.001,Math.min(1,max/.1))*k[n];
        if(n!==1&&q&&rm>.03&&rm<.9&&Math.abs(px[1]/k[n]-rg)>.35*rg+.02){q=0;ghost++}
        W+=q;for(let c=0;c<3;c++)sum[c]+=q*px[c]/k[n];
      }
      if(!W){ // everything clipped or too dark: take the darkest frame, invent nothing
        const n=rm>.5?0:2,s=ref,d=f[n].data;W=1;clip++;
        for(let c=0;c<3;c++)sum[c]=d[s+c]/65535/k[n];
      }
      const r=sum[0]/W,g=sum[1]/W,b=sum[2]/W;
      // Global highlight shoulder, so no halos
      const L=.2126*r+.7152*g+.0722*b,e=L*1.4,white=Math.max(1.5,1.4/k[0]);
      const t=L>0?e*(1+e/(white*white))/(1+e)/L:0,max=Math.max(r,g,b)*t;
      const s=max>1?t/max:t,o=(y*w+x)*4;
      out[o]=lut[Math.min(4095,r*s*4095|0)];out[o+1]=lut[Math.min(4095,g*s*4095|0)];out[o+2]=lut[Math.min(4095,b*s*4095|0)];out[o+3]=255;
    }
  }
  postMessage({rgba:out,w,h,note:`Offsets ${JSON.stringify(off)}, ghost rejects ${ghost}, fallback pixels ${clip}.`},[out.buffer]);
};
