function platform(u){
const h=u.hostname;
if(/(^|\.)douyin\.com$/.test(h)||h==='www.iesdouyin.com')return '抖音';
if(/(^|\.)(xiaohongshu|xhslink|rednote)\.com$/.test(h))return '小红书';
if(/(^|\.)tiktok\.com$/.test(h))return 'TikTok';
return ''}
function extract(t){
for(let v of t.match(/https?:\/\/[^\s<>"，。！？【】《》、（）\u4e00-\u9fff]+/gi)||[]){
try{let u=new URL(v.replace(/[),.;!]+$/,''));if(u.username||u.password||u.port)continue;
if(platform(u)){u.protocol='https:';u.hash='';for(let k of [...u.searchParams.keys()])if(!['xsec_token','xsec_source','modal_id','item_id','note_id'].includes(k))u.searchParams.delete(k)}
if(platform(u)==='抖音'){
let post=u.pathname.match(/^\/(?:share\/)?(slides|note|video)\/(\d{15,22})\/?$/);
if(post)return new URL('https://www.douyin.com/'+(post[1]==='video'?'video':'note')+'/'+post[2]);
}
if(u.protocol==='https:')return u}catch{}}
throw Error()}

function items(j){
let d=j.data||{},out=new Map();
function add(v,ext){
if(Array.isArray(v)){v.forEach(x=>add(x,ext));return}
if(typeof v==='object'&&v)v=v.image||v.image_url||v.url||v.src||v.url_list?.[0];
if(typeof v!=='string'||out.size>=60)return;
try{let m=new URL(v.replace(/^http:/,'https:'));
if(m.protocol!=='https:'||m.port||m.username||m.password||!/(^|\.)(douyinpic|douyinvod|douyin|douyinstatic|douyinliving|snssdk|iesdouyin|byteimg|bytedance|amemv|zjcdn|pstatp|toutiao|xhscdn|xiaohongshu|tikwm|tiktokcdn(-us|-eu)?|tiktokv|tiktok|muscdn|ibytedtos|byteoversea|tiktokcdn-in)\.(com|cn|net)$/.test(m.hostname))return;
out.set(m.href,ext==='jpg'?(m.pathname.match(/\.(webp|png|avif|gif|jpeg)$/i)?.[1]||ext):ext)}catch{}}
for(let group of [d.imgurl,d.images,d.pics,d.image_list,d.image,d.imgs,d.live_photo,d.livePhotos]){add(group,'jpg');if(out.size)break}
if(Array.isArray(d.live_photo))for(let pair of d.live_photo)add(pair?.video||pair?.video_url,'mp4');
if(!out.size||d.type==='video')add(d.play||d.url||d.video_url||d.video?.url||d.video,Array.isArray(d.url)&&/image|图/.test(d.type)?'jpg':'mp4');
if(!out.size)add(d.video_backup,'mp4');
return [...out]}

export {platform,extract,items}
