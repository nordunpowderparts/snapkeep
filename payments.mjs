import {sign,verify,randomBytes,createDecipheriv} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {isIP} from 'node:net'
const e=process.env, ok=v=>{if(!v)throw Error('Invalid payment')}, key=name=>readFileSync(e[name],'utf8')
export const plans={CNY30:990,CNY365:6800,USD30:399,USD365:2999}
const needed={alipay:['ALI_APP','ALI_SELLER','ALI_PRIVATE_FILE','ALI_PUBLIC_FILE'],wechat:['WX_APP','WX_MCH','WX_SERIAL','WX_PUBLIC_ID','WX_PUBLIC_FILE','WX_PRIVATE_FILE','WX_KEY_FILE'],paypal:['PAYPAL_ID','PAYPAL_SECRET_FILE','PAYPAL_WEBHOOK','PAYPAL_MERCHANT','PAYPAL_MODE']}
export const enabled=p=>Object.hasOwn(needed,p)&&needed[p].every(k=>!!e[k])
const nonce=()=>randomBytes(16).toString('hex'), seconds=()=>Math.floor(Date.now()/1000)
const rsa=(s,k)=>sign('RSA-SHA256',Buffer.from(s),key(k)).toString('base64')
const check=(s,sig,k)=>ok(verify('RSA-SHA256',Buffer.from(s),key(k),Buffer.from(sig,'base64')))
const sorted=o=>Object.keys(o).sort().filter(k=>o[k]!==''&&k!=='sign').map(k=>k+'='+o[k]).join('&')
export function wxCheck(h,raw){
 const t=h['wechatpay-timestamp'],n=h['wechatpay-nonce']
 ok(h['wechatpay-serial']===e.WX_PUBLIC_ID&&Math.abs(seconds()-Number(t))<=300&&n)
 check(t+'\n'+n+'\n'+raw+'\n',h['wechatpay-signature'],'WX_PUBLIC_FILE')
}
export async function start(o,ip){
 const origin=e.ORIGIN,back=origin+'/?order='+o.id,title='SnapKeep VIP '+o.days+' days'
 const notify=origin+'/notify/'+o.provider
 if(o.provider==='alipay'){
  const params={app_id:e.ALI_APP,method:'alipay.trade.wap.pay',format:'JSON',charset:'utf-8',sign_type:'RSA2',timestamp:new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' '),version:'1.0',notify_url:notify,return_url:back,biz_content:JSON.stringify({out_trade_no:o.id,total_amount:(o.amount/100).toFixed(2),subject:title,product_code:'QUICK_WAP_WAY',timeout_express:'30m'})}
  params.sign=rsa(sorted(params),'ALI_PRIVATE_FILE')
  return 'https://openapi.alipay.com/gateway.do?'+new URLSearchParams(params)
 }
 if(o.provider==='wechat'){
  ok(isIP(ip))
  const path='/v3/pay/transactions/h5',t=seconds(),n=nonce()
  const body=JSON.stringify({appid:e.WX_APP,mchid:e.WX_MCH,description:title,out_trade_no:o.id,notify_url:notify,amount:{total:o.amount,currency:'CNY'},scene_info:{payer_client_ip:ip,h5_info:{type:'Wap'}}})
  const sig=rsa(['POST',path,t,n,body,''].join('\n'),'WX_PRIVATE_FILE')
  const authorization='WECHATPAY2-SHA256-RSA2048 mchid="'+e.WX_MCH+'",nonce_str="'+n+'",timestamp="'+t+'",serial_no="'+e.WX_SERIAL+'",signature="'+sig+'"'
  const r=await fetch('https://api.mch.weixin.qq.com'+path,{method:'POST',headers:{Authorization:authorization,Accept:'application/json','Content-Type':'application/json','Wechatpay-Serial':e.WX_PUBLIC_ID},body,signal:AbortSignal.timeout(12000)})
  ok(r.ok)
  const raw=await r.text();wxCheck(Object.fromEntries(r.headers),raw)
  const a=new URL(JSON.parse(raw).h5_url);ok(a.protocol==='https:'&&a.hostname.endsWith('.wechatpay.cn')||a.protocol==='https:'&&a.hostname.endsWith('.weixin.qq.com'))
  a.searchParams.set('redirect_url',back);return a.href
 }
 const pp=await paypal('/v2/checkout/orders',{intent:'CAPTURE',purchase_units:[{invoice_id:o.id,custom_id:o.id,description:title,amount:{currency_code:'USD',value:(o.amount/100).toFixed(2)}}],payment_source:{paypal:{experience_context:{user_action:'PAY_NOW',return_url:back,cancel_url:origin+'/'}}}},o.id)
 const url=new URL(pp.links.find(x=>['approve','payer-action'].includes(x.rel)).href)
 ok(url.protocol==='https:'&&['www.paypal.com','www.sandbox.paypal.com'].includes(url.hostname))
 return {remote:pp.id,url:url.href}
}
export async function parseEvent(p,h,raw){
 ok(enabled(p))
 if(p==='alipay'){
  const form=new URLSearchParams(raw), a=Object.fromEntries(form)
  ok(form.size===Object.keys(a).length&&a.sign_type==='RSA2')
  delete a.sign_type;check(sorted(a),a.sign,'ALI_PUBLIC_FILE')
  ok(a.app_id===e.ALI_APP&&a.seller_id===e.ALI_SELLER&&/^\d+(\.\d{1,2})?$/.test(a.total_amount))
  if(!['TRADE_SUCCESS','TRADE_FINISHED'].includes(a.trade_status))return null
  return [a.out_trade_no,a.trade_no,Math.round(Number(a.total_amount)*100),'CNY']
 }
 if(p==='wechat'){
  wxCheck(h,raw)
  const ev=JSON.parse(raw)
  if(ev.event_type!=='TRANSACTION.SUCCESS')return null
  const r=ev.resource;ok(r.algorithm==='AEAD_AES_256_GCM')
  const b=Buffer.from(r.ciphertext,'base64'),dec=createDecipheriv('aes-256-gcm',Buffer.from(key('WX_KEY_FILE').trim()),r.nonce)
  dec.setAuthTag(b.subarray(-16));dec.setAAD(Buffer.from(r.associated_data||''))
  const w=JSON.parse(Buffer.concat([dec.update(b.subarray(0,-16)),dec.final()]).toString())
  ok(w.appid===e.WX_APP&&w.mchid===e.WX_MCH&&w.trade_state==='SUCCESS')
  return [w.out_trade_no,w.transaction_id,w.amount.total,w.amount.currency]
 }
 const event=JSON.parse(raw)
 const proof=await paypal('/v1/notifications/verify-webhook-signature',{auth_algo:h['paypal-auth-algo'],cert_url:h['paypal-cert-url'],transmission_id:h['paypal-transmission-id'],transmission_sig:h['paypal-transmission-sig'],transmission_time:h['paypal-transmission-time'],webhook_id:e.PAYPAL_WEBHOOK,webhook_event:event})
 ok(proof.verification_status==='SUCCESS')
 if(event.event_type==='CHECKOUT.ORDER.APPROVED')return {remote:event.resource.id}
 if(event.event_type==='PAYMENT.CAPTURE.COMPLETED')return {remote:event.resource.supplementary_data.related_ids.order_id}
 return null
}
async function paypal(path,data,reqid){
 ok(['live','sandbox'].includes(e.PAYPAL_MODE))
 const base=e.PAYPAL_MODE==='live'?'https://api-m.paypal.com':'https://api-m.sandbox.paypal.com'
 const auth=Buffer.from(e.PAYPAL_ID+':'+key('PAYPAL_SECRET_FILE').trim()).toString('base64')
 const token=await fetch(base+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+auth},body:new URLSearchParams({grant_type:'client_credentials'}),signal:AbortSignal.timeout(12000)})
 ok(token.ok)
 const headers={Authorization:'Bearer '+(await token.json()).access_token,'Content-Type':'application/json',Prefer:'return=representation'}
 if(reqid)headers['PayPal-Request-Id']=reqid
 const res=await fetch(base+path,{headers,method:data?'POST':'GET',body:JSON.stringify(data),signal:AbortSignal.timeout(15000)})
 ok(res.ok);return res.json()
}
export async function capture(o){
 ok(o?.provider==='paypal'&&/^[A-Z0-9]{8,40}$/.test(o.remote))
 const path='/v2/checkout/orders/'+o.remote
 let pp=await paypal(path)
 let unit=pp.purchase_units[0]
 ok(pp.id===o.remote&&pp.intent==='CAPTURE'&&pp.purchase_units.length===1&&unit.custom_id===o.id&&unit.invoice_id===o.id&&unit.payee.merchant_id===e.PAYPAL_MERCHANT&&unit.amount.currency_code==='USD'&&unit.amount.value===(o.amount/100).toFixed(2))
 if(pp.status==='APPROVED')pp=await paypal(path+'/capture',{},'cap-'+o.id)
 const c=pp.purchase_units[0].payments?.captures?.[0]
 ok(pp.id===o.remote&&pp.status==='COMPLETED'&&c?.status==='COMPLETED'&&c.amount.currency_code==='USD'&&c.amount.value===(o.amount/100).toFixed(2))
 return [o.id,c.id,o.amount,'USD']
}
