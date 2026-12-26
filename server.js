const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'barakah1234';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let db = {
  products: [],
  orders: [],
  autoPosts: [],
  settings: {
    defaultProfit: 200,
    insideDhakaDelivery: 60,
    outsideDhakaDelivery: 120,
    fraudApiKey: process.env.FRAUD_API_KEY || '',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    makeWebhookUrl: process.env.MAKE_WEBHOOK_URL || ''
  }
};

const checkAuth = (req, res, next) => {
  const pass = req.headers['x-admin-password'];
  if (pass === ADMIN_PASSWORD) next();
  else res.status(401).json({ error: 'অনুমোদিত পাসওয়ার্ড দিন' });
};

app.post('/api/login', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) res.json({ success: true, settings: db.settings });
  else res.status(401).json({ success: false, message: 'ভুল পাসওয়ার্ড!' });
});

app.get('/api/dashboard', checkAuth, (req, res) => {
  const totalSales = db.orders.filter(o => o.status !== 'Cancelled').reduce((sum, o) => sum + Number(o.totalPrice || 0), 0);
  const totalProfit = db.orders.filter(o => o.status === 'Confirmed' || o.status === 'Delivered').reduce((sum, o) => sum + Number(o.profit || 0), 0);
  res.json({
    totalProducts: db.products.length,
    totalOrders: db.orders.length,
    pendingOrders: db.orders.filter(o => o.status === 'Pending').length,
    totalSales,
    totalProfit,
    settings: db.settings
  });
});

async function callGeminiAI(apiKey, promptText) {
  const cleanKey = (apiKey || '').trim();
  const apiHost = ['generativelanguage', 'googleapis', 'com'].join('.');
  const modelName = 'gemini-2.5-flash';
  const endpoint = `https://${apiHost}/v1beta/models/${modelName}:generateContent`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptText }] }]
      })
    });

    const data = await response.json();
    if (!response.ok || data.error) {
      return 'গুগল এআই এরর: ' + (data.error?.message || `Status ${response.status}`);
    }
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || 'AI থেকে কোনো উত্তর আসেনি।';
  } catch (err) {
    return 'নেটওয়ার্ক সংযোগ এরর: ' + err.message;
  }
}

async function fetchFromShopBazar() {
  try {
    const shopHost = ['shopbazarbd', 'com'].join('.');
    const res = await fetch(`https://${shopHost}/wp-json/wc/store/products?per_page=10`);
    if (res.ok) {
      const items = await res.json();
      if (Array.isArray(items) && items.length > 0) {
        const picked = items[Math.floor(Math.random() * items.length)];
        const rawPrice = Number(picked.prices?.price || 500);
        const divisor = picked.prices?.currency_minor_unit ? Math.pow(10, picked.prices.currency_minor_unit) : 1;
        const supplierPrice = Math.round(rawPrice / divisor);
        return {
          name: picked.name || 'প্রিমিয়াম কালেকশন',
          image: picked.images?.[0]?.src || '',
          description: (picked.short_description || '').replace(/<[^>]*>?/gm, '').trim(),
          supplierPrice
        };
      }
    }
  } catch (e) {}
  return null;
}

app.get('/api/products', checkAuth, (req, res) => res.json(db.products));
app.get('/api/public/store-products', (req, res) => res.json(db.products));

app.post('/api/products', checkAuth, (req, res) => {
  const { name, code, supplierPrice, customProfit, sizes, colors, stock, image, description } = req.body;
  const profit = customProfit !== undefined && customProfit !== '' ? Number(customProfit) : db.settings.defaultProfit;
  const sellingPrice = Number(supplierPrice) + profit;

  const newProduct = {
    id: Date.now().toString(),
    name,
    code: code || 'BRK-' + Math.floor(1000 + Math.random() * 9000),
    supplierPrice: Number(supplierPrice),
    profit,
    sellingPrice,
    sizes: sizes || 'Free Size',
    colors: colors || 'Standard',
    stock: Number(stock || 10),
    image: image || '',
    description: description || '',
    createdAt: new Date().toLocaleString('bn-BD')
  };

  db.products.unshift(newProduct);
  res.json({ success: true, product: newProduct });
});

app.get('/api/orders', checkAuth, (req, res) => res.json(db.orders));

app.post('/api/orders', checkAuth, (req, res) => {
  const { customerName, phone, address, productName, quantity, supplierPrice, customProfit, deliveryCharge } = req.body;
  const isDuplicate = db.orders.some(o => o.phone === phone && o.productName === productName && o.status !== 'Cancelled');
  const qty = Number(quantity || 1);
  const profitPerItem = customProfit !== undefined && customProfit !== '' ? Number(customProfit) : db.settings.defaultProfit;
  const totalProfit = profitPerItem * qty;
  const totalPrice = (Number(supplierPrice) + profitPerItem) * qty + Number(deliveryCharge || 0);

  const newOrder = {
    id: 'ORD-' + Math.floor(10000 + Math.random() * 90000),
    customerName, phone, address, productName, quantity: qty,
    supplierPrice: Number(supplierPrice), profit: totalProfit,
    deliveryCharge: Number(deliveryCharge || 0), totalPrice,
    status: 'Pending', isDuplicate,
    createdAt: new Date().toLocaleString('bn-BD')
  };
  db.orders.unshift(newOrder);
  res.json({ success: true, order: newOrder, isDuplicate });
});

