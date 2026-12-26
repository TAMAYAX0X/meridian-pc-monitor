'use strict';
const showcase=document.body.dataset.mode==='demo';
const mon=window.monitor;
const signals={status:showcase?'demo':'idle',phase:'',last:-Infinity,hardware:[],frames:[],time:0,date:'',road:0,speed:0,turn:0,
 lastHeading:null,lastRoad:0,latest:null};
function localClock(){
 const date=new Date();
 signals.time=date.getHours()*3600+date.getMinutes()*60+date.getSeconds()+date.getMilliseconds()/1000;
 signals.date=['SUN','MON','TUE','WED','THU','FRI','SAT'][date.getDay()]+'   /   '+pad(date.getDate())+' '+
 ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][date.getMonth()]
}
function sampleHardware(s,sec=performance.now()/1000){
 if(!s)return;
 const entry={sec,values:[s.cpuLoadPct,s.gpuLoadPct,finite(s.mem)?s.mem*100:null],gpuTemp:s.gpuTempC,cpuTemp:s.cpuTempC,cpuPower:s.cpuPowerW,gpuPower:s.gpuPowerW,memUsed:s.memUsedGB,memTotal:s.memTotalGB};
 const a=signals.hardware;
 // Keep the timestamp of the last accepted point. Replacing it on each
 // 250 ms update would keep postponing the next 450 ms slot indefinitely.
 if(a.length&&sec<a.at(-1).sec-.001)a.length=0;
 if(a.length&&sec-a.at(-1).sec<.45-1e-6)return;
 a.push(entry);
 while(a.length>80)a.shift()
}
function hardwareValue(index,t){
 if(showcase)t=performance.now()/1000-signals.demoLocal+t;
 return hardwareField(index,t)
}
function hardwareField(index,t){
 const a=signals.hardware;
 if(!a.length)return null;
 for(let i=a.length-1;i>=0;i--){
  const e=a[i];if(e.sec>t)continue;
  const field=z=>typeof index==='number'?z.values[index]:z[index];
  const v=field(e),n=a[i+1],age=t-e.sec;
  if(!finite(v)||age>4.5)return null;
  if(!n||!finite(field(n)))return v;
  if(n.sec-e.sec>2.5)return age<=1.25?v:null;
  return mix(v,field(n),ease(cl(age/max(.001,n.sec-e.sec))))
 }
 return null
}
function trace(index,t,x,y,w,h){
 // 32 seconds on screen. Empty history and unavailable sensors have no curve.
 const a=signals.hardware;let prev;
 ln(x,y,x+w,y,HAIR,1.2);
 if(!a.length)return;
 for(let i=0;i<=136;i++){
  const u=i/136,v=hardwareValue(index,t-32*(1-u));
  if(!finite(v)){prev=null;continue}
  const pt=[x+w*u,y-cl(v/100)*h];
  if(i%2===0)ln(pt[0],y,pt[0],pt[1],color(themeColor('#252B2F','#E3E8EE'),themeColor('#707A7E','#9CA6AF'),.25*u+.46*v/100),2.35);
  if(prev)ln(...prev,...pt,METAL,2.35,'round');
  if(i===136)dot(...pt,4.6,SIGNAL);
  prev=pt
 }
}
