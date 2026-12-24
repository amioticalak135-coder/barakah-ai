import express from 'express';
import { timingSafeEqual } from 'node:crypto';
const app=express();
app.disable('x-powered-by');
app.use(express.json({limit:'16kb'}));
const secret=process.env.ADMIN_PASSWORD;
function equal(a,b){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
app.use((req,res,next)=>{
 if(!secret)return res.status(503).send('Set ADMIN_PASSWORD in Render Environment first.');
 const auth=req.headers.authorization||'';
 let pass='';try{if(auth.startsWith('Basic '))pass=Buffer.from(auth.slice(6),'base64').toString().split(':').slice(1).join(':');}catch{}
 if(!equal(pass,secret)){res.set('WWW-Authenticate','Basic realm="BARAKAH"');return res.status(401).send('Login required');}next();
});
app.use(express.static('public'));
app.post('/api/price',(req,res)=>{const cost=Number(req.body?.cost);if(!Number.isFinite(cost)||cost<0||cost>1000000)return res.status(400).json({error:'Invalid cost'});res.json({cost,price:cost+200,profit:200});});
app.post('/api/chat',async(req,res)=>{
 const message=req.body?.message;if(typeof message!=='string'||!message.trim()||message.length>3000)return res.status(400).json({error:'বার্তা লিখুন (সর্বোচ্চ ৩০০০ অক্ষর)।'});
 if(!process.env.OPENAI_API_KEY)return res.status(503).json({error:'AI API যুক্ত নেই। এটি চালু করতে আলাদা API key ও সম্ভাব্য খরচ লাগবে।'});
 try{const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:`Bearer ${process.env.OPENAI_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',instructions:'You are BARAKAH business assistant. Reply in Bengali. Supplier cost plus 200 BDT is selling price. Never claim to send orders or messages; no integrations exist. Do not request customer secrets.',input:message,max_output_tokens:500})});const d=await r.json();if(!r.ok)return res.status(502).json({error:'AI API অনুরোধ ব্যর্থ। API সেটিংস ও বিলিং পরীক্ষা করুন।'});const reply=(d.output||[]).flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('\n');res.json({reply:reply||'উত্তর পাওয়া যায়নি।'});}catch{res.status(502).json({error:'AI সংযোগ ব্যর্থ।'});}
});
app.listen(process.env.PORT||3000,'0.0.0.0');
