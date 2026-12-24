(async () => {
  const $ = id => document.getElementById(id);

  // A complete invitation URL contains a unique decryption key in its fragment.
  // The publicly hosted assets contain only ciphertext, never letter images or keys.
  const letterImage=$('letterPhoto');
  let originalLetterURL;
  try {
    const token=location.hash.slice(1);
    if(!/^[A-Za-z0-9_-]{22}$/.test(token))throw new Error('no invitation');
    const keyBytes=Uint8Array.from(atob(token.replace(/-/g,'+').replace(/_/g,'/')+'=='),c=>c.charCodeAt(0));
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',keyBytes));
    const fileId=Array.from(digest.subarray(0,16),b=>b.toString(16).padStart(2,'0')).join('');
    const response=await fetch('./letters/'+fileId+'.bin');
    if(!response.ok)throw new Error('unknown invitation');
    const payload=new Uint8Array(await response.arrayBuffer());
    const key=await crypto.subtle.importKey('raw',keyBytes,{name:'AES-GCM'},false,['decrypt']);
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:payload.subarray(0,12)},key,payload.subarray(12));
    const n=new DataView(clear).getUint32(0);
    if(n<1||n>clear.byteLength-4)throw new Error('invalid invitation');
    const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(clear,4,n)));
    if(!Number.isInteger(meta.w)||!Number.isInteger(meta.h)||meta.w<1||meta.h<1)throw new Error('invalid image');
    originalLetterURL=URL.createObjectURL(new Blob([clear.slice(4+n)],{type:meta.mime==='image/png'?'image/png':'image/webp'}));
    letterImage.src=originalLetterURL;
    letterImage.width=meta.w;letterImage.height=meta.h;
    if(meta.paper==='grid')letterImage.dataset.paper='grid';
    $('postcardCard').style.aspectRatio=meta.w+'/'+meta.h;
    $('experience').hidden=false;
  } catch(e) {
    $('linkStatus').hidden=false;
    return;
  }

  const card=$('postcardCard'), gesture=$('postcardGesture');
  const front=$('postcardFront'), back=$('postcardBack');
  if(!card||!gesture||!front||!back)return;
  let flipped=false, angle=0, pointer=null, suppressClickUntil=0;
  function setFlipped(value,direction=-1){
    if(value!==flipped) angle+=direction*180;
    flipped=value;
    card.style.setProperty('--card-angle',angle+'deg');
    front.setAttribute('aria-hidden',String(value));
    back.setAttribute('aria-hidden',String(!value));
    gesture.setAttribute('aria-pressed',String(value));
    gesture.setAttribute('aria-label',value?'엽서를 밀거나 눌러 그림면 보기':'엽서를 밀거나 눌러 손편지 보기');
  }
  function flip(direction=-1){setFlipped(!flipped,direction)}
  gesture.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    pointer={id:e.pointerId,x:e.clientX,y:e.clientY};
    if(e.pointerType==='mouse')gesture.setPointerCapture(e.pointerId);
  });
  gesture.addEventListener('pointerup',e=>{
    if(!pointer||pointer.id!==e.pointerId)return;
    const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
    pointer=null;
    if(Math.abs(dx)>36&&Math.abs(dx)>Math.abs(dy)*1.25){
      suppressClickUntil=performance.now()+450;
      flip(dx>0?1:-1);
    }else if(Math.hypot(dx,dy)>12){
      suppressClickUntil=performance.now()+450;
    }
  });
  gesture.addEventListener('pointercancel',()=>{
    pointer=null;
    suppressClickUntil=performance.now()+450;
  });
  gesture.addEventListener('click',e=>{
    if(performance.now()<suppressClickUntil){e.preventDefault();return}
    flip(flipped?1:-1);
  });
  gesture.addEventListener('keydown',e=>{
    if(e.key==='Enter'||e.key===' '||e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();
      if(!e.repeat)flip(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:flipped?1:-1);
    }
  });

  // Keep the exact red strokes of the supplied front artwork and suppress
  // neutral graph-paper lines. Chroma distinguishes the drawing from the grid.
  const cover=$('coverPhoto');
  if(cover){
    const coverSource=new Image();
    coverSource.onload=()=>{
      try{
        const c=document.createElement('canvas');
        c.width=coverSource.naturalWidth;c.height=coverSource.naturalHeight;
        const ctx=c.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(coverSource,0,0);
        const pixels=ctx.getImageData(0,0,c.width,c.height),d=pixels.data;
        let rs=0,gs=0,bs=0,n=0;
        for(let i=0;i<d.length;i+=4){
          if(d[i]>230&&d[i]-d[i+1]>125&&d[i]-d[i+2]>95){
            rs+=d[i];gs+=d[i+1];bs+=d[i+2];n++;
          }
        }
        const red=n?rs/n:240,green=n?gs/n:79,blue=n?bs/n:103;
        const spread=Math.max(110,red-green);
        for(let i=0;i<d.length;i+=4){
          const chroma=d[i]-Math.min(d[i+1],d[i+2]);
          const alpha=Math.max(0,Math.min(1,(chroma-12)/(spread*.76)));
          d[i]=Math.round(red);d[i+1]=Math.round(green);d[i+2]=Math.round(blue);
          d[i+3]=Math.round(alpha*255);
        }
        ctx.putImageData(pixels,0,0);
        cover.src=c.toDataURL('image/png');
      }catch(e){/* Use the uploaded artwork if local processing fails. */}
    };
    coverSource.src=cover.getAttribute('src');
  }

  // Render the original handwriting without its photographed paper.
  // Local light-level correction keeps the actual strokes and avoids retyping
  // or re-generating the letter. Original source image is left untouched.
  const letter=$('letterPhoto');
  const source = new Image();
  source.onload = () => {
    try {
      const w=source.naturalWidth,h=source.naturalHeight;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(source,0,0,w,h);
      const pixels=ctx.getImageData(0,0,w,h);
      const data=pixels.data,luma=new Float32Array(w*h);
      for(let p=0,i=0;p<luma.length;p++,i+=4)luma[p]=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
      // For letters written on graph paper, estimate the paper/grid luminance
      // along each row and column. Straight lines are removed without replacing
      // or redrawing any handwritten characters.
      if(letter.dataset.paper==='grid'){
        const rowTone=new Float32Array(h),colTone=new Float32Array(w);
        const histogram=new Uint32Array(256);
        const percentile=(n,q)=>{
          let count=0;
          for(let v=255;v>=0;v--){count+=histogram[v];if(count>=n*(1-q))return v;}
          return 255;
        };
        for(let y=0;y<h;y++){
          histogram.fill(0);let n=0;
          for(let x=0;x<w;x+=2){histogram[Math.round(luma[y*w+x])]++;n++}
          rowTone[y]=percentile(n,.72);
        }
        for(let x=0;x<w;x++){
          histogram.fill(0);let n=0;
          for(let y=0;y<h;y+=2){histogram[Math.round(luma[y*w+x])]++;n++}
          colTone[x]=percentile(n,.72);
        }
        histogram.fill(0);
        for(const v of rowTone)histogram[Math.round(v)]++;
        const paper=Math.max(180,percentile(h,.85));
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const p=y*w+x,i=p*4;
          const bg=Math.min(255,rowTone[y]*colTone[x]/paper);
          const ink=Math.max(0,Math.min(1,(bg-luma[p]-11)/103));
          const alpha=ink<.035?0:Math.pow(ink,.78);
          data[i]=20;data[i+1]=20;data[i+2]=20;data[i+3]=Math.round(alpha*255);
        }
        ctx.putImageData(pixels,0,0);
        const clean=c.toDataURL('image/png');
        letter.src=clean;
        letter.classList.add('cleaned');
        return;
      }
      const step=18, radius=27, cols=Math.ceil(w/step)+1, rows=Math.ceil(h/step)+1;
      const field=new Float32Array(cols*rows), bins=new Uint16Array(256);
      // Estimate paper brightness locally using the upper quantile so even
      // dense lines of ink do not skew the estimate toward the handwriting.
      for(let gy=0;gy<rows;gy++)for(let gx=0;gx<cols;gx++){
        const cx=Math.min(w-1,gx*step),cy=Math.min(h-1,gy*step);
        bins.fill(0);let n=0;
        for(let y=Math.max(0,cy-radius);y<=Math.min(h-1,cy+radius);y+=2)
          for(let x=Math.max(0,cx-radius);x<=Math.min(w-1,cx+radius);x+=2){
            bins[Math.round(luma[y*w+x])]++;n++;
          }
        let cumulative=0,b=255;
        for(;b>=0;b--){cumulative+=bins[b];if(cumulative>=n*.18)break}
        field[gy*cols+gx]=Math.max(100,b);
      }
      for(let y=0;y<h;y++){
        const gy=Math.floor(y/step),fy=y/step-gy;
        for(let x=0;x<w;x++){
          const gx=Math.floor(x/step),fx=x/step-gx;
          const a=field[gy*cols+gx]*(1-fx)+field[gy*cols+gx+1]*fx;
          const b=field[(gy+1)*cols+gx]*(1-fx)+field[(gy+1)*cols+gx+1]*fx;
          const bg=a*(1-fy)+b*fy,p=y*w+x,i=p*4;
          const delta=(bg-luma[p])/Math.max(bg-40,60);
          let alpha=Math.max(0, Math.min(1,(delta-.16)/.66));
          alpha=alpha<.035?0:Math.pow(alpha,.8);
          if(x<5||x>=w-5||y<3||y>=h-12)alpha=0;
          data[i]=16;data[i+1]=16;data[i+2]=16;data[i+3]=Math.round(alpha*255);
        }
      }
      ctx.putImageData(pixels,0,0);
      const clean=c.toDataURL('image/png');
      letter.src=clean;
      letter.classList.add('cleaned');
    }catch(e){/* Preserve the original as a readable fallback. */}
  };
  source.src=letter.getAttribute('src');

  setFlipped(false);
})();
