const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let db = {
  products: [],
  orders: [],
  autoPosts: [],
  settings: {
    defaultProfit: 200,
    insideDhakaDelivery: 70,
    outsideDhakaDelivery: 120,
    fraudApiKey: process.env.FRAUD_API_KEY || '',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    makeWebhookUrl: process.env.MAKE_WEBHOOK_URL || ''
  }
};

const checkAuth = (req, res, next) => {
  const pass = req.headers['x-admin-password'];

  if (ADMIN_PASSWORD && pass === ADMIN_PASSWORD) {
    next();
  } else {
    res.status(401).json({
      error: 'অনুমোদিত পাসওয়ার্ড দিন'
    });
  }
};

app.post('/api/login', (req, res) => {
  const { password } = req.body;

  if (ADMIN_PASSWORD && password === ADMIN_PASSWORD) {
    res.json({
      success: true,
      settings: db.settings
    });
  } else {
    res.status(401).json({
      success: false,
      message: 'ভুল পাসওয়ার্ড!'
    });
  }
});

app.get('/api/dashboard', checkAuth, (req, res) => {
  const totalSales = db.orders
    .filter(o => o.status !== 'Cancelled')
    .reduce((sum, o) => sum + Number(o.totalPrice || 0), 0);

  const totalProfit = db.orders
    .filter(o =>
      o.status === 'Confirmed' || o.status === 'Delivered'
    )
    .reduce((sum, o) => sum + Number(o.profit || 0), 0);

  res.json({
    totalProducts: db.products.length,
    totalOrders: db.orders.length,
    pendingOrders: db.orders.filter(
      o => o.status === 'Pending'
    ).length,
    totalSales,
    totalProfit,
    settings: db.settings
  });
});

async function callGeminiAI(apiKey, promptText) {
  const cleanKey = (apiKey || '').trim();
  const modelName = 'gemini-3.5-flash-lite';

  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey
      },
      body: JSON.stringify({
        contents: [{
          parts: [{ text: promptText }]
        }]
      })
    });

    const data = await response.json();

    if (!response.ok || data.error) {
      return 'গুগল এআই এরর: ' +
        (data.error?.message || `Status ${response.status}`);
    }

    return data?.candidates?.[0]?.content?.parts?.[0]?.text
      || 'AI থেকে কোনো উত্তর আসেনি।';

  } catch (err) {
    return 'নেটওয়ার্ক সংযোগ এরর: ' + err.message;
  }
}

async function fetchFromShopBazar() {
  try {
    const res = await fetch(
      'https://shopbazarbd.com/wp-json/wc/store/products?per_page=10'
    );

    if (res.ok) {
      const items = await res.json();

      if (Array.isArray(items) && items.length > 0) {
        const picked = items[
          Math.floor(Math.random() * items.length)
        ];

        const rawPrice = Number(picked.prices?.price || 500);

        const divisor = picked.prices?.currency_minor_unit
          ? Math.pow(10, picked.prices.currency_minor_unit)
          : 1;

        return {
          name: picked.name || 'প্রিমিয়াম কালেকশন',
          image: picked.images?.[0]?.src || '',
          description: (picked.short_description || '')
            .replace(/<[^>]*>?/gm, '').trim(),
          supplierPrice: Math.round(rawPrice / divisor)
        };
      }
    }
  } catch (e) {
    return null;
  }

  return null;
}

// সকল পণ্য
app.get('/api/products', checkAuth, (req, res) => {
  res.json(db.products);
});

app.get('/api/public/store-products', (req, res) => {
  res.json(db.products.map(p => ({
    id: p.id,
    name: p.name,
    code: p.code,
    sellingPrice: p.sellingPrice,
    sizes: p.sizes,
    colors: p.colors,
    stock: p.stock,
    image: p.image,
    description: p.description
  })));
});

// নতুন পণ্য যোগ
app.post('/api/products', checkAuth, (req, res) => {
  const {
    name, code, supplierPrice, customProfit,
    sizes, colors, stock, image, description
  } = req.body;

  const price = Number(supplierPrice);

  const profit = customProfit !== undefined &&
    customProfit !== ''
    ? Number(customProfit)
    : db.settings.defaultProfit;

  const quantity = Number(stock ?? 10);

  if (!name || supplierPrice === '' ||
      supplierPrice == null ||
      !Number.isFinite(price) || price < 0 ||
      !Number.isFinite(profit) || profit < 0 ||
      !Number.isInteger(quantity) || quantity < 0) {
    return res.status(400).json({
      error: 'পণ্যের নাম, দাম, লাভ ও স্টক সঠিকভাবে দিন।'
    });
  }

  const newProduct = {
    id: Date.now().toString(),
    name,
    code: code || 'BRK-' +
      Math.floor(1000 + Math.random() * 9000),
    supplierPrice: price,
    profit,
    sellingPrice: price + profit,
    sizes: sizes || 'Free Size',
    colors: colors || 'Standard',
    stock: quantity,
    image: image || '',
    description: description || '',
    createdAt: new Date().toLocaleString('bn-BD')
  };

  db.products.unshift(newProduct);

  res.json({
    success: true,
    product: newProduct
  });
});

