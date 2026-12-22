import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,createHash,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {plans,start,enabled,parseEvent,capture} from './payments.mjs'
import {platform,extract,items} from './media.mjs'
const e=process.env, origin=e.ORIGIN
if(!origin||new URL(origin).origin!==origin||!/^https:\/\//.test(origin)&&!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('Set ORIGIN to public HTTPS origin, no trailing slash')
const html=readFileSync('public/index.html','utf8').replace('const hosted=false','const hosted=true')
const hash=x=>createHash('sha256').update(x).digest('hex'),id=()=>randomBytes(16).toString('hex')
const day=t=>new Date(t+28800000).toISOString().slice(0,10)
const derive=(pass,salt)=>promisify(scrypt)(pass,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
const db=new DatabaseSync(e.DB_FILE||'/data/snapkeep.db')
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;'+
'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT UNIQUE,salt TEXT,pw BLOB,vip INTEGER DEFAULT 0,created INTEGER);'+
'CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),expires INTEGER);'+
'CREATE TABLE IF NOT EXISTS grants(uid TEXT,asset TEXT,day TEXT,PRIMARY KEY(uid,asset,day));'+
'CREATE INDEX IF NOT EXISTS usage ON grants(uid,day);'+
'CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),provider TEXT,amount INTEGER,currency TEXT,days INTEGER,created INTEGER,paid INTEGER,tx TEXT,remote TEXT UNIQUE,UNIQUE(provider,tx));')
const one=(s,...a)=>db.prepare(s).get(...a),run=(s,...a)=>db.prepare(s).run(...a),all=(s,...a)=>db.prepare(s).all(...a)
function atomic(fn){db.exec('BEGIN IMMEDIATE');try{let x=fn();db.exec('COMMIT');return x}catch(err){db.exec('ROLLBACK');throw err}}
function need(v,status=400){if(!v)throw Object.assign(new Error(),{status})}
function settle(provider,[oid,tx,amount,currency]){
 atomic(()=>{
  const o=one('SELECT * FROM orders WHERE id=?',oid)
  need(o&&o.provider===provider&&o.currency===currency&&o.amount===amount&&typeof tx==='string'&&tx.length>0)
  if(o.paid){need(o.tx===tx);return}
  const t=Date.now()
  run('UPDATE orders SET paid=?,tx=? WHERE id=?',t,tx,oid)
  run('UPDATE users SET vip=max(vip,?)+? WHERE id=?',t,o.days*86400000,o.uid)
 })
}
const admin=u=>!!u&&u.id===e.ADMIN_USER_ID
const usage=u=>one('SELECT count(*) n FROM grants WHERE uid=? AND day=?',u.id,day(Date.now())).n
function view(u){return {id:u.id,name:u.name,vip:u.vip,admin:admin(u),remaining:Math.max(0,5-usage(u))}}
const limits=new Map(),assets=new Map()
function rate(key,n){const t=Date.now();let v=limits.get(key);if(!v||t>v.until)limits.set(key,v={until:t+60000,count:0});need(++v.count<=n,429)}
setInterval(()=>{
 const t=Date.now()
 for(const [k,v] of [...limits,...assets])if(t>v.until){limits.delete(k);assets.delete(k)}
 run('DELETE FROM sessions WHERE expires<?',t);run('DELETE FROM grants WHERE day<?',day(t-86400000))
},60000).unref()
function hold(u,url,ext,other=[]){
 need(assets.size<20000,503)
 const asset=id();assets.set(asset,{uid:u.id,url,ext,other,until:Date.now()+600000});return [asset,ext]
}
async function resolve(u,text){
 const a=extract(text),p=platform(a)
 if(!p){
  const ext=a.pathname.match(/\.(mp4|mov|webm|m4v|jpg|jpeg|png|gif|webp|avif|mp3|wav|m4a|ogg)$/i)?.[1]
  need(ext);return [hold(u,a.href,ext)]
 }
 const endpoints=p==='TikTok'?['https://www.tikwm.com/api/']:['https://api.odysphere.tech/jiexi','https://api.bugpk.com/api/'+(p==='抖音'?'douyin':'xhsjx')]
 for(const ep of endpoints){
  try{
   const r=await fetch(ep+'?url='+encodeURIComponent(a.href),{redirect:'error',signal:AbortSignal.timeout(14000)})
   if(!r.ok)continue
   let text='',len=0;const parts=[]
   for await(const buf of r.body){len+=buf.length;need(len<=2097152);parts.push(buf)}
   const j=JSON.parse(Buffer.concat(parts).toString()),list=items(j)
   if(list.length)return list.map(([url,ext])=>hold(u,url,ext,ext==='mp4'&&list.length===1?items({data:{url:j.data.video_backup}}).map(x=>x[0]).slice(0,3):[]))
  }catch{}
 }
 need(false,422)
}
const server=createServer(async(req,res)=>{
 const path=req.url.split('?')[0]
 const reply=(code,obj,type='application/json')=>{res.writeHead(code,{'Content-Type':type+'; charset=utf-8'});res.end(typeof obj==='string'?obj:JSON.stringify(obj))}
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Referrer-Policy','strict-origin-when-cross-origin')
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src https: 'self'; img-src https: blob: data:; media-src https: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
 try{
  if(req.method==='GET'&&path==='/')return reply(200,html,'text/html')
  if(req.method==='GET'&&path==='/icon.png'){const icon=readFileSync('public/icon.png');res.writeHead(200,{'Content-Type':'image/png'});return res.end(icon)}
  if(req.method==='GET'&&path==='/health')return reply(200,{ok:true})
  need(req.method==='POST',404)
  let raw='';req.setEncoding('utf8')
  for await(const chunk of req){raw+=chunk;need(raw.length<65536,413)}
  if(path.startsWith('/notify/')){
   const p=path.slice(8)
   try{const event=await parseEvent(p,req.headers,raw)
   if(event&&p==='paypal'){const o=one('SELECT * FROM orders WHERE remote=?',event.remote);if(!o?.paid)settle(p,await capture(o))}
   else if(event)settle(p,event)}
   catch{return reply(400,'invalid','text/plain')}
   return p==='alipay'?reply(200,'success','text/plain'):reply(200,{code:'SUCCESS'})
  }
  need(req.headers.origin===origin&&req.headers['content-type']==='application/json',403)
  const ip=e.TRUST_PROXY==='1'?req.headers['x-real-ip']:req.socket.remoteAddress
  const b=JSON.parse(raw),t=Date.now(),key=hash((req.headers.cookie||'').match(/(?:^|; )sk=([a-f0-9]{32})/)?.[1]||'')
  const user=one('SELECT users.* FROM sessions JOIN users ON uid=users.id WHERE key=? AND expires>?',key,t)
  const send=x=>reply(200,x)
  if(path==='/api/me')return send({user:user?view(user):null,plans,providers:['wechat','alipay','paypal'].filter(enabled)})
  const cookie=(tok,ttl)=>res.setHeader('Set-Cookie','sk='+tok+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+ttl+(origin.startsWith('https:')?'; Secure':''))
  if(path==='/api/logout'){run('DELETE FROM sessions WHERE key=?',key);cookie('',0);return send({})}
  if(path==='/api/login'||path==='/api/register'){
   rate('ip:'+ip,16)
   const name=String(b.name||'').trim().toLowerCase(),pass=b.password
   need(/^[a-z0-9_]{4,32}$/.test(name)&&typeof pass==='string'&&pass.length>=10&&pass.length<=128)
   rate('login:'+name,8)
   let u=one('SELECT * FROM users WHERE name=?',name)
   const salt=u?.salt||id(),pw=await derive(pass,salt)
   if(path.endsWith('register')){
    rate('new:'+ip,5)
    need(run('INSERT OR IGNORE INTO users(id,name,salt,pw,created) VALUES(?,?,?,?,?)',id(),name,salt,pw,t).changes,409)
    u=one('SELECT * FROM users WHERE name=?',name)
   }else need(u&&timingSafeEqual(pw,u.pw),401)
   const sid=id();run('DELETE FROM sessions WHERE key=?',key)
   run('INSERT INTO sessions VALUES(?,?,?)',hash(sid),u.id,t+604800000);cookie(sid,604800)
   return send(view(u))
  }
  need(user,401)
  if(path==='/api/resolve'){
   rate('res:'+user.id,10);rate('global',45)
   need(typeof b.url==='string'&&b.url.length<=5000)
   return send(await resolve(user,b.url))
  }
  if(path==='/api/grant'){
   const a=assets.get(b.asset);need(a&&a.uid===user.id&&a.until>t,410)
   atomic(()=>{
    if(user.vip>t)return
    const today=day(t)
    if(one('SELECT 1 FROM grants WHERE uid=? AND asset=? AND day=?',user.id,b.asset,today))return
    need(usage(user)<5,402);run('INSERT INTO grants VALUES(?,?,?)',user.id,b.asset,today)
   })
   return send({url:a.url,other:a.other,user:view(user)})
  }
  if(path==='/api/buy'){
   rate('buy:'+user.id,6)
   need(Object.hasOwn(plans,b.plan)&&enabled(b.provider))
   const o={id:id(),currency:b.plan.slice(0,3),amount:plans[b.plan],provider:b.provider,days:Number(b.plan.slice(3))}
   need((o.provider==='paypal')===(o.currency==='USD'))
   run('INSERT INTO orders(id,uid,provider,amount,currency,days,created) VALUES(?,?,?,?,?,?,?)',o.id,user.id,o.provider,o.amount,o.currency,o.days,t)
   const payment=await start(o,ip)
   if(o.provider==='paypal'){run('UPDATE orders SET remote=? WHERE id=?',payment.remote,o.id);return send({url:payment.url})}
   return send({url:payment})
  }
  if(path==='/api/capture'){
   rate('capture:'+user.id,6)
   const o=one("SELECT * FROM orders WHERE id=? AND uid=? AND provider='paypal' AND remote=?",b.order,user.id,b.token)
   need(o);if(!o.paid)settle('paypal',await capture(o));return send({})
  }
  if(path==='/api/orders')return send(all('SELECT id,provider,amount,currency,created,paid FROM orders WHERE uid=? ORDER BY created DESC LIMIT 12',user.id))
  if(path==='/api/admin'){
   need(admin(user),403)
   return send({users:one('SELECT count(*) n FROM users').n,vips:one('SELECT count(*) n FROM users WHERE vip>?',t).n,
    revenue:all("SELECT currency,sum(amount) gross,count(*) paid,sum(CASE WHEN date(paid/1000,'unixepoch','+8 hours')=? THEN amount ELSE 0 END) today FROM orders WHERE paid IS NOT NULL GROUP BY currency",day(t)),
    orders:all('SELECT orders.id,name,provider,amount,currency,orders.created,paid FROM orders JOIN users ON uid=users.id ORDER BY orders.created DESC LIMIT 100')})
  }
  need(false,404)
 }catch(err){reply(err.status||500,{error:err.status||500})}
})
server.listen(Number(e.PORT||8080),e.BIND||'0.0.0.0')
