(()=>{
'use strict';
const model=window.LpuStudy, zh=document.documentElement.lang==='zh';
const say=(en,cn)=>zh?cn:en, el=id=>document.getElementById(id);
const keys=['gap','rtt','hit'], modes=['gpu','pd','afd'];
const title=zh?['全放在 GPU 上','整段解码交给 LPU+','只把前馈层交给 LPU+']:['Keep it all on GPUs','Move decode to LPU+','Move only FFNs to LPU+'];
const names=zh?['只用 GPU','拆出解码','只拆前馈层']:['GPUs only','Full decode','FFNs only'];
const initial=new URLSearchParams(location.hash.slice(1));
let save;
const units={gap:' ms',rtt:' µs',hit:'%'};
for(const key of keys){
  const input=el(key);
  if(initial.has(key)&&Number.isFinite(Number(initial.get(key))))input.value=initial.get(key);
  input.addEventListener('input',update);
}
el('reset').onclick=()=>{for(const k of keys)el(k).value=model.base[k];update()};
for(const b of document.querySelectorAll('button[data-which]'))b.onclick=()=>{el(b.dataset.which).value=b.dataset.to;update()};

// The same three positions in every sketch are prompt, decode attention/KV and decode FFN.
const hardware=[['GPU','GPU','GPU'],['GPU','LPU+','LPU+'],['GPU','GPU','LPU+']];
const devices=hardware.map((route,i)=>{
  const button=document.createElement('button');
  button.type='button';
  button.className='route option';
  button.dataset.mode=modes[i];
  button.setAttribute('aria-controls','trace stages');
  const part=(label,content='')=>{
    const node=document.createElement('span');
    node.className=label;node.textContent=content;button.append(node);
    return node;
  };
  const label=part('name',names[i]);
  const spec=part('spec');
  route.forEach((device,j)=>{
    if(j){
      const transfer = route[j-1]!==device;
      const arrow=part('arrow a'+j+(transfer?' link':''));
      arrow.setAttribute('aria-hidden','true');
      const two=i===2&&j===2;
      arrow.innerHTML='<svg viewBox="0 0 36 18" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+
        (two?'<path d="M1 5h33l-5-4M35 13H2l5 4"/>':'<path d="M1 9h33l-5-5m5 5-5 5"/>')+'</svg>';
    }
    part('chip c'+j+' '+(device==='GPU'?'gpu':'lpu'),device);
  });
  const cost=part('amount'),link=part('traffic');
  button.onclick=()=>showTrace(i);
  el('rows').append(button);
  return {button,label,spec,cost,link};
});
let traces=[];
function showTrace(id){
  devices.forEach(({button},i)=>button.setAttribute('aria-pressed',String(i===id)));
  document.querySelectorAll('.stage').forEach((part,j)=>{
    const device=hardware[id][j];
    part.classList.toggle('on-lpu',device==='LPU+');
    part.querySelector('b span').textContent=device;
  });
  el('tracing').textContent=names[id]+' ·';
  el('transfer').textContent=traces[id];
}
function update(){
  const x={...model.base,budget:64};
  const state=new URLSearchParams();
  for(const k of keys){
    const s=el(k),v=x[k]=+s.value,format=v+units[k];
    el('v-'+k).textContent=format;
    s.setAttribute('aria-valuetext',format);s.style.setProperty('--pct',(v-s.min)*100/(s.max-s.min)+'%');
    if(v!==model.base[k])state.set(k,v);
  }
  const hash=state.size?'#'+state.toString():'';
  el('other').hash=hash;
  el('full').href='./article/?from=quick'+(state.size?'&'+state:'')+'#calculator';
  clearTimeout(save);
  if(location.protocol.startsWith('http')&&location.hash!==hash)save=setTimeout(()=>history.replaceState(null,'',location.pathname+location.search+hash),150);
  const fresh=model.arithmetic(x).u.toLocaleString('en-US');
  el('fresh').textContent=say(fresh+' new input tokens','还要算 '+fresh+' 个 token');
  const rows=modes.map(m=>model.optimize(x,m,'cost',x.tier,true));
  let win=0;
  rows.forEach((r,i)=>{if(r&&r.cost<rows[win].cost)win=i});
  const w=rows[win],pd=model.params(x,'pd'),afd=model.params(x,'afd');
  const pdGap=(pd.hand+pd.step).toFixed(2),ffnStep=afd.step.toFixed(3);
  const gpu=model.params(x,'gpu');
  const why=[
    say('Moving decode needs '+pdGap+' ms for token two. The FFN split takes '+ffnStep+' ms per token, over the 1 ms limit.',
        '整段解码移过去，第二个 token 要等 '+pdGap+' ms。只拆前馈层，每步也要 '+ffnStep+' ms，超过 1 ms。'),
    say('Token two takes '+pdGap+' ms including the KV handoff. That fits your '+x.gap+' ms limit. Later tokens take '+pd.step.toFixed(2)+' ms each.',
        '连搬 KV 缓存的时间一起算，第二个 token 要等 '+pdGap+' ms，赶得上 '+x.gap+' ms 的要求。之后每步只要 '+pd.step.toFixed(2)+' ms。'),
    say('The GPU runs prefill and keeps attention and the KV cache. LPU+ runs only decode FFNs. All '+model.L+' round trips fit in a '+ffnStep+' ms step.',
        'GPU 做预填充，保留注意力和 KV 缓存。LPU+ 只算解码时的前馈层。把 '+model.L+' 次往返都算上，每步只要 '+ffnStep+' ms。')
  ];
  el('choice').textContent=title[win];el('cost').textContent=w.cost.toFixed(2);
  el('explain').textContent=why[win];
  const setup=Number((x.rtt*model.L).toFixed(1)),wire=Number((afd.cross-setup).toFixed(1));
  const once=pd.hand.toFixed(2),cache=(1000*pd.z).toFixed(0);
  const links=[
    say('No GPU–LPU+ traffic','GPU 和 LPU+ 之间无需通信'),
    say('Send KV once · '+once+' ms','KV 只搬一次 · '+once+' ms'),
    say(model.L+' trips/token · '+afd.cross.toFixed(1)+' µs', '每步往返 '+model.L+' 次 · '+afd.cross.toFixed(1)+' µs')
  ];
  traces=[
    say('The GPU handles the prompt, attention and every feed-forward network (FFN). The KV cache stays put. Each decode step takes '+gpu.step.toFixed(2)+' ms.',
        'GPU 留着 KV 缓存，每一层的注意力和前馈网络都自己算。之后每个 token 花 '+gpu.step.toFixed(2)+' ms。'),
    say('After token one, the GPU sends '+cache+' MB of KV cache to LPU+ once. Transfer and setup take '+once+' ms. LPU+ then runs both parts of each layer.',
        '第一个 token 出来后，GPU 把 '+cache+' MB 的 KV 缓存一次传给 LPU+。传输和安装共需 '+once+' ms。之后每层的注意力和前馈网络都由 LPU+ 算。'),
    say('Each layer sends a vector to LPU+ and gets the FFN result back. Per token, that’s '+model.L+' × '+x.rtt+' µs for setup + '+wire+' µs for data.',
        '解码时，GPU 每层送出一个向量，收到 LPU+ 算出的前馈层结果。每个 token 要花 '+model.L+' × '+x.rtt+' µs 启动通信，另花 '+wire+' µs 传数据。')
  ];
  rows.forEach((r,i)=>{
    const {button,spec,cost,link}=devices[i];
    button.classList.toggle('best',win===i);
    button.classList.toggle('fail',!r);
    if(r){
      spec.textContent=zh?r.m+' 组 GPU'+(r.n?' + '+r.n+' 组 LPU+':''):r.m+' GPU'+(r.n?' + '+r.n+' LPU+':'')+' groups';
      cost.textContent=r.cost.toFixed(2);
    }else{
      spec.textContent=i===1?pdGap+' ms > '+x.gap+' ms':ffnStep+' ms > 1 ms';
      cost.textContent=say('Late','超时');
    }
    link.textContent=links[i];
    const [p,a,f]=hardware[i];
    button.setAttribute('aria-label',[names[i],win===i?say('Lowest cost','成本最低'):'',spec.textContent,
      say('Prefill on ','预填充在 ')+p,say('Attention and KV cache on ','注意力和 KV 缓存在 ')+a,
      say('Feed-forward network on ','前馈层在 ')+f,links[i],say('Cost ','成本 ')+cost.textContent].filter(Boolean).join(', '));
  });
  showTrace(win);
}
update();
})();
