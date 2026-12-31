const express = require('express');
const cors = require('cors');
const path = require('path');
const cron = require('node-cron');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

// সিরিয়াল ১: স্থায়ী সেটিংস (রিস্টার্ট হলেও হারাবে না)
const PERMANENT_MAKE_WEBHOOK = "https://hook.us1.make.com/your-real-webhook-id";
const PERMANENT_STORE_URL = "https://barakah-chittagong.onrender.com";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let db = {
  products: [],
  orders: [],
  autoPosts: [],
  conversations: [],
  settings: {
    defaultProfit: 200,
    insideDhakaDelivery: 70,
    outsideDhakaDelivery: 120,
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    makeWebhookUrl: PERMANENT_MAKE_WEBHOOK,
    storeUrl: PERMANENT_STORE_URL
  }
};

// অথেন্টিকেশন ও কাস্টমার বাইপাস
const checkAuth = (req, res, next) => {
  const pass = req.headers['x-admin-password'];
  if (pass === 'BYPASS_FOR_CUSTOMER' || (ADMIN_PASSWORD && pass === ADMIN_PASSWORD)) {
    next();
  } else {
    res.status(401).json({ error: 'অনুমোদিত পাসওয়ার্ড দিন' });
  }
};

// সিরিয়াল ২: Shop Bazar BD থেকে আসল পণ্য সংগ্রহ
async function fetchFromShopBazar() {
  try {
    const res = await fetch('https://shopbazarbd.com/wp-json/wc/store/products?per_page=10');
    if (res.ok) {
      const items = await res.json();
      const picked = items[Math.floor(Math.random() * items.length)];
      const rawPrice = Number(picked.prices?.price || 500);
      const divisor = picked.prices?.currency_minor_unit ? Math.pow(10, picked.prices.currency_minor_unit) : 1;
      return {
        name: picked.name,
        image: picked.images?.[0]?.src || '',
        description: (picked.short_description || '').replace(/<[^>]*>?/gm, '').trim(),
        supplierPrice: Math.round(rawPrice / divisor)
      };
    }
  } catch (e) { return null; }
}

// সিরিয়াল ৩ ও ৪: Gemini AI ক্যাপশন ও ব্যাকআপ
async function generatePostCaption(product) {
  const orderLink = `${db.settings.storeUrl}/store.html?product=${encodeURIComponent(product.name)}&price=${product.sellingPrice}&image=${encodeURIComponent(product.image)}`;
  const backup = `✨ ${product.name} ✨\n💰 মূল্য: ৳${product.sellingPrice}\n🛒 অর্ডার: ${orderLink}\nBARAKAH - More Than a Store, A Blessing!`;
  if (!db.settings.geminiApiKey) return backup;
  const prompt = `BARAKAH শপের জন্য ${product.name} পণ্যের একটি আকর্ষণীয় বাংলা ফেসবুক ক্যাপশন লিখুন। মূল্য ৳${product.sellingPrice} এবং অর্ডার লিংক ${orderLink} অবশ্যই যুক্ত করবেন।`;
  const aiText = await callGeminiAI(db.settings.geminiApiKey, prompt);
  return aiText && aiText.length > 20 ? aiText : backup;
}

// সিরিয়াল ৫: সন্ধ্যা ৭:৩০ অটোমেশন টাইমার
cron.schedule('30 19 * * *', async () => {
  const product = await fetchFromShopBazar();
  if (!product) return;
  const sellingPrice = product.supplierPrice + db.settings.defaultProfit;
  const target = { ...product, sellingPrice, id: Date.now().toString(), createdAt: new Date().toLocaleString('bn-BD') };
  db.products.unshift(target);
  const caption = await generatePostCaption(target);
  if (db.settings.makeWebhookUrl) {
    await fetch(db.settings.makeWebhookUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ productName: target.name, price: sellingPrice, image: target.image, caption })
    });
  }
  db.autoPosts.unshift({ product: target.name, time: target.createdAt, sentToMake: true });
}, { timezone: "Asia/Dhaka" });

// সিরিয়াল ৬, ৭ ও ৮: AI রিপ্লাই ও অর্ডার অটো-ডিটেকশন
async function handleAIInteraction(userMsg) {
  const prompt = `আপনি BARAKAH শপের এআই ম্যানেজার। কাস্টমার লিখেছে: "${userMsg}"। যদি মেসেজে নাম, ফোন এবং ঠিকানা থাকে তবে এই JSON টি দিন: {"order":true, "name":"...", "phone":"...", "address":"..."}। অন্যথায় সুন্দর বাংলায় উত্তর দিন।`;
  const response = await callGeminiAI(db.settings.geminiApiKey, prompt);
  try {
    const data = JSON.parse(response);
    if (data.order) {
      db.orders.unshift({ id: 'AI-'+Date.now().toString().slice(-4), customerName: data.name, phone: data.phone, address: data.address, productName: 'Inbox Order', status: 'Pending', createdAt: new Date().toLocaleString('bn-BD') });
      return `আলহামদুলিল্লাহ ${data.name}! আপনার অর্ডারটি পেয়েছি।`;
    }
  } catch (e) { return response; }
}

// API Routes
app.post('/api/login', (req, res) => {
  if (ADMIN_PASSWORD && req.body.password === ADMIN_PASSWORD) res.json({ success: true, settings: db.settings });
  else res.status(401).json({ success: false });
});

app.get('/api/dashboard', checkAuth, (req, res) => {
  res.json({ totalProducts: db.products.length, totalOrders: db.orders.length, autoPosts: db.autoPosts, settings: db.settings });
});

app.post('/api/orders', (req, res) => {
  db.orders.unshift({ ...req.body, id: 'WEB-'+Date.now().toString().slice(-4), createdAt: new Date().toLocaleString('bn-BD'), status: 'Pending' });
  res.json({ success: true });
});

app.get('/api/orders', checkAuth, (req, res) => res.json(db.orders));

async function callGeminiAI(key, prompt) {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`;
    const res = await fetch(url, { method: 'POST', body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text;
  } catch (e) { return null; }
}

app.listen(PORT, () => console.log('BARAKAH AI Manager Live on ' + PORT));
