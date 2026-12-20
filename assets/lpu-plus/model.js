/* Editable hypothetical devices, decimal GB and TB. No hidden network requests. */
(function (root) {
  'use strict';
  const base = {
    input:80000, output:600, hit:80, arrival:20, speed:1000, first:400, gap:15, budget:10,
    tier:'stack', m:7, n:1, d:6, head:80, slots:16,
    p:100000, all:4000, att:8000, pd:8000, ffn:16000,
    gms:.94, pdms:.54, ams:.30, fms:.24, fixed:5, install:2,
    net:100, rtt:3, fan:1, gmem:1280, gpuBw:0, sram:96, fast:400, baseCost:.14,
    ddrSize:1024, ddrBw:.4, ddrCost:.01, ddrStart:.15,
    hbmSize:192, hbmBw:4, hbmCost:.09, hbmStart:.10,
    stackSize:64, stackBw:15, stackCost:.05, stackStart:.06
  };
  const E=822.054223872, V=12.844597248, W=900, F=840, L=61, vec=14336/1e9;
  const modes={gpu:'GPU 合设',pd:'PD · 整步解码',afd:'AFD · 只卸载 FFN'};
  const tiers={sram:'纯 SRAM',ddr:'SRAM + DDR',hbm:'SRAM + HBM',stack:'SRAM + 近算堆叠 DRAM'};
  // DeepSeek-V4-Pro b5968e9 inference/config.json overrides ModelArgs.o_groups.
  const oGroups=16, oRank=1024, hidden=7168;
  const projectionElements=L*(hidden*1536+1536*128*512+hidden*512+
      128*512*oRank+oGroups*oRank*hidden);
  // Optional one-pass audit: one logical copy of reference runtime matrices.
  // FP8 projections except BF16 wo_a, FP32 compressors, mixed index and FP32 head.
  // No KV, padding, replication, scale or protocol bytes. Not an observed trace.
  const attentionGB=(projectionElements+L*128*512*oRank+
    4*2*hidden*(30*2*(512+128)+31*512)+30*(1536*64*128+2*hidden*64)+4*hidden*129280)/1e9;
  // Logical multiply-adds only, counted as two operations. See S26.
  function sumFloor(c,k) {
    const n=Math.floor(c/k);
    return k*n*(n-1)/2+n*(c-n*k+1);
  }
  function arithmetic(x) {
    const c=x.input, u=Math.max(1,Math.round(c*(1-x.hit/100))), D=x.output-1;
    const h=7168, ff=2*L*(7*3*h*3072 + h*384);
    const head=2*h*129280;
    const proj=2*projectionElements;
    const comp=4*h*(30*2*(512+128)+31*512);
    const index=2*30*(1536*64*128+h*64);
    function attentionPrefix(n) {
      const w=Math.min(n,128), win=w*(w+1)/2+128*(n-w);
      const m=Math.min(n,4096), retrieved=sumFloor(m,4)+(n-m)*1024;
      const positions=61*win+30*retrieved+31*sumFloor(n,128);
      return n*(proj+comp+index)+4*128*512*positions+2*30*64*128*sumFloor(n,4);
    }
    const pre=(attentionPrefix(c)-attentionPrefix(c-u)+ff*u+head)/1e12;
    const att=(attentionPrefix(c+D)-attentionPrefix(c)+head*D)/1e12;
    const ffn=D*ff/1e12;
    return {pre,att,ffn,total:pre+att+ffn,u,D,ff,head,proj,comp,index};
  }
  // The assumptions are token rates. TFLOP/s is a derived display/input unit.
  const ref=arithmetic(base);
  base.p*=ref.pre/ref.u;
  base.all*=(ref.att+ref.ffn)/ref.D;
  base.att*=ref.att/ref.D;
  base.pd*=(ref.att+ref.ffn)/ref.D;
  base.ffn*=ref.ffn/ref.D;
  for(const name of ['p','all','att','pd','ffn'])base[name]=+base[name].toFixed(2);
  function kv(c) {
    return (1024*(61*128+30*Math.floor(c/4)+31*Math.floor(c/128))+256*30*Math.floor(c/4))/1e9;
  }
  function tier(x,t=x.tier) {
    return t==='sram' ? {size:0,bw:0,cost:0,start:0} :
      {size:x[t+'Size'],bw:x[t+'Bw'],cost:x[t+'Cost'],start:x[t+'Start']};
  }
  function memory(x,mode,d=x.d,t=x.tier){
    const a=tier(x,t), budget=d*x.sram, pd=mode==='pd';
    const reserved=(pd? W:F)-E+(pd?x.slots*kv(x.input+x.output):0);
    const fast=Math.max(0, Math.min(E,budget-reserved)), slow=E-fast;
    const fits=budget>=reserved-1e-9 && slow<=d*a.size+1e-9;
    const frac=fast/E, coldBytes=V*(1-frac);
    const hotUs=V*frac*1000/(x.fast*d);
    const slowUs=slow>0?(a.bw?coldBytes*1000/(a.bw*d):Infinity):0;
    const startUs=slow>0?a.start*L:0;
    const readUs=Math.max(hotUs,slowUs)+startUs;
    return {fits,frac,reserved,budget,fast,slow,hotUs,slowUs,startUs,readUs,
      cap:d*a.size, price:d*(x.baseCost+a.cost),blockBW:a.bw, coldBytes};
  }
  function params(x,mode,d=x.d,t=x.tier){
    const gpu=mode==='gpu',pd=mode==='pd',afd=mode==='afd';
    const work=arithmetic(x), p=work.pre/x.p, D=x.output-1;
    const z=kv(x.input), slot=kv(x.input+x.output);
    const nominalSec=gpu?(work.att+work.ffn)/x.all:pd?0:work.att/x.att;
    const gpuReadGB=pd?0:attentionGB+(gpu?V+L*3*hidden*3072/1e9:0);
    const weightSec=x.gpuBw>0 ? D*gpuReadGB/(1000*x.gpuBw) : 0;
    const gSec=Math.max(nominalSec,weightSec);
    const fG=work.pre+(gpu?work.att+work.ffn:pd?0:work.att);
    const fL=gpu?0:pd?work.att+work.ffn:work.ffn;
    const a=gpu?null:memory(x,mode,d,t);
    const cross=afd?L*(x.rtt+2*vec*x.fan*1e6/x.net):0;
    const wire=pd?z:afd?D*L*vec*x.fan:0; // busiest direction, GB/request
    const hand=pd?z*1000/x.net+x.install:0;
    const attFactor=work.att*ref.D/(D*ref.att);
    const fullFactor=(work.att+work.ffn)*ref.D/(D*(ref.att+ref.ffn));
    const gpuLocal=Math.max(x.gms*fullFactor,1000*gSec/D);
    const pdLocal=Math.max(x.pdms*fullFactor,1000*fL/(D*x.pd));
    const afdLocal=Math.max(x.ams*attFactor,1000*gSec/D)+Math.max(x.fms,1000*fL/(D*x.ffn));
    const local=gpu?gpuLocal:pd?pdLocal:afdLocal;
    const step=local+(gpu?0:(a.readUs+cross)/1000);
    if(a){
      a.limitUs=1e6/x.speed-1000*local-cross-a.startUs;
      a.need=a.limitUs>0?a.coldBytes*1000/d/a.limitUs:Infinity;
    }
    const residence=(D*step+hand)/1000;
    const raw=gpu?0:(pd?x.pd:x.ffn)*D/fL;
    const memoryRate=gpu?Infinity:1e6/a.readUs;
    const rate=gpu?Infinity:Math.min(raw,memoryRate);
    const gBytes=W+z+(pd?0:x.slots*slot);
    const fail=[];
    if(gBytes>x.gmem+1e-9) fail.push('GPU 容量不足');
    if(a&&!a.fits) fail.push(a.budget<a.reserved?'预留 SRAM 不足':'专家容量不足');
    if(!fail.length && step>1000/x.speed+1e-10) fail.push('单步超时');
    if(!fail.length && step+hand>x.gap+1e-9) fail.push('首间隔超时');
    if(x.fixed+1000*p>x.first+1e-9) fail.push('空载首响超时');
    return {mode,t,d:gpu?0:d,p,D,gSec,nominalSec,weightSec,gpuReadGB,a,cross,hand,wire,z,slot,local,step,gBytes,residence,work,fG,fL,
      raw,rate,memoryRate,fail,gpu,pd,afd,ratio:gpu?null:(p+gSec)*rate/D};
  }
  // Independent M/D/1 prefill queues, continuous decode reservation.
  function ttft(x,k,m,lambda) {
    const spare=1-lambda*k.gSec/m;
    if(spare<=0) return Infinity;
    const s=k.p/spare, u=lambda*s/m;
    return u>=1?Infinity:x.fixed+1000*s*(1+u/(2*(1-u)));
  }
  function result(x,k,m=x.m,n=x.n) {
    if(k.gpu)n=0;
    const cost=m+(k.gpu?0:n*k.a.price), alpha=x.head/100;
    const cap={[k.weightSec>k.nominalSec?'GPU 工时（含 HBM）':'GPU 工时']:m/(k.p+k.gSec)};
    if(!k.pd)cap['GPU 会话槽']=m*x.slots/k.residence;
    if(!k.gpu){
      cap[k.memoryRate<k.raw?'专家读口':'LPU 算力']=n*k.rate/k.D;
      cap['LPU 会话槽']=n*x.slots/k.residence;
      cap['跨池链路']=x.net/k.wire;
    }
    let bottleneck=Object.keys(cap).reduce((b,s)=>cap[s]<cap[b]?s:b);
    let max=cap[bottleneck]*alpha;
    const first=ttft(x,k,m,x.arrival);
    const errors=k.fail.slice();
    if(!k.gpu && n===0)errors.push('缺少 LPU 组');
    if(errors.length) {max=0;bottleneck=errors[0];}
    else if(ttft(x,k,m,max)>x.first) {
      let lo=0, hi=max;
      for(let i=0;i<38;i++){
        const mid=(lo+hi)/2;
        if(ttft(x,k,m,mid)<=x.first)lo=mid;else hi=mid;
      }
      max=lo;bottleneck='平均首响';
    }
    const ok=max+1e-8>=x.arrival && errors.length===0;
    return {m,n,k,cost,max,first,ok,bottleneck,errors,capacity:cap,
      tps:max*x.output,within:cost<=x.budget+1e-9,
      finish:first+k.residence*1000,
      costM:ok?1e6*cost/(3600*x.arrival*x.output):Infinity};
  }
  function better(a,b,goal) {
    if(!b)return true;
    const order=goal==='peak'?['-tps','cost','first']:goal==='delay'?['first','cost','-tps']:['cost','first','-tps'];
    for(const key of order){
      const sign=key[0]==='-'?-1:1, f=sign<0?key.slice(1):key;
      if(a[f]===b[f])continue;
      if(Math.abs(a[f]-b[f])>1e-7)return sign*(a[f]-b[f])<0;
    }
    return false;
  }
  function optimize(x,mode,goal,t=x.tier,lockD=false) {
    let best=null;
    for(let d=lockD?x.d:1;d<=(lockD?x.d:mode==='gpu'?1:16);d++){
      const k=params(x,mode,d,t);
      if(k.fail.length)continue;
      for(let m=1;m<=Math.min(64,Math.floor(x.budget));m++){
        const maxN=k.gpu?0:Math.min(64,Math.floor((x.budget-m+1e-9)/k.a.price));
        for(let n=k.gpu?0:1;n<=maxN;n++){
          const r=result(x,k,m,n);
          if(r.tps<=0 || !r.within || (goal!=='peak'&&!r.ok))continue;
          if(better(r,best,goal)) best=r;
          if(goal!=='peak')break; // fixed m,d: extra replicas cannot lower TTFT
        }
      }
    }
    return best;
  }
  const model={base,kv,tier,memory,params,result,ttft,optimize,better,modes,tiers,E,V,W,F,L,vec,arithmetic,oGroups,oRank,attentionGB};
  if(typeof module!=='undefined' && module.exports) module.exports=model;
  else root.LpuStudy=model;
})(globalThis);
