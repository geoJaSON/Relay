// Typical values to start a plan. Replace these with measured loads. Starting watts are the
// brief total a motor needs to spin up. Essentials stay on when a plan has to cut back.
const devices = [
  // name, W, hours per day, start (null spreads use evenly), icon, color, group, extras
  ['Refrigerator',150,8,null,'refrigerator','blue','Kitchen',{surge:1200,essential:true}],
  ['Wi-Fi router',10,24,null,'wifi','violet','Electronics'],
  ['Laptop',45,6,9,'laptop','teal','Electronics',{usb:true}],
  ['LED bulb',9,5,18,'lightbulb','gold','Lighting'],
  ['Phone charger',12,2,20,'smartphone','rose','Electronics',{essential:true,usb:true}],
  ['Starlink Standard',85,24,null,'satellite-dish','blue','Electronics'],
  ['Starlink Mini',30,24,null,'satellite-dish','blue','Electronics',{model:'starlink-mini',usb:true,usbMin:100}],
  ['Desktop computer',100,8,9,'pc-case','teal','Electronics'],
  ['Monitor',42,8,9,'monitor','teal','Electronics'],
  ['TV',100,4,18,'tv','violet','Electronics'],
  ['Cable modem',12,24,null,'router','violet','Electronics'],
  ['Gaming console',150,2,18,'gamepad-2','violet','Electronics'],
  ['Tablet charger',18,2,17,'tablet','rose','Electronics',{usb:true}],
  ['Security camera',8,24,null,'cctv','blue','Electronics'],
  ['Radio',8,4,9,'radio','blue','Electronics'],
  ['Chest freezer',120,8,null,'snowflake','blue','Kitchen',{surge:1200,essential:true}],
  ['Mini fridge',65,8,null,'refrigerator','blue','Kitchen',{surge:500,essential:true}],
  ['Microwave',1200,.25,12,'microwave','rose','Kitchen'],
  ['Coffee maker',900,.25,7,'coffee','gold','Kitchen'],
  ['Electric kettle',1500,.1,7,'cooking-pot','gold','Kitchen'],
  ['Induction cooktop',1500,.5,18,'cooking-pot','rose','Kitchen'],
  ['Slow cooker',200,5,11,'cooking-pot','rose','Kitchen'],
  ['CPAP machine',55,8,22,'moon','rose','Medical',{essential:true}],
  ['Oxygen concentrator',350,24,null,'activity','rose','Medical',{essential:true}],
  ['Table lamp',12,5,18,'lamp','gold','Lighting'],
  ['LED lantern',5,6,18,'flashlight','gold','Lighting'],
  ['Box fan',60,8,12,'fan','blue','Climate'],
  ['Window AC',900,6,12,'air-vent','blue','Climate',{surge:2200}],
  ['Furnace blower',500,6,null,'wind','teal','Climate',{surge:1000,essential:true}],
  ['Space heater',1500,3,20,'heater','rose','Climate'],
  ['Dehumidifier',350,6,11,'droplet','teal','Climate',{surge:800}],
  ['Sump pump',800,1,null,'waves','teal','Other',{surge:1300,essential:true}],
  ['Well pump',1000,1,null,'droplet','teal','Other',{surge:2100,essential:true}],
  ['Washing machine',500,1,11,'washing-machine','blue','Other',{surge:1500}],
  ['Aquarium pump',20,24,null,'fish','blue','Other'],
  ['Tool charger',80,1,12,'drill','gold','Other'],
].map(([name,watts,hours,start,icon,color,category,extras])=>({name,watts,hours,start,icon,color,category,qty:1,essential:false,enabled:true,...extras}));
// Batteries: input is the solar charge limit, acInput the limit from a generator, and standby
// the draw with AC switched on. The Jackery's surge, standby and AC values are test results.
// Solar: plug means the panels connect to a battery. Otherwise they are wired to the home.
// Use the available output on one USB-C port, and cell voltage at the advertised mAh.
const nexode={type:'powerbank',name:'UGREEN Nexode 130W',mah:20000,volts:3.6,watts:100,charge:100,port:'USB-C1'};
const equipment = [
  {type:'battery',name:'Jackery Explorer 2000 v2',wh:2042,watts:2200,surge:3100,charge:100,input:400,acInput:800,standby:17},
  {type:'solar',name:'Solar panels',watts:400,plug:true},
  {type:'generator',name:'Inverter generator',watts:1800,surge:2200,fuel:8,start:18,hours:2},
  nexode,
  {type:'powerbank',name:'Anker Prime 200W (A1336)',mah:20000,volts:3.6,watts:100,charge:100,port:'USB-C1 or USB-C2'},
  {type:'powerbank',name:'USB-C power bank',mah:10000,volts:3.7,watts:30,charge:100},
  {type:'battery',name:'Small power station',wh:500,watts:500,surge:1000,charge:100,input:200,acInput:300,standby:10},
  {type:'battery',name:'Portable power station',wh:1000,watts:1200,surge:2400,charge:100,input:400,acInput:800,standby:15},
  {type:'battery',name:'Large power station',wh:4000,watts:3600,surge:7200,charge:100,input:1200,acInput:1800,standby:25},
  {type:'battery',name:'Home battery',wh:13500,watts:5000,surge:7000,charge:100,input:3000,acInput:3000,standby:30},
  {type:'solar',name:'Portable solar panel',watts:100,plug:true},
  {type:'solar',name:'Rooftop solar array',watts:4000,plug:false},
  {type:'generator',name:'Small generator',watts:900,surge:1000,fuel:6,start:18,hours:2},
  {type:'generator',name:'Large generator',watts:5500,surge:6900,fuel:12,start:18,hours:4}
].map(s=>({...s,enabled:true}));
const newId=()=>Math.random().toString(36).slice(2,12);
function examplePlan(blank=false) {
  return {
    v:4, days:3, start:18, sun:4, cloudy:0, efficiency:85,
    devices: blank?[]:devices.slice(0,5).map((d,i)=>({...d,id:newId(),qty:[1,1,1,4,2][i]})),
    sources: blank?[]:equipment.slice(0,3).map((s,i)=>({...s,id:newId(),enabled:i!==2}))
  }
}
function starlinkPlan(){
  return {...examplePlan(true),name:'Starlink Mini test',days:1,
    devices:[{...devices.find(d=>d.name==='Starlink Mini'),id:newId()}],
    sources:[{...nexode,id:newId(),enabled:true}]}
}
// Bring saved plans up to date by filling in fields that older versions lacked. Every value the
// user could set stays as it was.
const like=(list,item)=>list.find(p=>p.name===item.name&&p.type===item.type);
function upgradePlan(plan) {
  if(plan.v>=4)return plan;
  if(!(plan.v>=3))plan=addSolarConnection(plan);
  return {...plan,v:4,devices:plan.devices.map(d=>{
    const preset=like(devices,d);
    return preset?.usb?{usb:true,usbMin:preset.usbMin,model:preset.model,...d}:d
  })}
}
function addSolarConnection(plan) {
  if(!(plan.v>=2))plan=addStandby(plan);
  // Version 3 asks how solar connects. Unless the name says otherwise, assume that panels plug
  // into the plan's battery, since that is the more cautious result.
  const battery=plan.sources.some(s=>s.type==='battery');
  return {...plan, v:3, sources: plan.sources.map(s=>s.type!=='solar'?s
    :{plug:like(equipment,s)?.plug??(battery&&!/roof|home|house/i.test(s.name)),...s})}
}
// Version 2 added standby draw, starting watts, a generator charge limit and essentials.
function addStandby(plan) {
  return {...plan, cloudy:0,
    devices: plan.devices.map(d=>{
      const preset=like(devices,d);
      return {essential:!!preset?.essential,...(preset?.surge&&d.watts===preset.watts?{surge:preset.surge}:{}),...d}
    }),
    sources: plan.sources.map(s=>{
      const preset=like(equipment,s), same=preset?.watts===s.watts;
      const added=same&&preset.surge?{surge:preset.surge}:{};
      if(s.type==='battery')Object.assign(added,{standby:same?preset.standby:15,acInput:same&&s.input===preset.input?preset.acInput:s.input});
      return {...added,...s}
    })
  }
}
