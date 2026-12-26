'use strict';
const $=s=>document.querySelector(s);
const icon=(n,size=18,cls='')=>`<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${glyphs[n]||glyphs.plug}</svg>`;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=(v,digits=0)=>v.toLocaleString('en-US',{maximumFractionDigits:digits});
const energy=wh=>n(wh,wh<10?2:0)+' Wh';
const timeStr=t=>{
  const mins=Math.round(t*60)%1440,h=Math.floor(mins/60),m=mins%60;
  return (h%12||12)+(m?':'+String(m).padStart(2,'0'):'')+(h<12?' AM':' PM');
};
function stamp(t){
  const h=plan.start+t;
  return 'Day '+(Math.floor(Math.round(h*60)/1440)+1)+' · '+timeStr(h)
}
function hours(h,large=false){
  const total=Math.round(h*60), hr=Math.floor(total/60),min=total%60;
  if(h>0&&!total)return large?'&lt;1<small>m</small>':'<1m';
  if(large)return `${hr}<small>h</small> ${min}<small>m</small>`;
  return (hr?hr+'h':'')+(hr&&min?' ':'')+(min||!hr?min+'m':'')
}
const either=(list,word)=>list.length<3?list.join(' '+word+' '):list.slice(0,-1).join(', ')+' '+word+' '+list.at(-1);
const names=(list,word='and')=>either(list.map(d=>esc(d.name)),word);
const watts=w=>n(w,w<10?1:0)+' W';
const modal=$('#modal'), pop=$('#popover');
const portable=$('#initialPlan');
const packed=portable?JSON.parse(portable.textContent):null;
const portableTemplate=portable?'<!doctype html>\n'+document.documentElement.outerHTML:'';
const key='relay-power-1'+(portable?'-offline-'+(packed?.uid||'default'):'');
function read(name,fallback){
  try{return JSON.parse(localStorage.getItem(key+name))??fallback}catch{return fallback}
}
function persist(name,data){
  try{localStorage.setItem(key+name,JSON.stringify(data));return true}catch{return false}
}
const usable=p=>Array.isArray(p?.devices)&&Array.isArray(p?.sources);
const draft=[read('draft',null),packed?.plan].find(usable), savedPlans=read('saved',[]);
let plan=draft?upgradePlan(draft):examplePlan(), library=Array.isArray(savedPlans)?savedPlans.filter(usable).map(upgradePlan):[], result, outlook, notification, undoAction, localWarned=false, focusBefore;
function notify(text,undo){
  clearTimeout(notification);
  const el=$('#toast');
  el.innerHTML=icon('circle-check',18)+esc(text)+(undo?'<button data-action="undo">Undo</button>':'');
  el.hidden=false;
  undoAction=undo;
  notification=setTimeout(()=>{el.hidden=true;undoAction=null},undo?7500:3500);
}
function openModal(title,content,cls=''){
  if(!modal.open)focusBefore=document.activeElement;
  modal.className=cls;
  modal.innerHTML=`<div class="modal-head"><h2 id="modaltitle">${esc(title)}</h2><button class="icon-btn" data-action="close" aria-label="Close">${icon('x',21)}</button></div>${content}`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
  const target=modal.querySelector('[autofocus]')||$('#modaltitle');
  target.setAttribute('tabindex','-1');
  target.focus({preventScroll:true});
  if(target.nodeName==='INPUT')target.removeAttribute('tabindex')
}
modal.addEventListener('close',()=>{if(focusBefore?.isConnected)focusBefore.focus({preventScroll:true})});
modal.addEventListener('click',e=>{
  const {left,right,top,bottom}=modal.getBoundingClientRect();
  if(e.target===modal&&(e.clientX<left||e.clientX>right||e.clientY<top||e.clientY>bottom))modal.close()
});
const blob=(d)=>`<span class="tile ${d.color}">${icon(d.icon,21)}</span>`;
const product=s=>s.type==='powerbank'?blob({icon:'battery-charging',color:'teal'}):`<span aria-hidden="true" class="product ${s.type}"></span>`;
function spec(s){
  if(s.type==='powerbank')return `${n(s.mah)}&nbsp;mAh · ${n(powerBankWh(s),2)}&nbsp;Wh · <span class="port">${n(s.watts,1)} W ${esc(s.port||'USB-C')}</span>${s.charge<100?' · '+s.charge+'% full':''}`;
  if(s.type==='battery')return energy(s.wh)+' · '+n(s.watts)+' W output'+(s.charge<100?' · '+s.charge+'% full':'');
  if(s.type==='solar')return n(s.watts)+' W · '+energy(s.watts*plan.sun*.8)+'/day';
  return n(s.watts)+' W · '+s.fuel+' h of fuel';
}
function controls(d){
  return `<button class="switch" data-action="toggle" role="switch" aria-checked="${d.enabled}" aria-label="Include ${esc(d.name)}"><span></span></button>
    <button class="icon-btn dots" aria-label="Options for ${esc(d.name)}" aria-expanded="false" data-action="more">${icon('ellipsis-vertical',20)}</button>`
}
function options(items,sel){
  return items.map(([value,label])=>`<option value="${esc(value)}" ${String(value)===String(sel)?'selected':''}>${esc(label)}</option>`).join('')
}
function usage(d){
  const times=[.25,.5,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24];
  if(!times.includes(d.hours))times.push(d.hours);
  const opts=times.sort((a,b)=>a-b).map(h=>[h,h+' h']);
  return `<div class="selector usage" title="${d.start===null||d.hours===24?"Spread evenly":"Starts at "+timeStr(d.start)}"><select data-hours="${d.id}" aria-label="Hours per day for ${esc(d.name)}">${options([...opts,['custom','Custom…']],d.hours)}</select>${icon('chevron-down',14)}</div>`
}
// Say where the sun figure comes from, or what the local average is if it was changed.
const placeNow=()=>places.find(p=>p.id===plan.place);
const cloudyText=()=>plan.cloudy?`first ${plan.cloudy>1?plan.cloudy+' days':'day'} cloudy`:'';
function sunSource(){
  const place=placeNow(), average=place?.sun[plan.month];
  const from=!place?'Set your location':(average===plan.sun?'':'Average is '+n(average,1)+' h: ')+esc(place.id)+', '+monthNames[plan.month];
  return [from,cloudyText()].filter(Boolean).join(' · ')
}
const connections=['Wired to the home','Plugs into a battery'];
const empty=(what,description)=>`<div class="empty">${icon(what,30)}<p>${description}</p></div>`;
function listRows(){
  const stuck=new Set(result.blocked.map(b=>b.item));
  $('#deviceCount').textContent=plan.devices.length;
  $('#sourceCount').textContent=plan.sources.length;
  $('#devices').innerHTML=plan.devices.length?`
  <div class="device-grid columns"><span>Device</span><span>Power</span><span>Hours / day</span><span>Daily use</span></div>
  ${plan.devices.map(d=>`<div class="device-grid row ${d.enabled?'':'off'}" data-id="${d.id}" data-list="devices">
    <button data-action="edit" class="row-name" title="Edit ${esc(d.name)}">${blob(d)}<span><strong>${esc(d.name)}${d.qty>1?` <span class="qty">×${d.qty}</span>`:''}${d.essential?`<span class="star" role="img" aria-label="Essential" title="Essential">${icon('star',13)}</span>`:''}${stuck.has(d)?'<span class="flag">Can’t run</span>':''}</strong><span class="mobile-info">${n(d.watts*d.qty,2)} W · ${d.hours} h/day</span><span class="print-info">${d.start===null||d.hours===24?"Spread evenly":"From "+timeStr(d.start)}</span></span></button>
    <span class="power">${n(d.watts*d.qty,2)} W</span>
    ${usage(d)}
    <span class="daily">${energy(d.watts*d.qty*d.hours)}</span>
    ${controls(d)}</div>`).join('')}`:empty('plug-zap','Add your first device to estimate daily usage.');
  $('#sources').innerHTML=plan.sources.length?plan.sources.map(s=>`<div data-id="${s.id}" data-list="sources" class="row source-row ${s.enabled?'':'off'}">
    <button type="button" data-action="edit" class="row-name" title="Edit ${esc(s.name)}">${product(s)}<span><strong>${esc(s.name)}${s.plug&&s.enabled&&result.strandedW?'<span class="flag">Not connected</span>':''}${result.excludedBanks.includes(s)?'<span class="flag">Not counted</span>':''}</strong><span class="meta">${spec(s)}${s.enabled&&s.type==='generator'?'<br>'+hours(s.hours)+' daily from '+timeStr(s.start):''}</span>${s.type==='battery'?`<span class="print-info">${s.charge}% start · ${s.input} W solar input · ${s.acInput} W generator input · ${s.standby} W standby</span>`:s.type==='solar'?`<span class="print-info">${connections[s.plug?1:0]}</span>`:''}</span></button>
    ${controls(s)}
  </div>`).join(''):empty('battery-plus','Add a power bank, battery, solar panels or a generator.');
  $('#solarSettings').innerHTML=plan.sources.some(s=>s.type==='solar')?`
    <div class="solar-box">
      <div><button class="plain" data-action="sunInfo">${icon('sun',21,'sun-ico')}Peak sun hours ${icon('info',15,'hint')}</button>
      <button class="link place" data-action="settings">${sunSource()}</button></div>
      <div class="stepper">
        <button type="button" data-action="sunLess" aria-label="Reduce peak sun hours" ${plan.sun<=0?'disabled':''}>${icon('minus',15)}</button><span>${n(plan.sun,1)} h</span>
        <button type="button" data-action="sunMore" aria-label="Increase peak sun hours" ${plan.sun>=8?'disabled':''}>${icon('plus',15)}</button>
      </div>
    </div>`:'';
}
// Only compare a continuous, isolated Mini load with a real discharge test.
function miniTest(){
  const loads=plan.devices.filter(d=>d.enabled), sources=plan.sources.filter(s=>s.enabled);
  const [mini]=loads,[bank]=sources;
  if(loads.length!==1||sources.length!==1||bank.type!=='powerbank'||mini.model!=='starlink-mini'
    ||mini.hours!==24||mini.qty!==1||result.blocked.length||!result.initialWh)return null;
  return {mini,bank,usable:result.initialWh*plan.efficiency/100}
}
function renderTest(test){
  const panel=$('#bankTest');
  panel.hidden=!test;
  if(!test){panel.replaceChildren();return}
  const {mini,bank,usable}=test;
  const prior=plan.measured;
  const minutes=prior?.bank===bank.id&&prior.device===mini.id?prior.minutes:'';
  panel.innerHTML=`<div>
    <h2>Starlink Mini draw</h2>
    <p class="assist">Choose an average or <button class="link" data-action="editDraw">enter your own</button>. Assumes ${plan.efficiency}% efficiency.</p>
    <div class="draw-options">${[20,30,40].map(w=>`<button data-action="setDraw" data-watts="${w}" aria-pressed="${mini.watts===w}">${w} W<strong>${hours(usable/w)}</strong></button>`).join('')}</div>
  </div>
  <div>
    <h2>Compare your run</h2>
    <p class="assist">Use ${esc(bank.port||'a USB-C PD port')} at 20 V / 5 A with the Mini USB-C to barrel jack cable. Time the Mini from ${bank.charge}% charge until shutoff.</p>
    <div class="measured"><label for="minutes">Actual runtime</label><span class="field"><input type="number" id="minutes" min="1" step="1" placeholder="e.g. 120" value="${esc(minutes)}"><span>min</span></span></div>
    <output id="comparison" for="minutes" aria-live="polite"></output>
  </div>`;
  const input=$('#minutes'), comparison=$('#comparison');
  function compare(){
    const value=input.valueAsNumber;
    if(!input.validity.valid){comparison.textContent='Enter a positive whole number of minutes.';return}
    const diff=value-Math.round(usable/mini.watts*60);
    comparison.textContent=!value?'':diff===0?'Your run matched the estimate to the minute.':
      `${hours(value/60)} measured · ${hours(Math.abs(diff)/60)} ${diff>0?'longer':'shorter'} than estimated`;
  }
  input.oninput=()=>{
    compare();
    if(!input.validity.valid)return;
    if(input.value)plan.measured={bank:bank.id,device:mini.id,minutes:input.valueAsNumber};
    else delete plan.measured;
    persist('draft',plan)
  };
  compare()
}
function shortfallIndicator(r){
  if(!r.dailyWh)return '';
  const first=r.gaps[0];
  if(!first)return `<p class="shortfall">${icon('circle-check',17,'mint')}No shortfall in ${hours(r.duration)}${r.blocked.length?' for included devices':''}</p>`;
  const when=first.start===0?'at start':`in <b>${hours(first.start)}</b>`;
  return `<p class="shortfall">${icon('clock-alert',17,'peach')}<span>First shortfall ${when}</span><span class="shortfall-time">${stamp(first.start)}</span></p>`
}
function summary(){
  const r=result, full=!r.gaps.length, active=r.dailyWh>0, {essentials,risks,test}=outlook;
  const metric=(ico,label,value,cls,extra='')=>`<div class="${extra}"><div class="m-label">${icon(ico,17,cls)}${label}</div><strong>${value}</strong></div>`;
  $('#overview').innerHTML=`
    <div class="runtime-label"><button class="plain" data-action="runtimeInfo">${icon('clock-3',20)}Estimated runtime ${icon('info',16,'hint')}</button></div>
    <div class="runtime-line">
      <div class="runtime" aria-live="polite">${active?hours(r.runtime,true):'—'}${active&&full?'<small class="plus">+</small>':''}</div>
      <button type="button" class="btn glass" data-action="timeline">${icon('chart-line',17)}View timeline</button>
    </div>
    ${shortfallIndicator(r)}
    ${active&&r.blocked.length?`<p class="without">Without ${names(r.blocked.map(b=>b.item))}, which can’t run</p>`:''}
    <div class="metrics">
      ${test?metric('zap','Average draw',watts(r.avgW),'sky'):metric('zap','Daily usage',energy(r.dailyWh),'sky')}
      ${metric('battery-full','Battery capacity',n(r.capacityWh,2)+' Wh','mint',essentials?'spare':'')}
      ${test?metric('battery-charging','Usable energy',n(test.usable,2)+' Wh','peach'):metric('clock-alert','Est. downtime',active?hours(r.downtime):'—','peach')}
      ${essentials?metric('star','Essentials only',hours(essentials.runtime)+(essentials.full?'+':''),'gold'):''}
    </div>`;
  const notes=[], note=(text,cls='')=>notes.push([text,cls]);
  const medicalTip=`Arrange a backup that doesn’t rely on this plan, and tell your power company you depend on powered medical equipment. <a ${links.medical}>FDA tips</a>`;
  if(!active&&!r.blocked.length)note('Add or turn on a device to see how long your backup power will last.');
  else if(!plan.sources.some(s=>s.enabled))note('No active power sources. Turn on a source or add one to power these devices.');
  if(r.strandedW)note('<b>Your solar panels have nothing to plug into.</b> Turn on a battery that accepts solar, or edit the panels if they’re wired to your home.');
  if(r.excludedBanks.length)note(`<b>Power bank capacity left out</b> · ${names(r.excludedBanks)}. Relay shares battery energy across devices. To count a USB-C bank, turn off loads that can’t run on its port.`);
  const ports=r.blocked.filter(b=>b.reason==='pd'), ac=r.blocked.filter(b=>b.reason==='connector');
  if(ports.length)note(`<b>${names(ports.map(b=>b.item))} can’t run on this USB-C port.</b> The Mini requires 100 W USB PD (20 V / 5 A) on one port. Your strongest port delivers ${watts(ports[0].unitW)}. Check the port and cable. <a ${links.mini}>Starlink requirements</a>`,'severe');
  if(ac.length)note(`<b>${names(ac.map(b=>b.item))} can’t run directly from USB-C.</b> Add a suitable power station or mark compatible devices in their details.${ac.some(b=>b.item.category==='Medical')?' '+medicalTip:''}`,'severe');
  for(const reason of ['size','generator']){
    const stuck=r.blocked.filter(b=>b.reason===reason), one=stuck.length===1;
    if(!stuck.length)continue;
    const most=watts(Math.max(...stuck.map(b=>b.watts))), limit=watts(stuck[0].unitW), who=names(stuck.map(b=>b.item));
    note((reason==='size'?`<b>${who} can’t run on this setup.</b> ${one?'It needs':'They need up to'} ${most}, but your largest ${r.capacityWh?'battery':'generator'} delivers ${limit}. ${one?'It isn’t':'They aren’t'} counted in these results.`
      :`<b>${who} can only run while a generator is on.</b> ${one?'It needs':'They need up to'} ${most} and your largest battery delivers ${limit}. To count ${one?'it':'them'} in these results, set a start time inside the generator’s hours and check that fuel lasts.`)+(stuck.some(b=>b.item.category==='Medical')?' '+medicalTip:''),'severe')
  }
  const medical=risks.filter(k=>k.kind==='medical');
  if(medical.length)note(`<b>${names(medical.map(k=>k.item))} ${medical.length>1?'lose':'loses'} full power from ${stamp(Math.min(...medical.map(k=>k.first)))}.</b> ${medicalTip}`,'severe');
  if(r.overlap)note(`Your devices can need up to ${watts(r.overlap.needW)} at once, but only ${watts(r.overlap.limitW)} is available. Stagger use or increase output power.`);
  else if(r.starting){
    const {item,single,needW,limitW}=r.starting;
    note(single?`<b>${esc(item.name)} may not start.</b> Its motor can briefly need ${watts(needW)}, and your source delivers up to ${watts(limitW)} for starting.`
      :`Starting ${esc(item.name)} while everything else runs can briefly need ${watts(needW)}, above the ${watts(limitW)} your sources deliver for starting.`)
  }
  for(const limit of [4,24]){
    const food=risks.filter(k=>k.limit===limit);
    if(food.length)note(`<b>${names(food.map(k=>k.item))} could lack full power for ${food.length>1?'up to ':''}${hours(Math.max(...food.map(k=>k.longest)))}.</b> With the door closed, food stays safe for about ${limit===4?'4 hours in a refrigerator':'24 hours in a half-full freezer, or 48 if it’s full'}. <a ${links.food}>CDC guidance</a>`)
  }
  if(r.generatorW)note('Use portable generators outdoors only, at least 20 ft from buildings, with exhaust pointing away. <button class="link" data-action="help">Safety guide</button>');
  $('#alert').innerHTML=notes.map(([text,cls])=>`<div class="notice warning ${cls}">${icon('triangle-alert',19)}<div>${text}</div></div>`).join('');
}
const links={
  mini:'href="https://starlink.com/us/support/article/fba85643-e7fa-4b55-21e5-021422d5701e" target="_blank" rel="noopener"',
  food:'href="https://www.cdc.gov/food-safety/foods/keep-food-safe-after-emergency.html" target="_blank" rel="noopener"',
  medical:'href="https://www.fda.gov/medical-devices/emergency-situations-medical-devices/fda-offers-tips-about-medical-devices-and-natural-disasters" target="_blank" rel="noopener"'
};
function fixText(f){
  if(f.type==='battery'){
    if(!f.watts)return `<b>${energy(f.wh)}</b> more charged battery, including its standby draw`;
    const takes=[f.input&&watts(f.input)+' from solar',f.acInput&&watts(f.acInput)+' from a generator'].filter(Boolean).join(' and ');
    return `${result.capacityWh?'Another':'A'} charged battery of <b>${energy(f.wh)}</b> that delivers at least ${watts(f.watts)}${takes?` and can take ${takes}`:''}`
  }
  if(f.type==='output')return `<b>${watts(f.watts)}</b> more battery output`;
  if(f.type==='solar')return `<b>${watts(f.watts)}</b> more solar panels${result.capacityWh?', within your battery’s voltage limit':''}`;
  if(f.type==='generator')return `<b>${f.hours<24?hours(f.hours)+' a day':'All day'}</b> on ${f.name?esc(f.name):`a generator (${watts(f.watts)})`}${f.hours<24?' from '+timeStr(f.start):''}, using about ${n(Math.ceil(f.fuel-1e-6))}h of fuel in all`;
  if(f.type==='less')return `<b>${f.percent}% less</b> power use across all devices`;
  return `Switching off <b>${names(f.items,'or')}</b>`
}
function renderTimeline(){
  const r=result,has=r.dailyWh>0,{essentials,fixes}=outlook, [sunrise,sunset]=r.daylight;
  const place=placeNow();
  $('#timeIntro').innerHTML=`<span class="print-info">Battery efficiency ${plan.efficiency}% · ${plan.sun} peak sun hours/day${place?' · '+esc(place.id)+', '+monthNames[plan.month]:''}${plan.cloudy?' · '+cloudyText():''}</span><p>${plan.days*24} hours starting at ${timeStr(plan.start)} · ${has?(r.gaps.length?`First power gap on ${stamp(r.runtime)}`:r.blocked.length?'Everything that can run is covered':'All scheduled use covered'):r.blocked.length?'These devices can’t run on your sources':'No active devices'}</p>`;
  const cutback=has&&essentials?.until!=null?{from:essentials.until,result:simulate(plan,{cutoff:essentials.until})}:null;
  drawTimeline($('#graph'),plan,r,cutback);
  const stat=(label,val)=>`<div><span>${label}</span><strong>${val}</strong></div>`;
  $('#stats').innerHTML=
    stat('Demand covered',has?(r.coverage<100&&r.coverage>99.94?'&gt;99.9%':n(r.coverage,1)+'%'):'—')+
    stat('Peak load',n(r.peakW,1)+' W')+
    stat('Solar per day',energy(r.solarWh/(r.duration/24)))+
    stat('Recharge windows',n(r.recharges.length))+
    stat('Power gaps',n(r.gaps.length));
  let message='';
  if(!has){
    if(!r.blocked.length)message='Set a daily schedule for your devices to see when you’ll need to recharge.';
    else if(r.blocked.some(b=>b.reason==='pd'||b.reason==='connector'))message='Check the USB-C requirements above before using this plan.';
    else message=`To run these devices, you need a battery that delivers at least <b>${watts(Math.max(...r.blocked.map(b=>b.watts)))}</b>.`;
  }
  else if(outlook.test)message=`At ${plan.efficiency}% efficiency, ${n(r.initialWh,2)} Wh of stored energy delivers <b>${n(outlook.test.usable,2)} Wh</b> to the Mini. The port needs to support 100 W, but runtime depends on the Mini’s average draw. <a ${links.mini}>USB-C requirements</a>`;
  else if(!r.gaps.length)message=`Your sources cover ${r.blocked.length?'everything that can run':'your devices'} for all ${r.duration} hours.${r.capacityWh?' The battery ends at <b>'+n(100*r.endWh/r.capacityWh,1)+'% charge</b>.':''} Try a longer outage, cloudy days or fewer sun hours to stress-test this plan.`;
  else{
    message=fixes.length?`${fixes.length>1?'Any one of these':'This'} would cover all ${r.duration} hours:<ul class="fixes">${fixes.map(f=>`<li>${fixText(f)}</li>`).join('')}</ul>`
      :`No single change covers all ${r.duration} hours. Combine more storage, more charging and lower use.`;
    if(essentials){
      const {until}=essentials;
      message+=`<p class="cutback">${icon('star',15)}<span>${until===null?`With only essentials on, power lasts <b>${hours(essentials.runtime)}</b>.`
        :until<1?`Run <b>only essentials</b> from the start and they stay on for all ${r.duration} hours.`
        :`Switch off everything except essentials by <b>${stamp(until)}</b>, with the battery near ${n(r.points.find(p=>p.t>=until-1e-6).pct)}%, and they stay on for all ${r.duration} hours.`}</span></p>`
    }
  }
  const drain=r.avgW/(plan.efficiency/100)+r.standbyW;
  const energyFacts=[];
  if(!outlook.test&&r.capacityWh&&has&&r.initialWh)energyFacts.push(`At the average load of ${n(r.avgW,1)} W, your starting battery charge supplies about ${hours(r.initialWh/drain)} without recharging, before output limits.`);
  if(r.standbyW&&has)energyFacts.push(`Battery standby uses ${energy(r.standbyW*24)} a day.`);
  if(r.clippedWh>=1)energyFacts.push(`Your ${plan.sources.filter(s=>s.enabled&&s.type==='battery').length>1?'batteries take':'battery takes'} up to ${n(r.solarInputW)} W from plugged-in solar, so about ${energy(r.clippedWh/(r.duration/24))} a day goes unused.`);
  if(r.solarW>r.strandedW)energyFacts.push(plan.sun&&sunset>sunrise?`Solar production stops from ${timeStr(sunset)} to ${timeStr(sunrise)}.`:'No solar production at zero peak sun hours.');
  if(r.generatorW)energyFacts.push(`Scheduled generators use ${n(r.generatorHours,2)} total fuel hours.`);
  $('#guidance').innerHTML=`<div class="notice">${icon('lightbulb',21)}<div>${message}<span>${energyFacts.join(' ')}</span></div></div>`;
  const swaps=r.refills, fastest=(r.solarW?r.solarInputW:0)+(r.generatorW?r.acInputW:0)||r.acInputW;
  $('#refills').innerHTML=swaps?.count?`
    <details class="swap-list">
      <summary><span>Battery swaps needed <b>${n(swaps.count)}</b></span>${icon('chevron-down')}</summary>
      <p class="assist">If you could instantly swap the entire battery bank for a fully charged one each time it runs out, you’d need ${n(swaps.count)} swap${swaps.count===1?'':'s'} over ${r.duration} hours. This assumes the same solar and generator schedule. These swaps aren’t included in the chart.</p>
      <p class="assist">${swaps.count>8?'First eight swap times':'Swap time'+(swaps.count>1?'s':'')} from the start of the outage</p>
      <div class="swap-times">${swaps.times.map(t=>`<span><b>${hours(t)}</b> ${stamp(t)}</span>`).join('')}</div>
      ${fastest?`<p class="assist">A full recharge from empty takes at least <strong>${hours(r.capacityWh/fastest)}</strong> at the configured ${n(fastest)} W input limit. A weaker source, ongoing device use or slower charging near full can extend that time.</p>`:''}
    </details>`:'';
  const all=[...r.gaps.map(g=>({...g,kind:'gap'})),...r.recharges.map(c=>({...c,kind:'charge'}))].sort((a,b)=>a.start-b.start);
  const reasons={supply:'Insufficient supply',empty:'Battery empty',overload:'Output limit exceeded'};
  $('#events').innerHTML=`<details ${all.length?'open':''}><summary>Charging &amp; downtime${icon('chevron-down')}</summary><div class="event-list">${all.length?all.map(e=>{
    const gap=e.kind==='gap';
    const date=stamp(e.start), end=stamp(e.end);
    const endLabel=date.split(' · ')[0]===end.split(' · ')[0]?timeStr(e.end+plan.start):end;
    return `<div class="event ${e.kind}">
      <span>${icon(gap?'zap-off':'battery-charging',18)}${gap?'Power gap':'Charging'}</span>
      <div>${date} – ${endLabel}</div>
      <b>${hours(e.end-e.start)}</b>
      <div>${gap?reasons[e.reason]+' · '+energy(e.unservedWh)+' short':n(e.from)+'% to '+n(e.to)+'% · +'+energy(e.wh)}</div>
      </div>`}).join(''):'<p>No charging or downtime during this period.</p>'}</div></details>`;
}
function render(){
  result=simulate(plan);
  const test=miniTest();
  outlook={test,fixes:test?[]:advice.closeGap(plan,result),essentials:advice.essentialsOnly(plan,result),risks:advice.risks(plan,result)};
  $('#heading').textContent=plan.name||'Outage planner';
  $('#days').value=plan.days;
  summary();listRows();renderTest(test);renderTimeline();
  if(!persist('draft',plan)&&!localWarned){notify('Browser storage is unavailable. Print to keep this plan.');localWarned=true}
}
let picking='', current=null, activeCategory='All';
function picker(kind){
  picking=kind;
  activeCategory='All';
  const isDevice=kind==='devices';
  const cats=isDevice?['All','Kitchen','Electronics','Lighting','Climate','Medical','Other']:['All','Batteries','Power banks','Solar','Generators'];
  openModal(isDevice?'Add device':'Add power source',`
    <div class="picker-search">${icon('search',20)}<input type="search" placeholder="${isDevice?'Search devices':'Search power sources'}" aria-label="Search" id="filter" autofocus autocomplete="off"></div>
    <div class="tabs">${cats.map((c,i)=>`<button type="button" data-action="category" aria-pressed="${!i}" data-cat="${c}">${c}</button>`).join('')}</div>
    <div class="pick-list" id="catalog"></div>
    <div class="form-actions"><button class="btn tint full" type="button" data-action="custom">${icon('plus')}Custom ${isDevice?'device':'power source'}</button></div>`,'picker');
  $('#filter').oninput=search;
  search()
}
const types={battery:'Batteries',powerbank:'Power banks',solar:'Solar',generator:'Generators'};
function search(){
  const query=$('#filter').value.trim().toLowerCase(), isDevice=picking==='devices';
  const showTest=activeCategory==='Power banks'||(activeCategory==='All'&&query);
  const trial=!isDevice&&showTest&&'starlink mini test ugreen nexode 130w'.includes(query)?
    `<button type="button" class="trial" data-action="previewTest">${blob({icon:'satellite-dish',color:'blue'})}<span><strong>Starlink Mini test</strong><span class="meta">UGREEN Nexode 130W · 20,000&nbsp;mAh</span></span>${icon('chevron-right',19)}</button>`:'';
  const matches=(isDevice?devices:equipment).map((p,i)=>{
    const category=isDevice?p.category:types[p.type];
    const words=(p.name+' '+category+' '+(p.type||'')+' '+(p.name==='Laptop'?'computer':'')+(p.name==='LED bulb'?'lights':'')+
      (p.mah?` usb-c usb c pd ${p.mah}mah ${n(p.mah)} mAh ${p.watts}w`:'')).toLowerCase();
    if(!words.includes(query)||(activeCategory!=='All'&&category!==activeCategory))return '';
    return `<button data-action="choose" data-index="${i}" type="button">${isDevice?blob(p):product(p)}<span><strong>${esc(p.name)}</strong><span class="meta">${isDevice?n(p.watts)+' W · '+p.hours+' h/day':spec(p)}</span></span>${icon('plus',19)}</button>`
  }).join('');
  $('#catalog').innerHTML=trial+matches||empty('search','No matches. Add a custom item below.');
  $('#catalog').scrollTop=0;
}
const field=(name,label,value,min,max,step=1,unit='',optional=false)=>`<label>${label}<span class="field"><input type="number" name="${name}" value="${optional?value||'':value}" min="${min}" max="${max}" step="${step}" ${optional?'placeholder="Optional"':'required'}>${unit?`<span>${unit}</span>`:''}</span></label>`;
const select=(name,label,opts,value,wide=false)=>`<label class="${wide?'span':''}">${label}<span class="selector"><select name="${name}">${options(opts,value)}</select>${icon('chevron-down',16)}</span></label>`;
const clockOptions=Array.from({length:24},(_,i)=>[i,timeStr(i)]);
const dayOptions=Array.from({length:14},(_,i)=>[i+1,(i+1)+' day'+(i?'s':'')]);
const nameInput=(label,name,placeholder,autofocus=false)=>`<label class="span">${label}<input type="text" name="name" placeholder="${placeholder}" required pattern=".*\\S.*" value="${esc(name||'')}" maxlength="58" ${autofocus?'autofocus':''}></label>`;
const formActions=(save,cancel='Cancel',edit=false)=>`<div class="form-actions">${edit?`<button type="button" data-action="deleteEdit" class="icon-btn danger push" aria-label="Remove" title="Remove">${icon('trash-2',19)}</button>`:''}<button type="button" class="btn outline" data-action="close">${cancel}</button><button class="btn primary" type="submit">${save}</button></div>`;
function artistNote(s){
  if(s.type==='solar')return 'Use the total wattage of panels that can operate during an outage. Panels that plug into a battery can’t deliver more than its solar charge limit. Output depends on peak sun hours in Settings.';
  if(s.type==='generator')return '<b>Run outdoors only, at least 20 ft from buildings.</b> Direct exhaust away from buildings and use battery-backed CO alarms. Enter the fuel runtime at the expected load.';
  return 'Charge limits are the most your battery accepts from panels, and from a generator through its wall plug. Standby draw is what it uses just by having AC outlets on, often 10 to 30 W. If batteries are wired together as one system, enter them as one.';
}
function sourceFields(s){
  if(s.type==='powerbank')return field('mah','Capacity',s.mah,1,1000000,1,'mAh')+
    field('volts','Cell voltage',s.volts,1,5,.01,'V')+
    field('watts','USB-C PD per port',s.watts,.1,240,.1,'W')+
    field('charge','Starting charge',s.charge,0,100,1,'%')+
    '<div class="estimate span" id="bankEnergy" aria-live="polite"></div>'+
    `<p class="span assist">Match the Wh on the label using the nominal cell voltage, usually 3.6 or 3.7 V. Enter the output of ${s.port?'<b>'+esc(s.port)+'</b>':'one USB-C port'}. The total across ports can be higher. Relay assumes no recharging during use.</p>`;
  return `${s.type==='battery'?
    field('wh','Battery capacity',s.wh,1,10000000,1,'Wh')+
    field('charge','Starting charge',s.charge,0,100,1,'%')+
    field('watts','Continuous output',s.watts,1,1000000,1,'W')+
    field('surge','Surge output',s.surge,1,1000000,1,'W',true)+
    field('input','Solar charge limit',s.input,0,1000000,1,'W')+
    field('acInput','Generator charge limit',s.acInput,0,1000000,1,'W')+
    field('standby','Standby draw',s.standby,0,1000,.1,'W')
    :s.type==='solar'?field('watts','Array power',s.watts,1,1000000,1,'W')+field('sun','Peak sun hours / day',plan.sun,0,8,.1,'h')+
    select('plug','How it connects',[[1,connections[1]],[0,connections[0]]],s.plug?1:0,true)
    :field('watts','Running output',s.watts,1,1000000,1,'W')+
    field('surge','Surge output',s.surge,1,1000000,1,'W',true)+
    field('fuel','Total fuel available',s.fuel,0,1000,.01,'h')+
    select('start','Daily start',clockOptions,s.start)+field('hours','Run time / day',s.hours,.01,24,.01,'h')}
    <p class="span assist">${artistNote(s)}${s.type==='solar'?' This sun setting applies to all panels.':''}</p>`;
}
function editor(kind,item,custom=false){
  const editing=!!item.id, isDevice=kind==='devices';
  current={kind,item};
  const label=isDevice?'device':'power source';
  const form=`
    <form id="itemForm">
      <div class="fields">
        ${!custom?'':isDevice?'':select('type','Source type',[['battery','Battery / power station'],['powerbank','USB-C power bank'],['solar','Solar panels'],['generator','Generator']],item.type,true)}
        ${nameInput(isDevice?'Device name':'Source name',item.name,isDevice?'e.g. Desk lamp':'e.g. Garage battery',custom)}
        ${isDevice?
          field('watts','Power per device',item.watts,.01,1000000,.01,'W')+field('qty','Quantity',item.qty,1,1000)+
          field('hours','Daily use',item.hours,.01,24,.01,'h')+
          select('start','Starts at',[['spread','Spread evenly'],...clockOptions],item.start??'spread')+
          '<p class="assist span">Choose “Spread evenly” for cycling appliances like a fridge, or pick a time for a daily block of use.</p>'+
          field('surge','Starting power',item.surge,.01,1000000,.01,'W',true)+
          '<p class="assist beside">Motors in fridges, pumps and air conditioners need a brief boost to start.</p>'+
          `<label class="checkline span"><input type="checkbox" name="essential" value="1" ${item.essential?'checked':''}>Essential: keep this on when cutting back</label>`+
          (item.usbMin?`<p class="assist span">Use the Mini USB-C to barrel jack cable with a 100 W USB PD port (20 V / 5 A). Enter average draw above, typically 20–40 W. <a ${links.mini}>Check the port requirements</a></p>`:
          `<label class="checkline span"><input type="checkbox" name="usb" value="1" ${item.usb?'checked':''}>Can run from a USB-C power bank</label>`)+
          (item.category==='Medical'?`<p class="assist span">${/cpap/i.test(item.name)?'Most of this power runs the heated humidifier. With it off, many machines need about half as much or less. ':''}Keep a backup that doesn’t rely on this plan, and tell your power company you depend on powered medical equipment. <a ${links.medical}>FDA tips</a></p>`:'')+
          (item.name?.startsWith('Starlink')?'<p class="assist span">The Starlink estimate includes its router. Count another router only if you use a separate one.</p>':'')+
          '<div class="estimate span" id="estimate"></div>'
          :`<div class="subfields" id="specs">${sourceFields(item)}</div>`}
      </div>
      ${formActions(editing?'Save changes':'Add '+(isDevice?'device':'source'),'Cancel',editing)}
    </form>`;
  openModal((editing?'Edit ':'Add ')+label,form);
  const f=$('#itemForm');
  if(isDevice){
    f.oninput=()=>{
      const {watts,qty,hours}=f.elements, daily=+watts.value*+qty.value*+hours.value;
      $('#estimate').innerHTML=`Daily use <b>${Number.isFinite(daily)&&daily>0?energy(daily):'—'}</b>`;
    };
    f.oninput()
  }else{
    f.oninput=()=>{
      const box=$('#bankEnergy');
      if(!box)return;
      const {mah,volts,charge}=f.elements;
      const wh=powerBankWh({mah:mah.value,volts:volts.value});
      box.innerHTML=wh?`Rated ${n(wh,2)} Wh <b>${n(wh*charge.value*plan.efficiency/10000,2)} Wh usable</b>`:'Enter capacity and cell voltage';
    };
    if(custom)f.elements.type.onchange=e=>{
      const preset=equipment.find(p=>p.type===e.target.value&&!p.port);
      $('#specs').innerHTML=sourceFields(preset);
      f.oninput()
    };
    f.oninput()
  }
  f.onsubmit=e=>{
    e.preventDefault();
    const values=Object.fromEntries(new FormData(f));
    const data={...(custom&&!isDevice?{enabled:true}:item),id:item.id||newId()};
    for(const [k,v] of Object.entries(values)){
      if(k==='sun')plan.sun=+v;
      else data[k]=['name','type'].includes(k)?v.trim():v==='spread'?null:+v;
    }
    if(isDevice){
      data.essential=f.elements.essential.checked;
      if(f.elements.usb)data.usb=f.elements.usb.checked;
    }
    if(data.type==='solar')data.plug=!!data.plug;
    if(editing)plan[kind][plan[kind].findIndex(x=>x.id===item.id)]=data;
    else plan[kind].push(data);
    modal.close();render();notify(data.name+(editing?' updated':' added'));
  }
}
function placeOptions(selected){
  let html='<option value="">Not set</option>', state='';
  for(const p of places){
    if(p.state!==state)html+=(state?'</optgroup>':'')+`<optgroup label="${p.state}">`;
    state=p.state;
    html+=`<option value="${esc(p.id)}" ${p.id===selected?'selected':''}>${esc(p.id)}</option>`
  }
  return html+'</optgroup>'
}
function settings(){
  openModal('Outage settings',`<form id="settingsForm">
    <div class="fields">
      ${select('days','Outage duration',dayOptions,plan.days)}
      ${select('start','Outage starts at',clockOptions,plan.start)}
      <label>Nearest city<span class="selector"><select name="place">${placeOptions(plan.place)}</select>${icon('chevron-down',16)}</span></label>
      ${select('month','Month',monthNames.map((name,i)=>[i,name]),plan.month??new Date().getMonth())}
      ${field('sun','Peak sun hours / day',plan.sun,0,8,.1,'h')}
      ${select('cloudy','Cloudy days at the start',Array.from({length:15},(_,i)=>[i,i?i+' day'+(i>1?'s':''):'None']),plan.cloudy)}
      <div class="assist span" id="sunNote"></div>
      ${field('efficiency','Battery efficiency',plan.efficiency,1,100,1,'%')}
      <div class="assist span">Battery efficiency controls how much stored energy reaches your devices. A 1,000 Wh battery at 85% delivers 850 Wh. Standby draw is set on each battery.</div>
      <button type="button" class="link reset span" data-action="reset">${icon('rotate-ccw',16)}Reset or start from scratch</button>
    </div>${formActions('Apply settings')}</form>`);
  const f=$('#settingsForm').elements;
  const chosen=()=>places.find(p=>p.id===f.place.value);
  const explain=()=>{
    const place=chosen(), month=+f.month.value, [rise,set]=place?daylight(place,month):[6,18];
    $('#sunNote').innerHTML=(place?`${esc(place.id)} averages <b>${n(place.sun[month],1)} peak sun hours</b> a day in ${monthNames[month]}, with ${set>rise?`daylight from about ${timeStr(rise)} to ${timeStr(set)}`:'no daylight'}. Shade or a flat panel lowers this.`
      :'Peak sun hours express a day’s solar energy as equivalent hours at full sunlight. Choose a city and month to fill in the average.')+' A cloudy day makes a quarter of the normal amount.'
  };
  f.place.onchange=f.month.onchange=()=>{if(chosen())f.sun.value=chosen().sun[+f.month.value];explain()};
  explain();
  $('#settingsForm').onsubmit=e=>{
    e.preventDefault();
    for(const [k,v] of new FormData(e.target))plan[k]=k==='place'?v:+v;
    [plan.sunrise,plan.sunset]=placeNow()?daylight(placeNow(),plan.month):[6,18];
    modal.close();render()
  }
}
function help(which='guide'){
  const notes={
    runtimeInfo:['Estimated runtime','Runtime is the total time from the outage start to the first shortfall, when your sources can no longer cover all active loads. The day and clock time use the outage start in Settings. A + sign means the plan covers the whole period shown.','Downtime adds up every period of unmet demand, including partial shortages. Some devices may still run. Battery capacity is the full nameplate rating before losses and starting charge.','Essentials only shows how long power lasts with everything else switched off from the start. Mark a device as essential in its details or its options menu. A device that needs more power than any one source can deliver isn’t counted, because it can’t run.'],
    sunInfo:['Peak sun hours','One peak sun hour is the energy equivalent of an hour of full sunlight. Choose your nearest city and a month in Settings to use its long-term average. Winter can be a small fraction of summer: Seattle averages 5.7 in July and 1.4 in December.','Outages often follow storms, so try a few cloudy days at the start. Each makes a quarter of the normal amount.','Relay spreads each day’s energy over the daylight hours using a smooth curve. A 400 W array with 4 peak sun hours and a 20% loss allowance produces up to 1,280 Wh per day.']
  };
  if(notes[which]){
    const [title,...paras]=notes[which];
    openModal(title,`<div class="guide">${paras.map(t=>`<p>${t}</p>`).join('')}</div><div class="form-actions">${which==='sunInfo'?'<button class="btn outline" data-action="settings">Set location</button>':'<button class="btn outline" data-action="help">How it works</button>'}<button class="btn primary" data-action="close">Got it</button></div>`);
    return
  }
  openModal('How it works',`<div class="guide">
    <h3>Choose what stays on</h3>
    <p>Start with the example or use <button class="link" data-action="reset">Reset planner</button> to start empty. Select any row to edit it. Use the switches to try different combinations without losing the details. Mark what must stay on as essential, and Relay shows how long those devices last on their own and when to switch off the rest.</p>
    <p>Watts (W) measure power. Watt-hours (Wh) measure energy. A 60 W laptop used for 5 hours needs 300 Wh. For a refrigerator that cycles on and off, enter its running watts and total hours on, spread evenly across the day.</p>
    <h3>Match your backup equipment</h3>
    <p>Choose Add source → Power banks for USB-C devices. Use the mAh rating and nominal cell voltage to match the printed Wh. Relay counts a bank only when it can power every load in the shared battery pool. For a separate test, try the Starlink Mini example in Power banks.</p>
    <p>Set starting charge, output, charge limits and standby draw on each battery. Relay adds up the energy in all active batteries, but each device has to fit on one of them. A 1,500 W heater can’t draw from two 1,200 W batteries at once.</p>
    <p>Generators and solar wired to your home power devices directly, and any surplus recharges batteries. Panels that plug into a battery go through it, so they can’t deliver more than its solar charge limit or add to its output. Generator charging has a limit of its own. The model applies efficiency losses on discharge, and standby draw for as long as you have devices to run. A generator runs at the same times each day until its fuel hours run out, even if the battery is full.</p>
    <p>Solar follows a daylight curve and makes 80% of rated watts × peak sun hours. Set your nearest city, the month and any cloudy days in Settings. Only include <a href="https://www.energy.gov/cmei/systems/solar-and-resilience-basics" target="_blank" rel="noopener">solar equipped for backup</a>.</p>
    <h3>Read your timeline</h3>
    <p>Runtime ends at the first power gap. A plus sign means the whole period was covered. Downtime includes any period when demand exceeds supply. A recharge window is a stretch when stored energy increases, ignoring brief dips. Day numbers advance at midnight. Peak load adds up the full running power of everything that may be on at the same time.</p>
    <p>If there are gaps, Relay reruns the plan with one change at a time and lists the changes that would close them. These just cover the outage, so allow a margin.</p>
    <h3>Verify before relying on a plan</h3>
    <p>Presets are editable examples. Use a plug meter, equipment labels or manufacturer data for your devices. Starting power figures are typical and vary between motors. Check actual fuel use, wiring, charge limits and weather separately. Test your setup before an emergency.</p>
    <p class="notice warning">Use portable generators outdoors at least 20 feet from buildings, with exhaust directed away from openings. Use battery-backed carbon monoxide alarms. Never plug a generator into a wall outlet. Shut it down and let it cool before refueling.</p>
    <h3>References</h3>
    <p class="refs">
      <a href="https://www.cpsc.gov/s3fs-public/NSN-03-052026_HurricaneSafety_v3_0.pdf" target="_blank" rel="noopener">CPSC generator safety</a>
      <a href="https://www.cpsc.gov/s3fs-public/portgen.pdf" target="_blank" rel="noopener">Portable generator hazards</a>
      <a href="https://www.jackery.com/products/jackery-explorer-2000-v2-portable-power-station" target="_blank" rel="noopener">Jackery Explorer 2000 v2</a>
      <a href="https://starlink.com/support/article/18836c7e-2d97-6153-fe67-c18427bd0558" target="_blank" rel="noopener">Starlink power usage</a>
      <a ${links.mini}>Starlink Mini USB-C power requirements</a>
      <a href="https://starlink.com/support/article/a7fe6525-5356-a837-48e6-33df176cdbc5" target="_blank" rel="noopener">Starlink Mini average draw</a>
      <a href="https://us.ugreen.com/products/ugreen-nexode-power-bank-20000mah-130w" target="_blank" rel="noopener">UGREEN Nexode 130W specifications</a>
      <a href="https://service.anker.com/eu/product-description/a085g00000BdlzHAAR" target="_blank" rel="noopener">Anker Prime 200W specifications</a>
      <a href="https://ext.vt.edu/content/pubs_ext_vt_edu/en/2901/2901-9014/2901-9014.html" target="_blank" rel="noopener">Virginia Tech appliance energy guide</a>
      <a href="https://powerequipment.honda.com/generators/generator-wattage-estimation-guide" target="_blank" rel="noopener">Honda starting and running watts</a>
      <a href="https://docs.nlr.gov/docs/legosti/old/5607.pdf" target="_blank" rel="noopener">NREL peak sun hours by city</a>
      <a ${links.food}>CDC food safety after a power outage</a>
      <a ${links.medical}>FDA tips for medical devices</a>
    </p>
    <p class="fine">Plans stay in this browser on this device. Clearing browser data removes them. Use Offline copy to download a calculator with your current plan. It works in a browser without internet. Print plan makes a paper or PDF copy.</p>
  </div><div class="form-actions"><button class="btn primary" data-action="close">Got it</button></div>`,'wide')
}
function savePlan(){
  const existing=library.find(p=>p.id===plan.id),label=existing?'Update plan':'Save plan';
  openModal('Save plan',`<form id="saveForm">
    <div class="fields">
    ${nameInput('Plan name',plan.name||'','e.g. Three-day essentials',true)}
    <p class="assist span">Saved plans stay in this browser on this device. Use Offline copy below the device list to take the calculator with you.</p>
    ${existing?'<label class="checkline span"><input type="checkbox" id="saveCopy">Save as a new plan</label>':''}
    </div>${formActions(label)}
  </form>`);
  if(existing)$('#saveCopy').onchange=e=>$('#saveForm [type=submit]').textContent=e.target.checked?'Save copy':label;
  $('#saveForm').onsubmit=e=>{
    e.preventDefault();
    const next=structuredClone(plan);
    next.id=existing&&!$('#saveCopy').checked?plan.id:newId();
    next.name=e.target.elements.name.value.trim();
    next.saved=Date.now();
    library=[next,...library.filter(p=>p.id!==next.id)];
    plan=structuredClone(next);
    const saved=persist('saved',library);
    modal.close();render();
    notify(saved?'Plan saved on this device':'Storage unavailable. Saved for this session only.')
  }
}
function openLibrary(){
  openModal('Saved plans',`<div class="stored"><p class="assist">Plans saved in this browser. Opening one replaces your current draft.</p>
  ${library.length?library.map(p=>{
    const r=simulate(p);
    return `<div class="saved-row"><button data-action="load" data-id="${p.id}">
    <strong>${esc(p.name)}</strong>
    <span class="meta">${p.days*24} h outage · ${p.devices.filter(d=>d.enabled).length} devices · ${r.dailyWh?hours(r.runtime)+(r.gaps.length?'':'+'):'—'} runtime</span>
    <span class="saved-date">Saved ${new Date(p.saved).toLocaleDateString()}</span></button>
    <button aria-label="Delete ${esc(p.name)}" data-action="deleteSaved" data-id="${p.id}" class="icon-btn danger">${icon('trash-2')}</button></div>`
  }).join(''):empty('folder-open','No saved plans yet. Save a setup to compare it later.')}
  </div>
  <div class="form-actions"><button class="btn outline" data-action="reset">New plan</button><button class="btn primary" data-action="save">Save current plan</button></div>`,'wide')
}
function replacePlan(fresh,msg){
  let old=plan;
  plan=structuredClone(fresh);
  modal.close();render();window.scrollTo(0,0);
  notify(msg,()=>{plan=old;render()})
}
function confirmReset(){
  openModal('Reset planner',`<div class="guide"><p>Choose a new starting point to replace your current draft. Your saved plans will stay in this browser.</p>
    <button class="link test-link" data-action="previewTest">${icon('satellite-dish')}Starlink Mini test with a power bank</button></div>
    <div class="form-actions"><button class="btn outline" data-action="example">Load example</button><button class="btn primary" data-action="blank">Start empty</button></div>`)
}
function previewTest(){
  const trial=starlinkPlan(), r=simulate(trial);
  openModal('Starlink Mini test',`<div class="guide">
    <p>Run just the Mini from a fully charged <b>UGREEN Nexode 130W</b> (20,000 mAh, 72 Wh). Use USB-C1 with the Mini USB-C to barrel jack cable. USB-C2 delivers only 30 W.</p>
    <p class="estimate">Estimated at ${watts(r.avgW)} <b>${hours(r.runtime)}</b></p>
    <p>Adjust the draw and compare your measured runtime in the test plan. Opening it replaces your current draft. Saved plans stay in this browser.</p>
    </div><div class="form-actions"><button class="btn outline" data-action="close">Cancel</button><button class="btn primary" id="openTest">Open test plan</button></div>`);
  $('#openTest').onclick=()=>replacePlan(trial,'Starlink Mini test opened')
}
async function downloadPlan(btn){
  const snapshot=JSON.stringify({uid:newId(),plan}).replaceAll('<','\\u003c');
  btn.disabled=true;
  try{
    const template=portableTemplate||await fetch('./offline.html').then(response=>{
      if(!response.ok)throw new Error('Offline download failed');
      return response.text()
    });
    const marker=/<script type="application\/json" id="initialPlan">[\s\S]*?<\/script>/;
    if(!marker.test(template))throw new Error('Missing plan data');
    const file=template.replace(marker,()=>'<script type="application/json" id="initialPlan">'+snapshot+'<\/script>');
    const url=URL.createObjectURL(new Blob([file],{type:'text/html;charset=utf-8'}));
    const a=document.createElement('a');
    a.href=url;
    a.download='Relay - '+(plan.name||'Outage planner').replace(/[^a-z0-9 _.-]/gi,'_')+'.html';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    notify('Open the downloaded HTML file in a browser to use this plan offline.')
  }catch{
    notify('Couldn’t download this copy. Try again online or print your plan.')
  }finally{btn.disabled=false}
}
let opener=null;
function hideMenu(){
  pop.hidden=true;
  if(opener)opener.setAttribute('aria-expanded','false');
  opener=null;
}
function showMore(btn){
  if(opener===btn){hideMenu();return}
  hideMenu(); opener=btn;
  btn.setAttribute('aria-expanded','true');
  pop.innerHTML=`<button data-action="editMenu">${icon('pencil',16)}Edit</button>${current.kind==='devices'?`<button data-action="essential">${icon('star',16)}${current.item.essential?'Not essential':'Mark essential'}</button>`:''}<button data-action="copy">${icon('copy',16)}Duplicate</button><button data-action="remove" class="danger">${icon('trash-2',16)}Remove</button>`;
  pop.hidden=false;
  const b=btn.getBoundingClientRect();
  pop.style.left=(b.right-pop.offsetWidth)+'px';
  pop.style.top=(b.bottom+pop.offsetHeight+10>innerHeight?b.top-pop.offsetHeight-4:b.bottom+4)+'px';
  pop.firstElementChild.focus({preventScroll:true})
}
function remove(){
  const {kind,item}=current;
  const position=plan[kind].indexOf(item);
  if(position<0)return;
  plan[kind].splice(position,1);render();
  notify(item.name+' removed',()=>{plan[kind].splice(position,0,item);render()})
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&opener){opener.focus();hideMenu()}
});
document.addEventListener('focusin',e=>{
  if(opener&&!pop.contains(e.target)&&e.target!==opener)hideMenu()
});
window.addEventListener('scroll',hideMenu,{passive:true});
window.addEventListener('resize',hideMenu);
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-action]'),action=b?.dataset.action;
  if(action!=='more')hideMenu();
  if(!b)return;
  const row=b.closest('[data-list]');
  if(row){
    const kind=row.dataset.list;
    current={kind,item:plan[kind].find(d=>d.id===row.dataset.id)};
  }
  switch(action){
    case 'planner':window.scrollTo({top:0,behavior:'smooth'});break;
    case 'close':modal.close();break;
    case 'undo':$('#toast').hidden=true;undoAction?.();undoAction=null;break;
    case 'help':case 'sunInfo':case 'runtimeInfo':help(action);break;
    case 'timeline':$('#timelineTitle').focus({preventScroll:true});$('#timeline').scrollIntoView({behavior:'smooth',block:'start'});break;
    case 'addDevice':picker('devices');break;
    case 'addSource':picker('sources');break;
    case 'previewTest':previewTest();break;
    case 'editDraw':editor('devices',outlook.test.mini);break;
    case 'setDraw':
      outlook.test.mini.watts=+b.dataset.watts;
      render();$('#bankTest [aria-pressed=true]').focus({preventScroll:true});break;
    case 'category':
      activeCategory=b.dataset.cat;
      document.querySelectorAll('.tabs button').forEach(t=>t.setAttribute('aria-pressed',t===b));
      search();break;
    case 'choose':editor(picking,(picking==='devices'?devices:equipment)[+b.dataset.index]);break;
    case 'custom':{
      const source=equipment.find(s=>types[s.type]===activeCategory&&!s.port)||equipment[0];
      editor(picking,picking==='devices'?{watts:50,hours:4,qty:1,start:null,icon:'plug',color:'blue',enabled:true}:{...source,name:''},true);break
    }
    case 'more':showMore(b);break;
    case 'editMenu':case 'edit':editor(current.kind,current.item);break;
    case 'toggle':{
      current.item.enabled=!current.item.enabled;
      const focus='[data-id="'+current.item.id+'"] .switch';
      render();$(focus)?.focus({preventScroll:true});break
    }
    case 'essential':
      current.item.essential=!current.item.essential;
      render();$('[data-id="'+current.item.id+'"] .dots')?.focus({preventScroll:true});break;
    case 'deleteEdit':modal.close();remove();break;
    case 'remove':remove();break;
    case 'copy':{
      const {kind,item}=current;
      plan[kind].splice(plan[kind].indexOf(item)+1,0,{...item,id:newId()});
      render();notify(item.name+' duplicated');break
    }
    case 'sunLess':case 'sunMore':
      plan.sun=Math.max(0,Math.min(8,Math.round((plan.sun+(action==='sunMore'?.5:-.5))*10)/10));
      render();$('[data-action="'+action+'"]')?.focus({preventScroll:true});break;
    case 'settings':settings();break;
    case 'save':savePlan();break;
    case 'library':openLibrary();break;
    case 'load':replacePlan(library.find(p=>p.id===b.dataset.id),'Saved plan opened');break;
    case 'deleteSaved':{
      const id=b.dataset.id;
      openModal('Delete saved plan?',`<div class="guide"><p>Remove “${esc(library.find(p=>p.id===id).name)}” from your saved plans? Your current draft will stay open.</p></div><div class="form-actions"><button class="btn outline" data-action="library">Cancel</button><button class="btn red" id="confirmDelete">Delete plan</button></div>`);
      $('#confirmDelete').onclick=()=>{library=library.filter(p=>p.id!==id);persist('saved',library);openLibrary()};break
    }
    case 'reset':confirmReset();break;
    case 'example':case 'blank':replacePlan(examplePlan(action==='blank'),'Planner reset');break;
    case 'download':downloadPlan(b);break;
    case 'print':window.print();break;
  }
});
document.addEventListener('change',e=>{
  if(!e.target.dataset.hours)return;
  const id=e.target.dataset.hours;
  const d=plan.devices.find(d=>d.id===id);
  if(e.target.value==='custom'){
    e.target.value=String(d.hours);editor('devices',d);
    const hours=$('#itemForm [name=hours]');hours.focus();hours.select()
  }else{
    d.hours=+e.target.value;
    render();$('[data-hours="'+id+'"]')?.focus({preventScroll:true})
  }
});
document.querySelectorAll('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i));
$('#days').innerHTML=options(dayOptions,plan.days);
$('#days').onchange=e=>{plan.days=+e.target.value;render()};
$('.brand').onclick=e=>{e.preventDefault();window.scrollTo({top:0,behavior:'smooth'})};
render();
if(draft&&!(draft.v>=3)&&(result.clippedWh||!(draft.v>=2)&&result.standbyW))notify('Relay now counts battery standby draw and solar limits, so runtimes may be shorter than before.');
