(()=>{
'use strict';
const model=window.LpuStudy, zh=document.documentElement.lang==='zh';
const say=(en,cn)=>zh?cn:en, el=id=>document.getElementById(id);
const keys=['gap','rtt','hit'], modes=['gpu','pd','afd'];
const title=zh?['全放在 GPU 上','整段解码交给 LPU+','只把前馈层交给 LPU+']:['Keep it all on GPUs','Move decode to LPU+','Move only FFNs to LPU+'];
const names=zh?['只用 GPU','拆出解码','只拆前馈层']:['GPUs only','Offload decode','Offload FFNs'];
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
  const top=Math.max(...rows.map(r=>r?.cost||0));
  let win=0;
  rows.forEach((r,i)=>{if(r&&r.cost<rows[win].cost)win=i});
  const w=rows[win],pd=model.params(x,'pd'),afd=model.params(x,'afd');
  const pdGap=(pd.hand+pd.step).toFixed(2),ffnStep=afd.step.toFixed(3);
  const why=[
    say('Moving decode takes '+pdGap+' ms to reach token two. Moving only FFNs takes '+ffnStep+' ms per step, above the 1 ms limit.', '整段解码移过去，第二个 token 得等 '+pdGap+' ms。只移前馈层，每步要 '+ffnStep+' ms，也超过了 1 ms。'),
    say('The one-time handoff fits. Token two follows the first by '+pdGap+' ms. Later tokens arrive every '+pd.step.toFixed(2)+' ms.', '交接一次来得及。前两个 token 相隔 '+pdGap+' ms，之后每隔 '+pd.step.toFixed(2)+' ms 出一个。'),
    say('Keep attention on GPUs. Feed-forward layers (FFNs) run on LPU+. All 61 round trips fit in a '+ffnStep+' ms step.', 'GPU 算注意力，LPU+ 算前馈层。把 61 次往返都算上，每步仍只要 '+ffnStep+' ms。')
  ];
  el('choice').textContent=title[win];el('cost').textContent=w.cost.toFixed(2);
  el('explain').textContent=why[win];
  const fragment=document.createDocumentFragment();
  rows.forEach((r,i)=>{
    const line=document.createElement('div');line.className='line'+(win===i?' best':!r?' fail':'');
    const name=document.createElement('strong'),spec=document.createElement('span'),cost=document.createElement('b'),bar=document.createElement('div'),fill=document.createElement('i');
    name.textContent=names[i];
    const detail=say('GPU groups','组 GPU'),extra=say('LPU+','组 LPU+');
    if(r){
      spec.textContent=zh?r.m+' '+detail+(r.n?' + '+r.n+' '+extra:''):r.m+' GPU'+(r.n?' + '+r.n+' LPU+':'')+' groups';
      cost.textContent=r.cost.toFixed(2);
    }else{
      spec.textContent=i===1?pdGap+' ms > '+x.gap+' ms':ffnStep+' ms > 1 ms';
      cost.textContent=say('Too slow','超时');
    }
    bar.append(fill);fill.style.width=(r?100*r.cost/top:0)+'%';
    line.append(name,spec,cost,bar);fragment.append(line);
  });
  el('rows').replaceChildren(fragment);
}
update();
})();