// পণ্য এডিট
app.put('/api/products/:id', checkAuth, (req, res) => {
  const product = db.products.find(
    p => p.id === req.params.id
  );

  if (!product) {
    return res.status(404).json({
      error: 'পণ্য পাওয়া যায়নি'
    });
  }

  const {
    name, code, supplierPrice, customProfit,
    sizes, colors, stock, image, description
  } = req.body;

  const price = Number(
    supplierPrice ?? product.supplierPrice
  );

  const profit = customProfit === '' ||
    customProfit == null
    ? product.profit
    : Number(customProfit);

  const quantity = Number(stock ?? product.stock);

  if (!Number.isFinite(price) || price < 0 ||
      !Number.isFinite(profit) || profit < 0 ||
      !Number.isInteger(quantity) || quantity < 0) {
    return res.status(400).json({
      error: 'দাম, লাভ ও স্টক সঠিকভাবে দিন।'
    });
  }

  Object.assign(product, {
    name: name ?? product.name,
    code: code ?? product.code,
    supplierPrice: price,
    profit,
    sellingPrice: price + profit,
    sizes: sizes ?? product.sizes,
    colors: colors ?? product.colors,
    stock: quantity,
    image: image ?? product.image,
    description: description ?? product.description
  });

  res.json({
    success: true,
    product
  });
});

// পণ্য ডিলিট
app.delete('/api/products/:id', checkAuth, (req, res) => {
  const index = db.products.findIndex(
    p => p.id === req.params.id
  );

  if (index === -1) {
    return res.status(404).json({
      error: 'পণ্য পাওয়া যায়নি'
    });
  }

  db.products.splice(index, 1);

  res.json({
    success: true,
    message: 'পণ্য ডিলিট হয়েছে'
  });
});

// অর্ডার তালিকা
app.get('/api/orders', checkAuth, (req, res) => {
  res.json(db.orders);
});

// নতুন অর্ডার
app.post('/api/orders', checkAuth, (req, res) => {
  const {
    customerName, phone, address, productName,
    quantity, supplierPrice, customProfit,
    deliveryCharge
  } = req.body;

  const isDuplicate = db.orders.some(o =>
    o.phone === phone &&
    o.productName === productName &&
    o.status !== 'Cancelled'
  );

  const qty = Number(quantity || 1);

  const profitPerItem = customProfit !== undefined &&
    customProfit !== ''
    ? Number(customProfit)
    : db.settings.defaultProfit;

  const totalProfit = profitPerItem * qty;

  const totalPrice =
    (Number(supplierPrice) + profitPerItem) * qty +
    Number(deliveryCharge || 0);

  const newOrder = {
    id: 'ORD-' + Math.floor(10000 + Math.random() * 90000),
    customerName,
    phone,
    address,
    productName,
    quantity: qty,
    supplierPrice: Number(supplierPrice),
    profit: totalProfit,
    deliveryCharge: Number(deliveryCharge || 0),
    totalPrice,
    status: 'Pending',
    isDuplicate,
    createdAt: new Date().toLocaleString('bn-BD')
  };

  db.orders.unshift(newOrder);

  res.json({
    success: true,
    order: newOrder,
    isDuplicate
  });
});

// অর্ডার স্ট্যাটাস পরিবর্তন
app.put('/api/orders/:id', checkAuth, (req, res) => {
  const order = db.orders.find(
    o => o.id === req.params.id
  );

  if (order) {
    order.status = req.body.status;
    res.json({ success: true, order });
  } else {
    res.status(404).json({
      error: 'অর্ডার পাওয়া যায়নি'
    });
  }
});

// বাংলা AI সহকারী — নতুন সালাম নিয়ম
app.post('/api/ai-chat', checkAuth, async (req, res) => {
  const { prompt } = req.body;

  if (!db.settings.geminiApiKey) {
    return res.json({
      reply: 'সেটিংসে Gemini API Key সেভ করুন।'
    });
  }

  const systemPrompt = `
তুমি BARAKAH AI — একটি ইসলামিক ও প্রিমিয়াম
বাংলাদেশি ড্রপশিপিং ব্যবসার ব্যক্তিগত সহকারী।

সালামের নিয়ম:
১. ব্যবহারকারী সালাম না দিলে সালামের উত্তর দেবে না।
২. ব্যবহারকারী সালাম দিলে শুধু একবার উত্তর দেবে।
৩. সাধারণ প্রশ্নের শুরুতে নিজে থেকে সালাম দেবে না।
৪. প্রতিটি উত্তরে সালাম পুনরাবৃত্তি করবে না।
৫. আগের সালামের কারণে নতুন উত্তরে সালাম দেবে না।
৬. ব্যবহারকারী সালাম না দিলে সরাসরি প্রশ্নের উত্তর দেবে।

ব্যবসার নিয়ম:
- প্রতিটি পণ্যে ডিফল্ট ${db.settings.defaultProfit} টাকা লাভ যোগ হয়।
- সুন্দর, স্বাভাবিক বাংলায় উত্তর দেবে।
- সরাসরি প্রশ্নের উত্তর দেবে।
- অপ্রয়োজনীয় কথা বলবে না।
- ব্যবসার কাজে সাহায্য করবে।

ব্যবহারকারীর প্রশ্ন: ${prompt}
`;

  const reply = await callGeminiAI(
    db.settings.geminiApiKey,
    systemPrompt
  );

  res.json({ reply });
});

