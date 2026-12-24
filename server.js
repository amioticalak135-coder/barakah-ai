const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'barakah1234';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ইন-মেমোরি ডাটাবেস (ব্যাকআপ ও এক্সপোর্ট সুবিধাসহ)
let db = {
  products: [],
  orders: [],
  settings: {
    defaultProfit: 200,
    insideDhakaDelivery: 60,
    outsideDhakaDelivery: 120,
    fraudApiKey: process.env.FRAUD_API_KEY || ''
  }
};

// নিরাপত্তা ও লগইন চেক মিডলওয়্যার
const checkAuth = (req, res, next) => {
  const pass = req.headers['x-admin-password'];
  if (pass === ADMIN_PASSWORD) {
    next();
  } else {
    res.status(401).json({ error: 'অনুমোদিত পাসওয়ার্ড দিন (Unauthorized)' });
  }
};

// লগইন যাচাই
app.post('/api/login', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    res.json({ success: true, settings: db.settings });
  } else {
    res.status(401).json({ success: false, message: 'ভুল পাসওয়ার্ড!' });
  }
});

// ড্যাশবোর্ড ও রিপোর্ট ডাটা
app.get('/api/dashboard', checkAuth, (req, res) => {
  const totalSales = db.orders
    .filter(o => o.status !== 'Cancelled')
    .reduce((sum, o) => sum + Number(o.totalPrice || 0), 0);
  
  const totalProfit = db.orders
    .filter(o => o.status === 'Confirmed' || o.status === 'Delivered')
    .reduce((sum, o) => sum + Number(o.profit || 0), 0);

  const cancelledLoss = db.orders
    .filter(o => o.status === 'Cancelled')
    .reduce((sum, o) => sum + Number(o.deliveryCharge || 0), 0);

  res.json({
    totalProducts: db.products.length,
    totalOrders: db.orders.length,
    pendingOrders: db.orders.filter(o => o.status === 'Pending').length,
    confirmedOrders: db.orders.filter(o => o.status === 'Confirmed').length,
    totalSales,
    totalProfit,
    cancelledLoss,
    settings: db.settings
  });
});

// পণ্য যোগ ও দেখা (ডিফল্ট ২০০ টাকা লাভসহ)
app.get('/api/products', checkAuth, (req, res) => {
  res.json(db.products);
});

app.post('/api/products', checkAuth, (req, res) => {
  const { name, code, supplierPrice, customProfit, sizes, colors, stock, image } = req.body;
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
    createdAt: new Date().toISOString()
  };

  db.products.unshift(newProduct);
  res.json({ success: true, product: newProduct });
});

// অর্ডার সংগ্রহ ও ডুপ্লিকেট চেক
app.get('/api/orders', checkAuth, (req, res) => {
  res.json(db.orders);
});

app.post('/api/orders', checkAuth, (req, res) => {
  const { customerName, phone, address, productName, size, color, quantity, supplierPrice, customProfit, deliveryCharge } = req.body;
  
  // ডুপ্লিকেট অর্ডার চেক (একই ফোন নম্বর ও পণ্য আগে আছে কি না)
  const isDuplicate = db.orders.some(o => o.phone === phone && o.productName === productName && o.status !== 'Cancelled');

  const qty = Number(quantity || 1);
  const profitPerItem = customProfit !== undefined && customProfit !== '' ? Number(customProfit) : db.settings.defaultProfit;
  const totalProfit = profitPerItem * qty;
  const productTotal = (Number(supplierPrice) + profitPerItem) * qty;
  const delivery = Number(deliveryCharge || 0);
  const totalPrice = productTotal + delivery;

  const newOrder = {
    id: 'ORD-' + Math.floor(10000 + Math.random() * 90000),
    customerName,
    phone,
    address,
    productName,
    size: size || 'N/A',
    color: color || 'N/A',
    quantity: qty,
    supplierPrice: Number(supplierPrice),
    profit: totalProfit,
    deliveryCharge: delivery,
    totalPrice,
    status: 'Pending', // মালিক অনুমোদন না দেওয়া পর্যন্ত Pending থাকবে
    isDuplicate,
    createdAt: new Date().toLocaleString('bn-BD')
  };

  db.orders.unshift(newOrder);
  res.json({ success: true, order: newOrder, isDuplicate });
});

// অর্ডার স্ট্যাটাস পরিবর্তন (মালিকের অনুমোদন)
app.put('/api/orders/:id', checkAuth, (req, res) => {
  const { status } = req.body;
  const order = db.orders.find(o => o.id === req.params.id);
  if (order) {
    order.status = status;
    res.json({ success: true, order });
  } else {
    res.status(404).json({ error: 'অর্ডার পাওয়া যায়নি' });
  }
});

// ১৬. কাস্টমার স্ক্যাম ও ফ্রড চেকার API
app.post('/api/fraud-check', checkAuth, async (req, res) => {
  const { phone } = req.body;
  
  // ১. নিজস্ব ডাটাবেস চেক
  const localOrders = db.orders.filter(o => o.phone === phone);
  const localDelivered = localOrders.filter(o => o.status === 'Delivered' || o.status === 'Confirmed').length;
  const localCancelled = localOrders.filter(o => o.status === 'Cancelled').length;

  // ২. এক্সটার্নাল কুরিয়ার API থাকলে তা কল করা
  if (db.settings.fraudApiKey) {
    try {
      const response = await fetch(`https://bdcourier.com{phone}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${db.settings.fraudApiKey}` }
      });
      const data = await response.json();
      return res.json({ source: 'courier_api', data, local: { total: localOrders.length, delivered: localDelivered, cancelled: localCancelled } });
    } catch (err) {
      // API কাজ না করলে লোকাল ডাটা দেখাবে
    }
  }

  // API Key না থাকলে লোকাল ডাটা ও স্ট্যাটাস রিটার্ন করা
  res.json({
    source: 'local',
    phone,
    local: {
      total: localOrders.length,
      delivered: localDelivered,
      cancelled: localCancelled
    },
    message: db.settings.fraudApiKey ? 'কুরিয়ার ডাটা পাওয়া গেছে' : 'Settings-এ Fraud API Key যোগ করলে সারা দেশের কুরিয়ার হিস্ট্রি দেখাবে।'
  });
});

// সেটিংস আপডেট ও ডাটা ব্যাকআপ
app.post('/api/settings', checkAuth, (req, res) => {
  db.settings = { ...db.settings, ...req.body };
  res.json({ success: true, settings: db.settings });
});

app.get('/api/backup', checkAuth, (req, res) => {
  res.json(db);
});

app.listen(PORT, () => {
  console.log(`BARAKAH AI Server running on port ${PORT}`);
});
