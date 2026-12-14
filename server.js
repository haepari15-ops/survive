const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 10000);
const ROOT = __dirname;
const files = { '/': ['index.html','text/html; charset=utf-8'], '/style.css':['style.css','text/css; charset=utf-8'], '/game.js':['game.js','text/javascript; charset=utf-8'] };
const rooms = new Map();
const queue = [];
const sessions = new Map();
const GEN = [{x:-47,z:-32},{x:39,z:-51},{x:-21,z:34},{x:54,z:25},{x:7,z:-5}];
const EXITS = [{x:-74,z:7},{x:72,z:-7}];
const LOCKERS = Array.from({length:18},(_,i)=>{const a=i*2.399, r=19+(i%5)*10; return {x:Math.cos(a)*r,z:Math.sin(a)*r};});
const HOOKS = [{x:-58,z:-45},{x:56,z:-38},{x:13,z:58}];
const WEAPONS = [{x:-32,z:8,name:'flare',stun:3.5},{x:30,z:5,name:'hatchet',stun:4},{x:-5,z:-44,name:'flash',stun:5},{x:48,z:45,name:'beartrap',stun:4.5}];
const stamp=()=>Date.now();
function freshRoom(){return {id:crypto.randomBytes(3).toString('hex'),players:[],born:stamp(),started:false,over:false,generators:[false,false,false,false,false],hooked:{},stunUntil:0,lockers:{},weapons:WEAPONS.map((w,i)=>({...w,id:i,taken:false})),noise:{x:0,z:0,t:0},survivorsWon:false};}
function dist(a,b){return Math.hypot(a.x-b.x,a.z-b.z);}
function playerByToken(room,token){return room?.players.find(p=>p.token===token);}
function cleanPlayer(p){return {id:p.id,name:p.name,role:p.role,x:p.x,z:p.z,alive:p.alive,hooked:p.hooked||false,hookedAt:p.hookedAt||0,hookCount:p.hookCount||0,hidden:p.hidden||false,weapon:p.weapon||null,stunnedUntil:p.stunnedUntil||0};}
function state(room,p){
  const now=stamp();
  for(const q of room.players){if(q.hooked&&now-(q.hookedAt||now)>=120000){q.alive=false;q.hooked=false;}}
  if(room.started&&!room.over&&now-room.startedAt>=300000){room.over=true;room.survivorsWon=room.generators.every(Boolean)&&room.players.some(q=>q.role==='survivor'&&q.alive);}
  if(room.started&&!room.over&&room.generators.every(Boolean)&&room.players.some(q=>q.role==='survivor'&&q.alive&&EXITS.some(e=>dist(q,e)<4))){room.over=true;room.survivorsWon=true;}
  return {roomId:room.id,started:room.started,phase:room.over?'over':'playing',elapsed:room.started?Math.max(0,now-room.startedAt):0,players:room.players.map(cleanPlayer),you:cleanPlayer(p),generators:room.generators,genSites:GEN,exits:EXITS,lockers:LOCKERS,hooks:HOOKS,weapons:room.weapons,noise:room.noise,hunterRelease:35000,roundDuration:300000,stunUntil:room.stunUntil,over:room.over,survivorsWon:room.survivorsWon};
}
function json(res,status,obj){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','access-control-allow-origin':'*'});res.end(JSON.stringify(obj));}
function body(req){return new Promise((resolve,reject)=>{let b='';req.on('data',c=>{b+=c;if(b.length>16000)reject(Error('body too large'));});req.on('end',()=>{try{resolve(JSON.parse(b||'{}'));}catch{reject(Error('invalid JSON'));}});});}
function start(room){if(room.started)return;room.started=true;room.startedAt=stamp();if(room.players.length===1)room.players[0].role='survivor';else{const hunter=Math.floor(Math.random()*room.players.length);room.players.forEach((p,i)=>p.role=i===hunter?'hunter':'survivor');}}
function match(name){let room=queue.find(r=>r.players.length<4&&!r.started);
 if(!room){room=freshRoom();rooms.set(room.id,room);queue.push(room);}
 const token=crypto.randomBytes(18).toString('hex');const p={id:crypto.randomBytes(3).toString('hex'),token,name:(String(name||'생존자').slice(0,16)),role:'survivor',x:(Math.random()-.5)*9,z:(Math.random()-.5)*9,alive:true,hooked:false,hookCount:0,hidden:false,weapon:null,stamina:100};room.players.push(p);
 if(room.players.length===4)start(room);
 sessions.set(token,room);
 return {token,roomId:room.id,waiting:!room.started,state:state(room,p)};
}
async function handle(req,res){const u=new URL(req.url,`http://${req.headers.host||'localhost'}`), p=u.pathname;
 if(req.method==='GET'&&p==='/api/health')return json(res,200,{ok:true,rooms:rooms.size});
 if(req.method==='OPTIONS'){res.writeHead(204,{'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type,x-session'});return res.end();}
 if(req.method==='GET'&&files[p]){const [file,type]=files[p];try{const data=fs.readFileSync(path.join(ROOT,file));res.writeHead(200,{'content-type':type,'cache-control':'no-cache'});return res.end(data);}catch{return json(res,404,{error:'Not found'});}}
 if(req.method==='POST'&&p==='/api/match'){try{const b=await body(req);return json(res,200,match(b.name));}catch{return json(res,400,{error:'bad request'});}}
 const token=req.headers['x-session'];const room=sessions.get(token);const you=playerByToken(room,token);
 if(!room||!you)return json(res,401,{error:'Session expired'});
 if(req.method==='GET'&&p==='/api/state'){if(!room.started&&stamp()-room.born>9000)start(room);return json(res,200,state(room,you));}
 if(req.method==='POST'&&p==='/api/update'){
   try{const b=await body(req);const canMove=you.role!=='hunter'||!room.started||stamp()-room.startedAt>=35000;if(canMove){you.x=Math.max(-80,Math.min(80,Number(b.x)||0));you.z=Math.max(-80,Math.min(80,Number(b.z)||0));}you.hidden=!!b.hidden;if(!you.hidden&&b.running)room.noise={x:you.x,z:you.z,t:stamp()};
     if(!room.started&&stamp()-room.born>9000)start(room);
     return json(res,200,state(room,you));}catch{return json(res,400,{error:'bad request'});}}
 if(req.method==='POST'&&p==='/api/action'){
  try{const b=await body(req), now=stamp(), kind=b.kind;let message='';
   if(!room.started)return json(res,409,{error:'라운드 시작을 기다리는 중입니다.'});
   if(you.role==='hunter'&&now-room.startedAt<35000&&kind!=='move')return json(res,403,{error:'출발까지 대기하세요.'});
   if(!you.alive||you.hooked)return json(res,403,{error:'현재 행동할 수 없습니다.'});
   if(kind==='generator'&&you.role==='survivor'){
    const i=Number(b.id), site=GEN[i];if(!site||dist(you,site)>4)return json(res,403,{error:'발전기 가까이에서 사용하세요.'});
    room.generators[i]=true;message='발전기 가동 완료';
   }else if(kind==='hide'&&you.role==='survivor'){
    const i=Number(b.id), site=LOCKERS[i];if(!site||dist(you,site)>3)return json(res,403,{error:'캐비닛 가까이에서 사용하세요.'});you.hidden=true;message='캐비닛에 숨었습니다';
   }else if(kind==='unhide'){you.hidden=false;message='캐비닛에서 나왔습니다';
   }else if(kind==='openLocker'&&you.role==='hunter'){
    const i=Number(b.id), site=LOCKERS[i];if(!site||dist(you,site)>3)return json(res,403,{error:'캐비닛 가까이에서 사용하세요.'});if(room.players.filter(q=>q.hooked&&q.alive).length>=3)return json(res,403,{error:'거치대 세 곳이 모두 사용 중입니다.'});const target=room.players.find(q=>q.hidden&&dist(q,site)<3);if(target){target.hidden=false;target.hooked=true;target.hookedAt=now;target.hookCount++;const nearestHook=HOOKS.reduce((best,h)=>dist(target,h)<dist(target,best)?h:best,HOOKS[0]);target.x=nearestHook.x;target.z=nearestHook.z;message='캐비닛에서 생존자를 찾아냈습니다';}else message='캐비닛이 비어 있습니다';
   }else if(kind==='hook'&&you.role==='hunter'){
    if(now<room.stunUntil)return json(res,403,{error:'기절 상태입니다.'});if(room.players.filter(q=>q.hooked&&q.alive).length>=3)return json(res,403,{error:'거치대 세 곳이 모두 사용 중입니다.'});const target=room.players.find(q=>q.role==='survivor'&&q.alive&&!q.hooked&&!q.hidden&&dist(you,q)<4);if(!target)return json(res,403,{error:'붙잡을 생존자가 없습니다.'});target.hooked=true;target.hookedAt=now;target.hookCount++;const nearestHook=HOOKS.reduce((best,h)=>dist(target,h)<dist(target,best)?h:best,HOOKS[0]);target.x=nearestHook.x;target.z=nearestHook.z;if(target.hookCount>=2){target.alive=false;target.hooked=false;}message=target.alive?'거치대에 생존자를 걸었습니다':'생존자를 처치했습니다';
   }else if(kind==='rescue'&&you.role==='survivor'){
    const target=room.players.find(q=>q.id!==you.id&&q.role==='survivor'&&q.alive&&q.hooked&&dist(you,q)<6);if(!target)return json(res,403,{error:'구조할 팀원이 가까이 없습니다.'});if(Number(b.score)<0.76)return json(res,403,{error:'타이밍이 맞지 않았습니다. 다시 시도하세요.'});target.hooked=false;target.hookedAt=0;message='팀원을 구출했습니다';
   }else if(kind==='weapon'&&you.role==='survivor'){
    const w=room.weapons.find(q=>q.id===Number(b.id)&&!q.taken);if(!w||dist(you,w)>3)return json(res,403,{error:'무기 가까이에서 사용하세요.'});w.taken=true;you.weapon=w.name;message='무기를 주웠습니다';
   }else if(kind==='attack'&&you.role==='survivor'){
    if(!you.weapon)return json(res,403,{error:'먼저 무기를 주우세요.'});const h=room.players.find(q=>q.role==='hunter'&&q.alive&&dist(you,q)<6);if(!h)return json(res,403,{error:'술래가 사정거리 안에 없습니다.'});const w=room.weapons.find(q=>q.name===you.weapon);room.stunUntil=now+(w?.stun||4)*1000;h.stunnedUntil=room.stunUntil;you.weapon=null;message=`술래 기절 · ${w?.stun||4}초`;
   }else if(kind==='escape'&&you.role==='survivor'){
    const site=EXITS[Number(b.id)];if(!site||dist(you,site)>4)return json(res,403,{error:'탈출구 근처로 이동하세요.'});if(!room.generators.every(Boolean))return json(res,403,{error:'다섯 발전기를 먼저 켜세요.'});you.alive=false;room.over=true;room.survivorsWon=true;message='숲을 탈출했습니다';
   }else return json(res,400,{error:'알 수 없는 행동입니다'});
   if(message){room.lastMessage={text:message,t:now,player:you.name};room.lastMessageFor=you.id;}
   return json(res,200,{...state(room,you),message});
  }catch{return json(res,400,{error:'bad request'});}
 }
 return json(res,404,{error:'Not found'});
}
const server=http.createServer((req,res)=>handle(req,res).catch(()=>json(res,500,{error:'server error'})));
server.listen(PORT,'0.0.0.0',()=>console.log(`MOONFALL listening on ${PORT}`));