// অটো-পোস্ট টেস্ট
app.get('/api/auto-730', checkAuth, async (req, res) => {
  let targetProduct = db.products[0];
  const fetched = await fetchFromShopBazar();

  if (fetched) {
    const sellingPrice =
      fetched.supplierPrice + db.settings.defaultProfit;

    targetProduct = {
      id: Date.now().toString(),
      name: fetched.name,
      code: 'BRK-' +
        Math.floor(1000 + Math.random() * 9000),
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

  if (!targetProduct) {
    return res.json({
      status: 'No products found'
    });
  }

  let caption =
    `✨ নতুন কালেকশন: ${targetProduct.name}\n` +
    `💰 মূল্য: মাত্র ৳${targetProduct.sellingPrice}\n` +
    `📦 অর্ডার করতে ইনবক্স করুন!\n` +
    `#BARAKAH #OnlineShoppingBD`;

  if (db.settings.geminiApiKey) {
    caption = await callGeminiAI(
      db.settings.geminiApiKey,
      `বাংলাদেশের প্রিমিয়াম অনলাইন শপ BARAKAH-এর জন্য "${targetProduct.name}" (মূল্য: ${targetProduct.sellingPrice} টাকা) পণ্যটির জন্য একটি আকর্ষণীয় ফেসবুক পোস্ট ও হ্যাশট্যাগ বাংলায় লিখে দাও। সালাম দেওয়ার প্রয়োজন নেই।`
    );
  }

  let sentToMake = false;

  if (db.settings.makeWebhookUrl) {
    try {
      const mRes = await fetch(db.settings.makeWebhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          productName: targetProduct.name,
          price: targetProduct.sellingPrice,
          image: targetProduct.image,
          caption
        })
      });

      if (mRes.ok) sentToMake = true;
    } catch (e) {
      sentToMake = false;
    }
  }

  db.autoPosts.unshift({
    product: targetProduct.name,
    caption,
    sentToMake,
    time: new Date().toLocaleString('bn-BD')
  });

  res.json({
    success: true,
    product: targetProduct.name,
    sentToMake,
    caption
  });
});

// অটো-পোস্ট তালিকা
app.get('/api/auto-posts', checkAuth, (req, res) => {
  res.json(db.autoPosts);
});

// কুরিয়ার যাচাই
app.post('/api/fraud-check', checkAuth, async (req, res) => {
  const { phone } = req.body;

  const localOrders = db.orders.filter(
    o => o.phone === phone
  );

  const localDelivered = localOrders.filter(o =>
    o.status === 'Delivered' || o.status === 'Confirmed'
  ).length;

  const localCancelled = localOrders.filter(o =>
    o.status === 'Cancelled'
  ).length;

  if (db.settings.fraudApiKey) {
    try {
      const response = await fetch(
        `https://bdcourier.com/api/courier-check?phone=${encodeURIComponent(phone)}`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${db.settings.fraudApiKey}`
          }
        }
      );

      if (!response.ok) {
        throw new Error('Courier API error');
      }

      const data = await response.json();

      return res.json({
        source: 'courier_api',
        data,
        local: {
          total: localOrders.length,
          delivered: localDelivered,
          cancelled: localCancelled
        }
      });

    } catch (err) {
      // স্থানীয় অর্ডারের হিসাব দেখাবে
    }
  }

  res.json({
    source: 'local',
    phone,
    local: {
      total: localOrders.length,
      delivered: localDelivered,
      cancelled: localCancelled
    },
    message: 'স্থানীয় অর্ডারের হিসাব দেখানো হচ্ছে।'
  });
});

// সেটিংস
app.post('/api/settings', checkAuth, (req, res) => {
  db.settings = {
    ...db.settings,
    ...req.body
  };

  res.json({
    success: true,
    settings: db.settings
  });
});

// ব্যাকআপ
app.get('/api/backup', checkAuth, (req, res) => {
  res.json(db);
});

app.listen(PORT, () => {
  console.log(`BARAKAH AI running on port ${PORT}`);
});
