'use strict';
const express = require('express');
const helmet = require('helmet');
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Pool } = require('pg');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const PORT = Number(process.env.PORT || 10000);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const ROBLOX_API_SECRET = process.env.ROBLOX_API_SECRET || '';
const DB_URL = process.env.DATABASE_URL || '';
const RECORD_INTERVAL_SECONDS = Math.max(1, Number(process.env.RECORD_INTERVAL_SECONDS || 1));
const pool = DB_URL ? new Pool({ connectionString: DB_URL, ssl: DB_URL.includes('localhost') ? false : { rejectUnauthorized: false }, max: 5 }) : null;
const livePlayers = new Map();
const eventsMemory = [];
const framesMemory = [];
const tickets = new Map();
let dbReady = false;

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static('public'));
const bangkokDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const isoNow = () => new Date().toISOString();
const safeEqual = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false; const x=Buffer.from(a), y=Buffer.from(b); return x.length===y.length && crypto.timingSafeEqual(x,y); };
const admin = (req,res,next) => { const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,''); if (!safeEqual(token, ADMIN_TOKEN)) return res.status(401).json({error:'Unauthorized'}); next(); };
const roblox = (req,res,next) => { const secret=req.headers['x-roblox-secret']; if (!safeEqual(secret, ROBLOX_API_SECRET)) return res.status(401).json({error:'Unauthorized'}); next(); };
function broadcast(type, data) { const msg=JSON.stringify({type,data}); for (const ws of wss.clients) if(ws.readyState===1) ws.send(msg); }
async function initDb() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS cctv_frames (id BIGSERIAL PRIMARY KEY, day_key DATE NOT NULL, recorded_at TIMESTAMPTZ NOT NULL, players JSONB NOT NULL)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cctv_frames_day_time_idx ON cctv_frames(day_key, recorded_at)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cctv_events (id BIGSERIAL PRIMARY KEY, day_key DATE NOT NULL, recorded_at TIMESTAMPTZ NOT NULL, event_type TEXT NOT NULL, payload JSONB NOT NULL)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cctv_events_day_time_idx ON cctv_events(day_key, recorded_at)`);
  dbReady=true;
}
async function saveFrame(players) {
  const row={ recordedAt: isoNow(), players };
  if (pool && dbReady) await pool.query('INSERT INTO cctv_frames(day_key,recorded_at,players) VALUES($1,$2,$3)',[bangkokDay(),row.recordedAt,JSON.stringify(players)]);
  else { framesMemory.push(row); if(framesMemory.length>86400) framesMemory.shift(); }
}
async function saveEvent(type,payload) {
  const row={id:crypto.randomUUID(), recordedAt:isoNow(), type, ...payload};
  if(pool && dbReady) await pool.query('INSERT INTO cctv_events(day_key,recorded_at,event_type,payload) VALUES($1,$2,$3,$4)',[bangkokDay(),row.recordedAt,type,JSON.stringify(payload)]);
  else { eventsMemory.push(row); if(eventsMemory.length>5000) eventsMemory.shift(); }
  broadcast('event',row);
}
app.get('/api/health',(req,res)=>res.json({ok:true,service:'DUCK CITY CCTV',database:dbReady?'connected':(pool?'connecting':'memory-only'),time:isoNow(),bangkokDay:bangkokDay()}));
app.post('/api/roblox/positions',roblox,async(req,res)=>{
  try {
    const input=Array.isArray(req.body.players)?req.body.players:[];
    const now=Date.now(); const normalized=[];
    for(const p of input.slice(0,150)) {
      if(!p || p.userId==null) continue;
      const player={userId:String(p.userId),name:String(p.name||'Player').slice(0,40),displayName:String(p.displayName||p.name||'Player').slice(0,40),x:Number(p.x)||0,y:Number(p.y)||0,z:Number(p.z)||0,rx:Number(p.rx)||0,ry:Number(p.ry)||0,rz:Number(p.rz)||0,vx:Number(p.vx)||0,vy:Number(p.vy)||0,vz:Number(p.vz)||0,speed:Math.max(0,Number(p.speed)||0),health:Math.max(0,Number(p.health)||0),maxHealth:Math.max(1,Number(p.maxHealth)||100),team:String(p.team||'—').slice(0,32),ping:Number(p.ping)||0,serverId:String(p.serverId||'Roblox').slice(0,48),updatedAt:now};
      livePlayers.set(player.userId,player); normalized.push(player);
    }
    for(const [id,p] of livePlayers) if(now-p.updatedAt>15000) livePlayers.delete(id);
    await saveFrame([...livePlayers.values()].map(({updatedAt,...p})=>p));
    broadcast('snapshot',{players:[...livePlayers.values()],serverTime:isoNow(),day:bangkokDay()});
    res.json({ok:true,received:normalized.length,online:livePlayers.size});
  } catch(e) { console.error(e); res.status(500).json({error:'Could not save snapshot'}); }
});
app.post('/api/roblox/event',roblox,async(req,res)=>{
  try { const b=req.body||{}; const allowed=['COMBAT_HIT','PLAYER_LEFT','PLAYER_JOINED','FLAG']; const type=allowed.includes(b.type)?b.type:'FLAG'; await saveEvent(type,{attackerId:String(b.attackerId||''),attackerName:String(b.attackerName||''),targetId:String(b.targetId||''),targetName:String(b.targetName||''),distance:Number(b.distance)||0,damage:Number(b.damage)||0,detail:String(b.detail||'').slice(0,180),serverId:String(b.serverId||'Roblox')}); res.json({ok:true}); }
  catch(e){console.error(e);res.status(500).json({error:'Could not save event'});}
});
app.post('/api/live/ticket',admin,(req,res)=>{ const ticket=crypto.randomBytes(24).toString('hex'); tickets.set(ticket,Date.now()+30000); res.json({ticket}); });
app.get('/api/live/state',admin,(req,res)=>res.json({players:[...livePlayers.values()],day:bangkokDay(),database:dbReady?'connected':(pool?'connecting':'memory-only')}));
app.get('/api/replay',admin,async(req,res)=>{
  try {
    const day=req.query.day||bangkokDay();
    if(day!==bangkokDay()) return res.status(400).json({error:'Only the current Bangkok day is retained'});
    const from=req.query.from?new Date(req.query.from):new Date(Date.now()-60*60*1000);
    const to=req.query.to?new Date(req.query.to):new Date();
    const userId=req.query.userId?String(req.query.userId):'';
    if(!Number.isFinite(from.getTime())||!Number.isFinite(to.getTime())||to-from>24*60*60*1000) return res.status(400).json({error:'Invalid replay range (maximum 24 hours)'});
    let rows=[];
    if(pool&&dbReady){ const q=await pool.query('SELECT recorded_at,players FROM cctv_frames WHERE day_key=$1 AND recorded_at BETWEEN $2 AND $3 ORDER BY recorded_at ASC LIMIT 90000',[day,from,to]); rows=q.rows.map(r=>({recordedAt:r.recorded_at,players:r.players})); }
    else rows=framesMemory.filter(f=>new Date(f.recordedAt)>=from&&new Date(f.recordedAt)<=to);
    const frames=rows.map(f=>({recordedAt:new Date(f.recordedAt).toISOString(),players:userId?(f.players||[]).filter(p=>String(p.userId)===userId):(f.players||[])})).filter(f=>!userId||f.players.length);
    let events=[];
    if(pool&&dbReady){const q=await pool.query('SELECT id,recorded_at,event_type,payload FROM cctv_events WHERE day_key=$1 AND recorded_at BETWEEN $2 AND $3 ORDER BY recorded_at ASC',[day,from,to]);events=q.rows.map(r=>({id:r.id,recordedAt:r.recorded_at,type:r.event_type,...r.payload}));}
    else events=eventsMemory.filter(e=>new Date(e.recordedAt)>=from&&new Date(e.recordedAt)<=to);
    res.json({day,frames,events,storage:dbReady?'postgres':'memory'});
  }catch(e){console.error(e);res.status(500).json({error:'Replay query failed'});}
});
app.get('/api/events',admin,async(req,res)=>{try{let events;if(pool&&dbReady){const q=await pool.query('SELECT id,recorded_at,event_type,payload FROM cctv_events WHERE day_key=$1 ORDER BY recorded_at DESC LIMIT 100',[bangkokDay()]);events=q.rows.map(r=>({id:r.id,recordedAt:r.recorded_at,type:r.event_type,...r.payload}));}else events=eventsMemory.slice(-100).reverse();res.json({events,day:bangkokDay()});}catch(e){res.status(500).json({error:'Events unavailable'});}});
server.on('upgrade',(req,socket,head)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname!=='/ws')throw Error();const t=url.searchParams.get('ticket');const expiry=tickets.get(t);if(!expiry||expiry<Date.now())throw Error();tickets.delete(t);wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req));}catch{socket.destroy();}});
wss.on('connection',ws=>{ws.send(JSON.stringify({type:'snapshot',data:{players:[...livePlayers.values()],serverTime:isoNow(),day:bangkokDay()}}));});
let lastResetDay=bangkokDay();
async function dailyMaintenance(){const today=bangkokDay();if(today!==lastResetDay){lastResetDay=today;livePlayers.clear();framesMemory.length=0;eventsMemory.length=0;if(pool&&dbReady){await pool.query('DELETE FROM cctv_frames WHERE day_key < $1',[today]);await pool.query('DELETE FROM cctv_events WHERE day_key < $1',[today]);}broadcast('daily-reset',{day:today});console.log('Daily CCTV reset:',today);}}
setInterval(()=>{dailyMaintenance().catch(console.error);const now=Date.now();for(const [id,exp] of tickets)if(exp<now)tickets.delete(id);for(const [id,p] of livePlayers)if(now-p.updatedAt>15000)livePlayers.delete(id);},30000);
(async()=>{try{if(pool){await initDb();await pool.query('DELETE FROM cctv_frames WHERE day_key < $1',[bangkokDay()]);await pool.query('DELETE FROM cctv_events WHERE day_key < $1',[bangkokDay()]);}else console.warn('DATABASE_URL missing: replay is memory-only and will not survive restart');server.listen(PORT,()=>console.log(`DUCK CITY CCTV listening on ${PORT}`));}catch(e){console.error('Database init failed:',e);process.exit(1);}})();