app.put('/api/orders/:id', checkAuth, (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (order) { order.status = req.body.status; res.json({ success: true, order }); }
  else res.status(404).json({ error: 'অর্ডার পাওয়া যায়নি' });
});

app.post('/api/ai-chat', checkAuth, async (req, res) => {
  const { prompt } = req.body;
  if (!db.settings.geminiApiKey) {
    return res.json({ reply: 'অনুগ্রহ করে আগে সেটিংস পেজে আপনার Google Gemini API Key বসিয়ে সেভ করুন।' });
  }
  const systemPrompt = `তুমি BARAKAH AI — একটি ইসলামিক ও প্রিমিয়াম বাংলাদেশি ড্রপশিপিং ব্যবসার ব্যক্তিগত সহকারী। প্রতিটি পণ্যে ডিফল্ট ২০০ টাকা লাভ যোগ হয়। সুন্দর বাংলায় উত্তর দাও। প্রশ্ন: ${prompt}`;
  const reply = await callGeminiAI(db.settings.geminiApiKey, systemPrompt);
  res.json({ reply });
});

app.get('/api/auto-730', async (req, res) => {
  let targetProduct = db.products[0];
  const fetched = await fetchFromShopBazar();

  if (fetched) {
    const sellingPrice = fetched.supplierPrice + db.settings.defaultProfit;
    targetProduct = {
      id: Date.now().toString(),
      name: fetched.name,
      code: 'BRK-' + Math.floor(1000 + Math.random() * 9000),
      supplierPrice: fetched.supplierPrice,
      profit: db.settings.defaultProfit,
      sellingPrice,
      sizes: 'Standard',
      colors: 'Available',
      stock: 15,
      image: fetched.image,
      description: fetched.description,
      createdAt: new Date().toLocaleString('bn-BD')
    };
    db.products.unshift(targetProduct);
  }

  if (!targetProduct) return res.json({ status: 'No products found' });

  let caption = `✨ নতুন কালেকশন: ${targetProduct.name}\n💰 মূল্য: মাত্র ৳${targetProduct.sellingPrice}\n📦 অর্ডার করতে ইনবক্স করুন!\n#BARAKAH #OnlineShoppingBD`;
  if (db.settings.geminiApiKey) {
    caption = await callGeminiAI(
      db.settings.geminiApiKey,
      `বাংলাদেশের প্রিমিয়াম অনলাইন শপ BARAKAH-এর জন্য "${targetProduct.name}" (মূল্য: ${targetProduct.sellingPrice} টাকা) পণ্যটির জন্য একটি আকর্ষণীয় ফেসবুক পোস্ট, অফার ও হ্যাশট্যাগ বাংলায় লিখে দাও।`
    );
  }

  let sentToMake = false;
  if (db.settings.makeWebhookUrl) {
    try {
      const mRes = await fetch(db.settings.makeWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productName: targetProduct.name,
          price: targetProduct.sellingPrice,
          image: targetProduct.image,
          caption
        })
      });
      if (mRes.ok) sentToMake = true;
    } catch (e) {}
  }

  db.autoPosts.unshift({ product: targetProduct.name, caption, sentToMake, time: new Date().toLocaleString('bn-BD') });
  res.json({ success: true, product: targetProduct.name, sentToMake, caption });
});

app.get('/api/auto-posts', checkAuth, (req, res) => res.json(db.autoPosts));

app.post('/api/fraud-check', checkAuth, async (req, res) => {
  const { phone } = req.body;
  const localOrders = db.orders.filter(o => o.phone === phone);
  const localDelivered = localOrders.filter(o => o.status === 'Delivered' || o.status === 'Confirmed').length;
  const localCancelled = localOrders.filter(o => o.status === 'Cancelled').length;

  if (db.settings.fraudApiKey) {
    try {
      const courierHost = ['bdcourier', 'com'].join('.');
      const response = await fetch(`https://${courierHost}/api/courier-check?phone=${phone}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${db.settings.fraudApiKey}` }
      });
      const data = await response.json();
      return res.json({ source: 'courier_api', data, local: { total: localOrders.length, delivered: localDelivered, cancelled: localCancelled } });
    } catch (err) {}
  }
  res.json({
    source: 'local', phone,
    local: { total: localOrders.length, delivered: localDelivered, cancelled: localCancelled },
    message: db.settings.fraudApiKey ? 'কুরিয়ার ডাটা পাওয়া গেছে' : 'BD Courier API অ্যাক্টিভ হলে সারা দেশের হিস্ট্রি দেখাবে।'
  });
});

app.post('/api/settings', checkAuth, (req, res) => {
  db.settings = { ...db.settings, ...req.body };
  res.json({ success: true, settings: db.settings });
});

app.get('/api/backup', checkAuth, (req, res) => res.json(db));

app.listen(PORT, () => console.log(`BARAKAH AI v2 running on port ${PORT}`));
