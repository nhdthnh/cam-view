// Tạo test/clip.json bằng bộ mã hoá của trình duyệt: mở http://localhost:8099
const http=require('http'),fs=require('fs'),path=require('path');
const page=`<title>clip</title><pre id=o>working</pre><script>(async()=>{const out=[];
for(const [w,h,br,label] of [[1920,1080,4e6,'MAIN'],[640,360,5e5,'SUB']]){const frames=[];let err='';
const e=new VideoEncoder({output:c=>{const b=new Uint8Array(c.byteLength);c.copyTo(b);let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));frames.push(btoa(s));},error:x=>err=x.message});
e.configure({codec:w>1000?'avc1.640028':'avc1.42e01e',width:w,height:h,bitrate:br,framerate:25,latencyMode:'realtime',avc:{format:'annexb'}});
const c=new OffscreenCanvas(w,h),g=c.getContext('2d');
for(let i=0;i<100;i++){g.fillStyle='#35525c';g.fillRect(0,0,w,h);g.fillStyle='#d8a03c';g.fillRect((w-h/4)*(i/100),h*.4,h/4,h/4);g.fillStyle='#fff';g.font=h/8+'px sans-serif';g.fillText(label+' '+i,w*.35,h*.85);const f=new VideoFrame(c,{timestamp:i*40000});e.encode(f,{keyFrame:i%50===0});f.close();while(e.encodeQueueSize>5)await new Promise(r=>setTimeout(r,5));}
await e.flush();out.push({w,h,frames});if(err)document.all.o.textContent=err;}
await fetch('/',{method:'POST',body:JSON.stringify(out)});document.all.o.textContent='done '+out.map(x=>x.frames.length);})().catch(e=>document.all.o.textContent=String(e))</script>`;
http.createServer((q,r)=>{if(q.method==='POST'){q.pipe(fs.createWriteStream(path.join(__dirname,'clip.json'))).on('finish',()=>r.end());}else{r.setHeader('Content-Type','text/html');r.end(page);}}).listen(8099,'127.0.0.1');
