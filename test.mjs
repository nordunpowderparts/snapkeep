import {generateKeyPairSync,sign,createCipheriv} from 'node:crypto'
import {writeFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {spawn} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
const tmp=mkdtempSync(tmpdir()+'/sk-'),origin='http://127.0.0.1:8410'
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
writeFileSync(tmp+'/priv',privateKey.export({type:'pkcs8',format:'pem'}))
writeFileSync(tmp+'/pub',publicKey.export({type:'spki',format:'pem'}))
const secret='0'.repeat(32)
writeFileSync(tmp+'/secret',secret)
const env={...process.env,ORIGIN:origin,BIND:'127.0.0.1',PORT:8410,DB_FILE:tmp+'/db',ALI_APP:'app',ALI_SELLER:'seller',ALI_PRIVATE_FILE:tmp+'/priv',ALI_PUBLIC_FILE:tmp+'/pub',WX_APP:'wx',WX_MCH:'mch',WX_SERIAL:'serial',WX_PUBLIC_ID:'key',WX_PUBLIC_FILE:tmp+'/pub',WX_PRIVATE_FILE:tmp+'/priv',WX_KEY_FILE:tmp+'/secret',PAYPAL_MODE:'sandbox',PAYPAL_ID:'client',PAYPAL_WEBHOOK:'hook',PAYPAL_MERCHANT:'merchant',PAYPAL_SECRET_FILE:tmp+'/secret'}
let child
async function boot(){
 child=spawn(process.execPath,['server.mjs'],{env,stdio:'inherit'})
 for(let i=0;i<50;i++){await wait(100);try{if((await fetch(origin+'/health')).ok)return}catch{}}
 throw Error('boot failed')
}
async function stop(){if(child.exitCode===null){const until=new Promise(r=>child.once('exit',r));child.kill();await until}}
let cookie=''
async function post(path,body={},status=200){
 let r=await fetch(origin+'/api/'+path,{method:'POST',headers:{origin,'Content-Type':'application/json',cookie},body:JSON.stringify(body)})
 assert.equal(r.status,status,path+' got '+r.status)
 if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
 return r.json()
}
const sig=s=>sign('RSA-SHA256',Buffer.from(s),privateKey).toString('base64')
function ali(oid,amount){
 const a={app_id:'app',seller_id:'seller',trade_no:'tx'+oid,trade_status:'TRADE_SUCCESS',out_trade_no:oid,total_amount:amount}
 a.sign=sig(Object.keys(a).sort().map(k=>k+'='+a[k]).join('&'));a.sign_type='RSA2'
 return new URLSearchParams(a).toString()
}
const notify=async (p,body,headers={})=>(await fetch(origin+'/notify/'+p,{method:'POST',body,headers})).status
try{
 await boot()
 const creds={name:'browser_test',password:'sample-credential-001'}
 const user=await post('register',creds);assert.equal(user.remaining,5)
 await post('admin',{},403);await post('logout');await post('grant',{},401)
 await post('login',creds)
 const assets=[]
 for(let i=0;i<6;i++)assets.push((await post('resolve',{url:'https://example.org/'+i+'.mp4'}))[0][0])
 await Promise.all(assets.slice(0,5).map(asset=>post('grant',{asset})))
 await post('grant',{asset:assets[0]});await post('grant',{asset:assets[5]},402)
 console.log('Accounts, access control, quota and retry OK')
 const db=new DatabaseSync(env.DB_FILE)
 await post('buy',{provider:'alipay',plan:'USD30'},400)
 await post('buy',{provider:'alipay',plan:'CNY30',amount:1})
 const order=db.prepare('SELECT * FROM orders').get();assert.equal(order.amount,990)
 assert.equal(await notify('alipay','invalid'),400)
 assert.equal(await notify('alipay',ali(order.id,'0.01')),400)
 assert.equal((await post('me')).user.vip,0)
 const raw=ali(order.id,'9.90')
 assert.deepEqual(await Promise.all([notify('alipay',raw),notify('alipay',raw)]),[200,200])
 const expiry=(await post('me')).user.vip
 assert.ok(Math.abs(expiry-Date.now()-30*86400000)<30000)
 await post('grant',{asset:assets[5]})
 db.prepare("INSERT INTO orders(id,uid,amount,provider,currency,days,created) VALUES('w',?,6800,'wechat','CNY',365,?)").run(user.id,Date.now())
 const nonce='123456789012',ad='transaction',cipher=createCipheriv('aes-256-gcm',Buffer.from(secret),nonce)
 cipher.setAAD(Buffer.from(ad))
 const encrypted=Buffer.concat([cipher.update(JSON.stringify({appid:'wx',mchid:'mch',trade_state:'SUCCESS',transaction_id:'wtx',out_trade_no:'w',amount:{total:6800,currency:'CNY'}})),cipher.final(),cipher.getAuthTag()]).toString('base64')
 const wx=JSON.stringify({event_type:'TRANSACTION.SUCCESS',resource:{nonce,associated_data:ad,algorithm:'AEAD_AES_256_GCM',ciphertext:encrypted}})
 const ts=Math.floor(Date.now()/1000)
 const h={'wechatpay-timestamp':ts,'wechatpay-serial':'key','wechatpay-nonce':nonce,'wechatpay-signature':sig([ts,nonce,wx,''].join('\n'))}
 assert.equal(await notify('wechat',wx+' ',h),400)
 assert.equal(await notify('wechat',wx,h),200)
 assert.equal((await post('me')).user.vip,expiry+365*86400000)
 console.log('Signed Alipay and WeChat fixtures, invalid amount, tampering, replay and renewal OK')
 await stop();env.ADMIN_USER_ID=user.id;await boot()
 const stats=await post('admin');assert.equal(stats.revenue[0].gross,7790);assert.equal(stats.vips,1)
 console.log('Admin persisted totals OK')
 Object.assign(process.env,env)
 const {capture,start}=await import('./payments.mjs')
 const o={id:'order',remote:'TESTORDER1234',provider:'paypal',days:30,amount:399}
 let price='3.99'
 global.fetch=async(url,opts)=>Response.json(url.endsWith('/token')?{access_token:'test'}:url.endsWith('/orders')?{id:o.remote,links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow'}]}:{id:o.remote,intent:'CAPTURE',status:url.endsWith('/capture')?'COMPLETED':'APPROVED',purchase_units:[{payee:{merchant_id:'merchant'},invoice_id:o.id,custom_id:o.id,amount:{currency_code:'USD',value:price},payments:{captures:[{id:'transaction',status:'COMPLETED',amount:{currency_code:'USD',value:price}}]}}]})
 assert.equal((await start(o)).remote,o.remote);assert.deepEqual(await capture(o),[o.id,'transaction',399,'USD'])
 price='0.01';await assert.rejects(capture(o));console.log('PayPal mocked capture and price check OK')
}finally{await stop()}
