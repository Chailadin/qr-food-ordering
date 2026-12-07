const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const QRCode = require('qrcode');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

// Render is behind a proxy, so req.ip gives the real client IP
app.set('trust proxy', 1);

// Security Headers
app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

app.use(cors());
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    }
}));

// ---------------------------------------------------------------
// Optional admin protection
// Set ADMIN_TOKEN in Render > Environment to turn it ON.
// The admin page must then send header:  x-admin-token: <token>
// If ADMIN_TOKEN is not set, admin routes stay open (old behavior).
// ---------------------------------------------------------------
function requireAdmin(req, res, next) {
    const token = (process.env.ADMIN_TOKEN || '').trim();
    if (!token) return next();
    if (req.headers['x-admin-token'] === token) return next();
    return res.status(401).json({ error: 'Unauthorized' });
}

// Anti-Spam Rate Limiter
const requestTracker = new Map();
function orderRateLimiter(req, res, next) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const windowMs = 60 * 1000;
    const maxRequests = 15;

    const record = requestTracker.get(ip) || { count: 0, startTime: now };
    if (now - record.startTime > windowMs) {
        record.count = 1;
        record.startTime = now;
    } else {
        record.count++;
    }
    requestTracker.set(ip, record);

    if (record.count > maxRequests) {
        return res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
    }
    next();
}

// Clean old rate-limit entries every 5 minutes (prevents memory leak)
setInterval(() => {
    const now = Date.now();
    for (const [ip, rec] of requestTracker.entries()) {
        if (now - rec.startTime > 60 * 1000) requestTracker.delete(ip);
    }
}, 5 * 60 * 1000).unref();

// Local Fallback Storage
let inMemoryOrders = [];
let nextOrderId = 20;
let isDbConnected = false;

// Aiven Cloud MySQL Pool (credentials come from Render Environment Variables)
const hasDbConfig = Boolean(process.env.DB_HOST);
const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'defaultdb',
    port: Number(process.env.DB_PORT) || 3306,
    ssl: { rejectUnauthorized: false },
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000
});

// ELTEO'S Official Menu & Add-ons
const IMG = (id) => `https://images.unsplash.com/photo-${id}?w=500&auto=format&fit=crop`;
const SHAKE = IMG('1572490122747-3968b75cc699');

let defaultMenu = [
    // SOLO MEALS (With Rice)
    { id: 1, name: 'Sizzling Pork Sisig (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: IMG('1555939594-58d7cb561ad1') },
    { id: 2, name: 'Sizzling Breaded Porkchop (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: IMG('1604908176997-125f25cc6f3d') },
    { id: 3, name: 'Sizzling Burger Steak (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: IMG('1568901346375-23c9450c58cd') },
    { id: 4, name: 'Sizzling Buffalo Wings (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: IMG('1608039755401-742074f0548d') },
    { id: 5, name: 'Sizzling Hungarian Sausage (Solo)', price: 150.00, category: 'SOLO MEALS', image_url: IMG('1544025162-d76694265947') },
    { id: 6, name: 'Pork Ala King (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: IMG('1604908176997-125f25cc6f3d') },
    { id: 7, name: 'Chicken Fillet (Solo)', price: 99.00, category: 'SOLO MEALS', image_url: IMG('1626645738196-c2a7c87a8f58') },
    { id: 8, name: 'Fried Chicken Barbecue (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: IMG('1626645738196-c2a7c87a8f58') },
    { id: 9, name: 'Chicken Ala King (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: IMG('1604908176997-125f25cc6f3d') },
    { id: 10, name: 'Chicken Inasal (Solo)', price: 140.00, category: 'SOLO MEALS', image_url: IMG('1598103442097-8b74394b95c6') },
    { id: 11, name: 'Fish Fillet (Solo)', price: 99.00, category: 'SOLO MEALS', image_url: IMG('1519708227418-c8fd9a32b7a2') },
    { id: 12, name: 'Calamares (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: IMG('1599487488170-d11ec9c172f0') },
    { id: 13, name: 'Shrimp Tempura (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: IMG('1615361200141-f45040f367be') },
    { id: 14, name: 'Rice (Add-On)', price: 20.00, category: 'SOLO MEALS', image_url: IMG('1516684732162-798a0062be99') },

    // PLATTERS (Good for 2-3 persons)
    { id: 15, name: 'Calamares Platter', price: 250.00, category: 'PLATTERS', image_url: IMG('1599487488170-d11ec9c172f0') },
    { id: 16, name: 'Shrimp Tempura Platter', price: 260.00, category: 'PLATTERS', image_url: IMG('1615361200141-f45040f367be') },
    { id: 17, name: 'Fish Fillet Platter', price: 225.00, category: 'PLATTERS', image_url: IMG('1519708227418-c8fd9a32b7a2') },
    { id: 18, name: 'Sinigang na Baboy Platter', price: 350.00, category: 'PLATTERS', image_url: IMG('1547592166-23ac45744acd') },
    { id: 19, name: 'Sizzling Sisig Platter', price: 185.00, category: 'PLATTERS', image_url: IMG('1555939594-58d7cb561ad1') },
    { id: 20, name: 'Lumpia Shanghai Platter', price: 180.00, category: 'PLATTERS', image_url: IMG('1544025162-d76694265947') },
    { id: 21, name: 'Liempo Platter', price: 320.00, category: 'PLATTERS', image_url: IMG('1529193591184-b1d58069ecdd') },
    { id: 22, name: 'Tinolang Manok Platter', price: 330.00, category: 'PLATTERS', image_url: IMG('1547592166-23ac45744acd') },
    { id: 23, name: 'Buffalo Wings Platter', price: 330.00, category: 'PLATTERS', image_url: IMG('1608039755401-742074f0548d') },
    { id: 24, name: 'Fried Chicken Barbecue Platter', price: 350.00, category: 'PLATTERS', image_url: IMG('1626645738196-c2a7c87a8f58') },
    { id: 25, name: 'Beef Steak Platter', price: 250.00, category: 'PLATTERS', image_url: IMG('1546069901-ba9599a7e63c') },
    { id: 26, name: 'Chopsuey Platter', price: 270.00, category: 'PLATTERS', image_url: IMG('1512621776951-a57141f2eefd') },
    { id: 27, name: 'Bam-e Platter', price: 270.00, category: 'PLATTERS', image_url: IMG('1569718212165-3a8278d5f624') },
    { id: 28, name: 'Lomi Platter', price: 200.00, category: 'PLATTERS', image_url: IMG('1569718212165-3a8278d5f624') },
    { id: 29, name: 'Rice Platter (Add-On)', price: 150.00, category: 'PLATTERS', image_url: IMG('1516684732162-798a0062be99') },

    // SNACKS & DESSERTS
    { id: 30, name: 'French Fries', price: 55.00, category: 'SNACKS & DESSERTS', image_url: IMG('1573080496219-bb080dd4f877') },
    { id: 31, name: 'French Fries (Cheese / Sour Cream)', price: 60.00, category: 'SNACKS & DESSERTS', image_url: IMG('1573080496219-bb080dd4f877') },
    { id: 32, name: "Elteo's Burger", price: 155.00, category: 'SNACKS & DESSERTS', image_url: IMG('1568901346375-23c9450c58cd') },
    { id: 33, name: "Elteo's Crispy Chicken Burger", price: 155.00, category: 'SNACKS & DESSERTS', image_url: IMG('1553979459-d2229ba7433b') },
    { id: 34, name: 'Carbonara', price: 180.00, category: 'SNACKS & DESSERTS', image_url: IMG('1612874742237-6526221588e3') },
    { id: 35, name: 'Fries Overload (Beef/Chicken/Pork)', price: 180.00, category: 'SNACKS & DESSERTS', image_url: IMG('1573080496219-bb080dd4f877') },
    { id: 36, name: 'Nachos Overload (Beef/Chicken/Pork)', price: 200.00, category: 'SNACKS & DESSERTS', image_url: IMG('1513456852971-30c0b8199d4d') },
    { id: 37, name: 'Halo-halo', price: 95.00, category: 'SNACKS & DESSERTS', image_url: IMG('1563805042-7684c019e1cb') },
    { id: 38, name: 'Mais Con Yelo', price: 85.00, category: 'SNACKS & DESSERTS', image_url: IMG('1488477181946-6428a0291777') },

    // DRINKS
    { id: 39, name: 'Black Coffee', price: 50.00, category: 'DRINKS', image_url: IMG('1509042239860-f550ce710b93') },
    { id: 40, name: 'Cafe Latte', price: 70.00, category: 'DRINKS', image_url: IMG('1541167760496-162955ed8a9f') },
    { id: 41, name: 'Chocolate Milk', price: 60.00, category: 'DRINKS', image_url: IMG('1542990253-0d0f5be5f0ed') },
    { id: 42, name: 'Matcha Latte', price: 60.00, category: 'DRINKS', image_url: IMG('1515823064-d6e0c04616a7') },
    { id: 43, name: 'Citrus Tea (Hot / Healthy Option)', price: 59.00, category: 'DRINKS', image_url: IMG('1556679343-c7306c1976bc') },
    { id: 44, name: 'Citrus Tea (Iced / Healthy Option)', price: 59.00, category: 'DRINKS', image_url: IMG('1556679343-c7306c1976bc') },
    { id: 45, name: 'Mango Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: SHAKE },
    { id: 46, name: 'Mango Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: SHAKE },
    { id: 47, name: 'Avocado Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: SHAKE },
    { id: 48, name: 'Avocado Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: SHAKE },
    { id: 49, name: 'Cookies & Cream Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: SHAKE },
    { id: 50, name: 'Cookies & Cream Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: SHAKE },
    { id: 51, name: 'Buko Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: SHAKE },
    { id: 52, name: 'Buko Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: SHAKE },
    { id: 53, name: 'Vanilla Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: SHAKE },
    { id: 54, name: 'Vanilla Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: SHAKE },
    { id: 55, name: 'Coffee Crumble Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: SHAKE },
    { id: 56, name: 'Coffee Crumble Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: SHAKE },
    { id: 57, name: 'Iced Tea Pitcher', price: 110.00, category: 'DRINKS', image_url: IMG('1556679343-c7306c1976bc') },
    { id: 58, name: 'Cucumber Lemonade Pitcher', price: 110.00, category: 'DRINKS', image_url: IMG('1513558161293-cdaf765ed2fd') },
    { id: 59, name: 'Mismo', price: 30.00, category: 'DRINKS', image_url: IMG('1622483767028-3f66f32aef97') },
    { id: 60, name: 'Softdrinks in Can', price: 55.00, category: 'DRINKS', image_url: IMG('1622483767028-3f66f32aef97') },
    { id: 61, name: 'Bottled Water', price: 20.00, category: 'DRINKS', image_url: IMG('1548839140-29a749e1cf4d') }
];

const DEFAULT_IMAGE = IMG('1555939594-58d7cb561ad1');

const validAddons = {
    'Extra Rice (+₱20)': 20.00,
    'Extra Cheese (+₱15)': 15.00,
    'Crispy Bacon (+₱25)': 25.00,
    'Extra Cheese': 15.00,
    'Crispy Bacon': 25.00,
    'Upgrade to Large Combo': 45.00
};

// Connect & Sync ELTEO Menu to Aiven Cloud MySQL
if (!hasDbConfig) {
    console.warn('⚠️ DB_HOST is not set. Running in Local Fallback Mode (data is lost on restart).');
} else {
    db.getConnection((err, conn) => {
        if (err) {
            console.error('❌ Cloud DB connection failed (Local Fallback Mode):', err.message);
            isDbConnected = false;
        } else {
            console.log('✅ Connected to Aiven Cloud MySQL Database!');
            isDbConnected = true;
            conn.query("ALTER TABLE orders ADD COLUMN payment_method VARCHAR(50) DEFAULT 'Cash / Counter'", () => {});
            conn.query('ALTER TABLE orders ADD COLUMN items_summary TEXT NULL', () => {});

            // Seed menu ONLY when the table is empty
            conn.query('SELECT COUNT(*) AS cnt FROM menu', (qErr, rows) => {
                if (!qErr && rows && rows[0].cnt === 0) {
                    const values = defaultMenu.map(m => [m.id, m.name, m.price, m.category, m.image_url]);
                    conn.query('INSERT INTO menu (id, name, price, category, image_url) VALUES ?', [values], (iErr) => {
                        if (iErr) console.error('Menu seed failed:', iErr.message);
                        else console.log("✅ Seeded ELTEO'S official 61-item menu to Cloud MySQL!");
                    });
                }
                conn.release();
            });
        }
    });
}

// Server-side Price Verification & Summary Builder
async function calculateVerifiedOrder(items) {
    let menuMap = new Map(defaultMenu.map(m => [m.id, m]));

    if (isDbConnected) {
        try {
            const [rows] = await db.promise().query('SELECT id, name, price FROM menu');
            if (rows.length > 0) {
                menuMap = new Map(rows.map(r => [r.id, { id: r.id, name: r.name, price: Number(r.price) }]));
            }
        } catch (e) {
            console.error('Menu verification fallback:', e.message);
        }
    }

    let verifiedTotal = 0;
    const verifiedItems = [];
    const summaryParts = [];

    for (const item of items) {
        const baseId = parseInt(item.baseId || item.id, 10);
        const qty = Math.min(50, Math.max(1, parseInt(item.quantity, 10) || 1));
        const dbProduct = menuMap.get(baseId);

        if (!dbProduct) continue;

        let unitPrice = Number(dbProduct.price);
        let itemLabel = dbProduct.name;

        if (Array.isArray(item.addons) && item.addons.length > 0) {
            const appliedAddons = [];
            for (const addonName of item.addons) {
                if (validAddons[addonName] !== undefined) {
                    unitPrice += validAddons[addonName];
                    appliedAddons.push(addonName);
                }
            }
            if (appliedAddons.length > 0) {
                itemLabel += ` (${appliedAddons.join(', ')})`;
            }
        }

        const lineTotal = unitPrice * qty;
        verifiedTotal += lineTotal;

        verifiedItems.push({
            name: itemLabel,
            price: unitPrice,
            quantity: qty,
            subtotal: lineTotal
        });
        summaryParts.push(`${qty}x ${itemLabel}`);
    }

    return {
        verifiedTotal: Number(verifiedTotal.toFixed(2)),
        verifiedItems,
        itemsSummary: summaryParts.join(', ')
    };
}

// Menu Routes (Read is public; Create, Update, Delete need admin if ADMIN_TOKEN is set)
app.get('/api/menu', (req, res) => {
    if (!isDbConnected) return res.json(defaultMenu);
    db.query('SELECT * FROM menu ORDER BY id ASC', (err, results) => {
        if (err || !results.length) return res.json(defaultMenu);
        res.json(results);
    });
});

app.post('/api/menu', requireAdmin, (req, res) => {
    const name = String(req.body.name || '').trim();
    const price = parseFloat(req.body.price);
    const category = String(req.body.category || 'SOLO MEALS').trim().toUpperCase();
    const image_url = String(req.body.image_url || '').trim() || DEFAULT_IMAGE;

    if (!name || isNaN(price) || price <= 0) {
        return res.status(400).json({ error: 'Valid meal name and price are required.' });
    }

    if (!isDbConnected) {
        const nextId = defaultMenu.length ? Math.max(...defaultMenu.map(m => m.id)) + 1 : 1;
        const newItem = { id: nextId, name, price: Number(price.toFixed(2)), category, image_url };
        defaultMenu.push(newItem);
        return res.json({ message: 'Menu item added!', id: nextId, item: newItem });
    }

    const sql = 'INSERT INTO menu (name, price, category, image_url) VALUES (?, ?, ?, ?)';
    db.query(sql, [name, price.toFixed(2), category, image_url], (err, result) => {
        if (err) {
            console.error('Error adding menu:', err);
            return res.status(500).json({ error: 'Failed to add menu item.' });
        }
        res.json({ message: 'Menu item added!', id: result.insertId });
    });
});

app.put('/api/menu/:id', requireAdmin, (req, res) => {
    const menuId = parseInt(req.params.id, 10);
    const name = String(req.body.name || '').trim();
    const price = parseFloat(req.body.price);
    const category = String(req.body.category || 'SOLO MEALS').trim().toUpperCase();
    const image_url = String(req.body.image_url || '').trim() || DEFAULT_IMAGE;

    if (isNaN(menuId) || !name || isNaN(price) || price <= 0) {
        return res.status(400).json({ error: 'Invalid menu data.' });
    }

    if (!isDbConnected) {
        const idx = defaultMenu.findIndex(m => m.id === menuId);
        if (idx === -1) return res.status(404).json({ error: 'Menu item not found.' });
        defaultMenu[idx] = { ...defaultMenu[idx], name, price: Number(price.toFixed(2)), category, image_url };
        return res.json({ message: 'Menu item updated!' });
    }

    const sql = 'UPDATE menu SET name = ?, price = ?, category = ?, image_url = ? WHERE id = ?';
    db.query(sql, [name, price.toFixed(2), category, image_url, menuId], (err, result) => {
        if (err) {
            console.error('Error updating menu:', err);
            return res.status(500).json({ error: 'Failed to update menu item.' });
        }
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Menu item not found.' });
        res.json({ message: 'Menu item updated!' });
    });
});

app.delete('/api/menu/:id', requireAdmin, (req, res) => {
    const menuId = parseInt(req.params.id, 10);
    if (isNaN(menuId)) return res.status(400).json({ error: 'Invalid menu ID.' });

    if (!isDbConnected) {
        defaultMenu = defaultMenu.filter(m => m.id !== menuId);
        return res.json({ message: 'Menu item deleted!' });
    }

    db.query('DELETE FROM menu WHERE id = ?', [menuId], (err, result) => {
        if (err) {
            console.error('Error deleting menu:', err);
            return res.status(500).json({ error: 'Failed to delete menu item.' });
        }
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Menu item not found.' });
        res.json({ message: 'Menu item deleted!' });
    });
});

// Orders Routes
app.get('/api/orders', requireAdmin, async (req, res) => {
    if (!isDbConnected) {
        await reconcileHostedPayments(inMemoryOrders);
        return res.json(inMemoryOrders);
    }
    db.query('SELECT * FROM orders ORDER BY id DESC', async (err, results) => {
        if (err) return res.json(inMemoryOrders);
        await reconcileHostedPayments(results);
        res.json(results);
    });
});

app.get('/api/orders/:id', (req, res) => {
    const orderId = parseInt(req.params.id, 10);
    if (isNaN(orderId)) return res.status(400).json({ error: 'Invalid Order ID' });

    if (!isDbConnected) {
        const order = inMemoryOrders.find(o => o.id === orderId);
        return order ? res.json(order) : res.status(404).json({ error: 'Order not found' });
    }
    db.query('SELECT * FROM orders WHERE id = ?', [orderId], (err, results) => {
        if (err || results.length === 0) return res.status(404).json({ error: 'Order not found' });
        res.json(results[0]);
    });
});

// Place Cash / Counter or Direct QRPh Order
app.post('/api/orders', orderRateLimiter, async (req, res) => {
    const tableNum = Math.min(99, Math.max(1, parseInt(req.body.table_number, 10) || 1));
    const items = req.body.items;
    const payMethod = String(req.body.payment_method || 'Cash / Pay at Counter').slice(0, 50);

    // Never trust the client total: always rebuild it from server prices
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Cart is empty' });
    }

    const verified = await calculateVerifiedOrder(items);
    if (verified.verifiedTotal <= 0) {
        return res.status(400).json({ error: 'Invalid order total.' });
    }

    const finalTotal = verified.verifiedTotal;
    const itemsSummary = verified.itemsSummary;
    const verifiedItems = verified.verifiedItems;

    if (!isDbConnected) {
        const newOrder = {
            id: nextOrderId++,
            table_number: tableNum,
            total_amount: finalTotal,
            payment_method: payMethod,
            items_summary: itemsSummary,
            status: 'Pending',
            created_at: new Date()
        };
        inMemoryOrders.unshift(newOrder);
        return res.json({
            message: 'Order placed successfully!',
            orderId: newOrder.id,
            verifiedTotal: finalTotal,
            verifiedItems
        });
    }

    const sql = 'INSERT INTO orders (table_number, total_amount, payment_method, items_summary, status) VALUES (?, ?, ?, ?, ?)';
    db.query(sql, [tableNum, finalTotal, payMethod, itemsSummary, 'Pending'], (err, result) => {
        if (err) {
            console.error('Error inserting order:', err);
            return res.status(500).json({ error: 'Failed to place order' });
        }
        res.json({
            message: 'Order placed successfully!',
            orderId: result.insertId,
            verifiedTotal: finalTotal,
            verifiedItems
        });
    });
});

app.put('/api/orders/:id/status', requireAdmin, (req, res) => {
    const allowedStatuses = ['Pending', 'Preparing', 'Completed', 'Cancelled'];
    const { status } = req.body;
    const orderId = parseInt(req.params.id, 10);

    if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid status value' });
    }

    if (!isDbConnected) {
        const order = inMemoryOrders.find(o => o.id === orderId);
        if (order) order.status = status;
        return res.json({ message: 'Status updated successfully' });
    }

    db.query('UPDATE orders SET status = ? WHERE id = ?', [status, orderId], (err) => {
        if (err) return res.status(500).json({ error: 'Failed to update status' });
        res.json({ message: 'Status updated successfully' });
    });
});

// PayMongo QRPh Online Payment (Payment Intent API)
// Works with individual accounts. The button still returns a "checkout_url",
// which now opens our own /pay/:orderId page showing the PayMongo QRPh code.
const paySessions = new Map(); // orderId -> { intentId, qr, amount, table, token, createdAt }
const hostedSessions = new Map(); // orderId -> { sessionId, lastCheck, paid, createdAt } (PayMongo hosted checkout)

setInterval(() => {
    const now = Date.now();
    for (const [id, s] of paySessions.entries()) {
        if (now - s.createdAt > 2 * 60 * 60 * 1000) paySessions.delete(id);
    }
}, 10 * 60 * 1000).unref();

async function paymongoRequest(pathUrl, method, body, authHeader) {
    const r = await fetch('https://api.paymongo.com/v1' + pathUrl, {
        method,
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': authHeader
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
        const err = new Error(data?.errors?.[0]?.detail || `PayMongo responded with ${r.status}`);
        err.raw = data;
        throw err;
    }
    return data;
}

async function markOrderPaid(orderId) {
    const label = 'Online QRPh (PAID)';
    if (isDbConnected) {
        try {
            await db.promise().query('UPDATE orders SET payment_method = ? WHERE id = ?', [label, orderId]);
        } catch (e) {
            console.error('markOrderPaid failed:', e.message);
        }
    } else {
        const o = inMemoryOrders.find(x => x.id === orderId);
        if (o) o.payment_method = label;
    }
}

app.post('/api/create-checkout', orderRateLimiter, async (req, res) => {
    const { items, table_number } = req.body;
    const tableNum = Math.min(99, Math.max(1, parseInt(table_number, 10) || 1));

    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Cart is empty' });
    }

    const { verifiedTotal, verifiedItems, itemsSummary } = await calculateVerifiedOrder(items);
    if (verifiedTotal <= 0) {
        return res.status(400).json({ error: 'Invalid order total' });
    }

    const PAYMONGO_SECRET_KEY = (process.env.PAYMONGO_SECRET_KEY || '').trim();
    if (!PAYMONGO_SECRET_KEY) {
        return res.status(500).json({ error: 'PAYMONGO_SECRET_KEY is not set in Render Environment Variables.' });
    }
    const authHeader = 'Basic ' + Buffer.from(PAYMONGO_SECRET_KEY + ':').toString('base64');

    let recordedOrderId = Math.floor(1000 + Math.random() * 9000);
    if (isDbConnected) {
        try {
            const [result] = await db.promise().query(
                'INSERT INTO orders (table_number, total_amount, payment_method, items_summary, status) VALUES (?, ?, ?, ?, ?)',
                [tableNum, verifiedTotal, 'Online QRPh (Unpaid)', itemsSummary, 'Pending']
            );
            recordedOrderId = result.insertId;
        } catch (e) {
            console.error('DB insert before PayMongo failed:', e.message);
        }
    } else {
        recordedOrderId = nextOrderId++;
        inMemoryOrders.unshift({
            id: recordedOrderId,
            table_number: tableNum,
            total_amount: verifiedTotal,
            payment_method: 'Online QRPh (Unpaid)',
            items_summary: itemsSummary,
            status: 'Pending',
            created_at: new Date()
        });
    }

    const protocol = req.get('x-forwarded-proto') || req.protocol || 'https';
    const baseUrl = `${protocol}://${req.get('host')}`;
    const amountInCentavos = Math.max(100, Math.round(verifiedTotal * 100));
    const description = `ELTEO Table ${tableNum} Order #${recordedOrderId} - ${itemsSummary}`.slice(0, 200);

    try {
        // A. PayMongo hosted checkout page: customer is redirected to PayMongo's own site.
        //    Methods come from PAYMONGO_METHODS (default: qrph).
        try {
            const methods = (process.env.PAYMONGO_METHODS || 'qrph')
                .split(',').map(m => m.trim()).filter(Boolean);
            const line_items = verifiedItems.map(item => ({
                currency: 'PHP',
                amount: Math.max(100, Math.round(item.price * 100)),
                name: String(item.name).slice(0, 120),
                quantity: item.quantity
            }));
            const session = await paymongoRequest('/checkout_sessions', 'POST', {
                data: { attributes: {
                    send_email_receipt: false,
                    show_description: true,
                    show_line_items: true,
                    payment_method_types: methods,
                    line_items,
                    description: `ELTEO Table ${tableNum} Order #${recordedOrderId}`,
                    success_url: `${baseUrl}/?table=${tableNum}&status=success&orderId=${recordedOrderId}`,
                    cancel_url: `${baseUrl}/?table=${tableNum}&status=cancelled`
                } }
            }, authHeader);
            const sessionUrl = session?.data?.attributes?.checkout_url;
            if (sessionUrl) {
                hostedSessions.set(String(recordedOrderId), { sessionId: session.data.id, lastCheck: 0, paid: false, createdAt: Date.now() });
                return res.json({ checkout_url: sessionUrl, orderId: recordedOrderId });
            }
        } catch (e) {
            console.warn('PayMongo hosted checkout failed, using our own QR page:', e.message, JSON.stringify(e.raw || {}));
        }

        // B. Fallback: our own QR page (Payment Intent + QRPh)
        // 1. Payment Intent
        const intent = await paymongoRequest('/payment_intents', 'POST', {
            data: { attributes: {
                amount: amountInCentavos,
                currency: 'PHP',
                payment_method_allowed: ['qrph'],
                description
            } }
        }, authHeader);
        const intentId = intent.data.id;
        const clientKey = intent.data.attributes.client_key;

        // 2. QRPh Payment Method
        const pm = await paymongoRequest('/payment_methods', 'POST', {
            data: { attributes: { type: 'qrph' } }
        }, authHeader);

        // 3. Attach -> returns the QR code
        const attached = await paymongoRequest(`/payment_intents/${intentId}/attach`, 'POST', {
            data: { attributes: { payment_method: pm.data.id, client_key: clientKey } }
        }, authHeader);

        const qrRaw = attached?.data?.attributes?.next_action?.code?.image_url;
        if (!qrRaw) throw new Error('PayMongo did not return a QR code.');
        const qr = qrRaw.startsWith('data:') ? qrRaw : `data:image/png;base64,${qrRaw}`;

        const token = crypto.randomBytes(16).toString('hex');
        paySessions.set(String(recordedOrderId), {
            intentId, qr, amount: verifiedTotal, table: tableNum, token, createdAt: Date.now()
        });

        return res.json({
            checkout_url: `${baseUrl}/pay/${recordedOrderId}?t=${token}`,
            orderId: recordedOrderId
        });
    } catch (error) {
        console.error('PayMongo QRPh Error:', error.message, JSON.stringify(error.raw || {}));
        return res.status(502).json({ error: `PayMongo error: ${error.message}` });
    }
});

// Asks PayMongo if a hosted checkout session was paid; marks the order as PAID if yes
async function checkHostedPaid(orderId, authHeader) {
    const s = hostedSessions.get(String(orderId));
    if (!s) return false;
    if (s.paid) return true;
    try {
        const r = await paymongoRequest(`/checkout_sessions/${s.sessionId}`, 'GET', null, authHeader);
        const attrs = r?.data?.attributes || {};
        const payments = Array.isArray(attrs.payments) ? attrs.payments : [];
        const paid = payments.some(p => p?.attributes?.status === 'paid')
            || attrs.payment_intent?.attributes?.status === 'succeeded';
        if (paid) {
            s.paid = true;
            await markOrderPaid(parseInt(orderId, 10));
        }
        return paid;
    } catch (e) {
        console.error('checkHostedPaid failed:', e.message);
        return false;
    }
}

// Used by the staff order list: auto-fixes "Unpaid" labels once PayMongo says paid
async function reconcileHostedPayments(rows) {
    const key = (process.env.PAYMONGO_SECRET_KEY || '').trim();
    if (!key || !Array.isArray(rows)) return;
    const authHeader = 'Basic ' + Buffer.from(key + ':').toString('base64');
    const now = Date.now();
    const jobs = [];
    for (const o of rows) {
        const s = hostedSessions.get(String(o.id));
        if (!s || s.paid) continue;
        if (!String(o.payment_method || '').includes('Unpaid')) continue;
        if (now - s.lastCheck < 10000) continue; // at most once every 10s per order
        s.lastCheck = now;
        jobs.push(checkHostedPaid(o.id, authHeader).then(paid => {
            if (paid) o.payment_method = 'Online QRPh (PAID)';
        }));
    }
    await Promise.all(jobs);
}

// The customer page calls this after returning from PayMongo
app.get('/api/verify-payment/:orderId', orderRateLimiter, async (req, res) => {
    const key = (process.env.PAYMONGO_SECRET_KEY || '').trim();
    if (!key) return res.json({ paid: false });
    const authHeader = 'Basic ' + Buffer.from(key + ':').toString('base64');
    const paid = await checkHostedPaid(req.params.orderId, authHeader);
    res.json({ paid });
});

setInterval(() => {
    const now = Date.now();
    for (const [id, h] of hostedSessions.entries()) {
        if (now - h.createdAt > 24 * 60 * 60 * 1000) hostedSessions.delete(id);
    }
}, 60 * 60 * 1000).unref();

// Payment status (polled by the pay page)
app.get('/api/pay-status/:orderId', async (req, res) => {
    const s = paySessions.get(String(req.params.orderId));
    if (!s || s.token !== req.query.t) return res.status(404).json({ error: 'Payment session not found' });

    const PAYMONGO_SECRET_KEY = (process.env.PAYMONGO_SECRET_KEY || '').trim();
    const authHeader = 'Basic ' + Buffer.from(PAYMONGO_SECRET_KEY + ':').toString('base64');

    try {
        const intent = await paymongoRequest(`/payment_intents/${s.intentId}`, 'GET', null, authHeader);
        const status = intent.data.attributes.status;
        if (status === 'succeeded') {
            if (!s.paid) {
                s.paid = true;
                await markOrderPaid(parseInt(req.params.orderId, 10));
            }
            return res.json({ status: 'paid' });
        }
        // QR expires after 30 minutes
        if (Date.now() - s.createdAt > 30 * 60 * 1000) return res.json({ status: 'expired' });
        return res.json({ status: 'pending' });
    } catch (e) {
        console.error('pay-status error:', e.message);
        return res.json({ status: 'pending' });
    }
});

// Hosted QR payment page
app.get('/pay/:orderId', (req, res) => {
    const orderId = String(req.params.orderId);
    const s = paySessions.get(orderId);
    if (!s || s.token !== req.query.t) {
        return res.status(404).send('Payment session expired or not found. Please go back and try again.');
    }

    const cfg = JSON.stringify({
        orderId,
        token: s.token,
        table: s.table
    });

    res.set('Cache-Control', 'no-store');
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ELTEO — Pay with QRPh</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0d0808;color:#fff;font-family:system-ui,Segoe UI,Arial,sans-serif}
  .card{background:#1a1212;border-radius:20px;padding:28px;max-width:360px;width:90%;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5)}
  h1{margin:0 0 4px;font-size:22px}
  .amt{font-size:34px;font-weight:800;margin:8px 0 16px}
  .qr{background:#fff;border-radius:14px;padding:12px;display:inline-block}
  .qr img{width:260px;height:260px;display:block}
  #msg{margin-top:16px;font-size:15px;color:#ccc}
  .ok{color:#4ade80!important;font-weight:700}
  .bad{color:#f87171!important;font-weight:700}
  a{color:#f87171}
</style>
</head>
<body>
<div class="card">
  <h1>ELTEO — Order #${orderId}</h1>
  <div>Table ${Number(s.table)}</div>
  <div class="amt">₱${Number(s.amount).toFixed(2)}</div>
  <div class="qr"><img id="qrimg" alt="QRPh code"></div>
  <div id="msg">Scan with GCash, Maya, or any bank app. Waiting for payment...</div>
  <p><a href="/?table=${Number(s.table)}">Back to menu</a></p>
</div>
<script>
  const CFG = ${cfg};
  document.getElementById('qrimg').src = ${JSON.stringify(s.qr)};
  const msg = document.getElementById('msg');
  const timer = setInterval(async () => {
    try {
      const r = await fetch('/api/pay-status/' + CFG.orderId + '?t=' + CFG.token);
      const d = await r.json();
      if (d.status === 'paid') {
        clearInterval(timer);
        msg.className = 'ok';
        msg.textContent = 'Payment received! Redirecting...';
        setTimeout(() => {
          location.href = '/?table=' + CFG.table + '&status=success&orderId=' + CFG.orderId;
        }, 1500);
      } else if (d.status === 'expired') {
        clearInterval(timer);
        msg.className = 'bad';
        msg.textContent = 'QR expired. Please go back and try again.';
      }
    } catch (e) {}
  }, 3000);
</script>
</body>
</html>`);
});

// ---------------------------------------------------------------
// Manual GCash / Maya payment (customer sends money to the owner's number)
// Numbers live in Render > Environment (NOT in the code):
//   MANUAL_GCASH_NUMBER, MANUAL_GCASH_NAME, MANUAL_MAYA_NUMBER, MANUAL_MAYA_NAME
// Payment is NOT verified automatically: cashier checks SMS/app, then marks it paid.
// ---------------------------------------------------------------
function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

const manualSessions = new Map(); // orderId -> { method, amount, table, token, createdAt }

setInterval(() => {
    const now = Date.now();
    for (const [id, s] of manualSessions.entries()) {
        if (now - s.createdAt > 6 * 60 * 60 * 1000) manualSessions.delete(id);
    }
}, 30 * 60 * 1000).unref();

function getManualAccount(method) {
    if (method === 'gcash') {
        return {
            label: 'GCash',
            number: (process.env.MANUAL_GCASH_NUMBER || '').trim(),
            name: (process.env.MANUAL_GCASH_NAME || '').trim()
        };
    }
    if (method === 'maya') {
        return {
            label: 'Maya',
            number: (process.env.MANUAL_MAYA_NUMBER || '').trim(),
            name: (process.env.MANUAL_MAYA_NAME || '').trim()
        };
    }
    return null;
}

// Tells the frontend which manual methods are configured
app.get('/api/manual-methods', (req, res) => {
    res.json({
        gcash: Boolean(getManualAccount('gcash').number),
        maya: Boolean(getManualAccount('maya').number)
    });
});

// Creates the order and returns the URL of the manual payment page
app.post('/api/create-manual-payment', orderRateLimiter, async (req, res) => {
    const method = String(req.body.method || '').toLowerCase();
    const account = getManualAccount(method);
    if (!account) return res.status(400).json({ error: 'Invalid payment method.' });
    if (!account.number) {
        return res.status(400).json({ error: `${account.label} number is not set in Render Environment.` });
    }

    const tableNum = Math.min(99, Math.max(1, parseInt(req.body.table_number, 10) || 1));
    const items = req.body.items;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Cart is empty' });
    }

    const { verifiedTotal, itemsSummary } = await calculateVerifiedOrder(items);
    if (verifiedTotal <= 0) return res.status(400).json({ error: 'Invalid order total' });

    const payLabel = `${account.label} (Manual - Unverified)`;
    let orderId;

    if (isDbConnected) {
        try {
            const [result] = await db.promise().query(
                'INSERT INTO orders (table_number, total_amount, payment_method, items_summary, status) VALUES (?, ?, ?, ?, ?)',
                [tableNum, verifiedTotal, payLabel, itemsSummary, 'Pending']
            );
            orderId = result.insertId;
        } catch (e) {
            console.error('Manual payment order insert failed:', e.message);
            return res.status(500).json({ error: 'Failed to place order' });
        }
    } else {
        orderId = nextOrderId++;
        inMemoryOrders.unshift({
            id: orderId,
            table_number: tableNum,
            total_amount: verifiedTotal,
            payment_method: payLabel,
            items_summary: itemsSummary,
            status: 'Pending',
            created_at: new Date()
        });
    }

    const token = crypto.randomBytes(16).toString('hex');
    manualSessions.set(String(orderId), {
        method, amount: verifiedTotal, table: tableNum, token, createdAt: Date.now()
    });

    const protocol = req.get('x-forwarded-proto') || req.protocol || 'https';
    const baseUrl = `${protocol}://${req.get('host')}`;
    res.json({
        checkout_url: `${baseUrl}/pay-manual/${orderId}?t=${token}`,
        orderId
    });
});

// Manual payment instructions page
app.get('/pay-manual/:orderId', (req, res) => {
    const orderId = String(req.params.orderId);
    const s = manualSessions.get(orderId);
    if (!s || s.token !== req.query.t) {
        return res.status(404).send('Payment session expired or not found. Please go back and try again.');
    }
    const account = getManualAccount(s.method);

    res.set('Cache-Control', 'no-store');
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ELTEO — Pay with ${escapeHtml(account.label)}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0d0808;color:#fff;font-family:system-ui,Segoe UI,Arial,sans-serif}
  .card{background:#1a1212;border-radius:20px;padding:28px;max-width:380px;width:90%;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5)}
  h1{margin:0 0 4px;font-size:22px}
  .amt{font-size:34px;font-weight:800;margin:8px 0 16px}
  .box{background:#2a1c1c;border-radius:14px;padding:16px;margin:12px 0}
  .num{font-size:26px;font-weight:800;letter-spacing:1px}
  .small{font-size:14px;color:#ccc}
  button{background:#e4002b;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-size:15px;font-weight:700;cursor:pointer;margin-top:8px}
  a{color:#f87171}
</style>
</head>
<body>
<div class="card">
  <h1>ELTEO — Order #${escapeHtml(orderId)}</h1>
  <div class="small">Table ${Number(s.table)}</div>
  <div class="amt">₱${Number(s.amount).toFixed(2)}</div>
  <div class="box">
    <div class="small">Send exactly this amount via <b>${escapeHtml(account.label)}</b> to:</div>
    <div class="num" id="num">${escapeHtml(account.number)}</div>
    ${account.name ? `<div class="small">${escapeHtml(account.name)}</div>` : ''}
    <button onclick="navigator.clipboard && navigator.clipboard.writeText(document.getElementById('num').textContent)">Copy number</button>
  </div>
  <p class="small">In the message/notes, write <b>Order #${escapeHtml(orderId)}</b>.<br>
  Then show your receipt to the cashier. Your order will be confirmed once the payment is checked.</p>
  <p><a href="/?table=${Number(s.table)}&status=success&orderId=${escapeHtml(orderId)}">I have paid</a> &nbsp;|&nbsp; <a href="/?table=${Number(s.table)}">Back to menu</a></p>
</div>
</body>
</html>`);
});

// Admin: cashier confirms a manual payment
app.put('/api/orders/:id/paid', requireAdmin, async (req, res) => {
    const orderId = parseInt(req.params.id, 10);
    if (isNaN(orderId)) return res.status(400).json({ error: 'Invalid Order ID' });

    if (!isDbConnected) {
        const o = inMemoryOrders.find(x => x.id === orderId);
        if (!o) return res.status(404).json({ error: 'Order not found' });
        o.payment_method = String(o.payment_method).replace('Unverified', 'PAID');
        return res.json({ message: 'Marked as paid' });
    }
    try {
        const [r] = await db.promise().query(
            "UPDATE orders SET payment_method = REPLACE(payment_method, 'Unverified', 'PAID') WHERE id = ?",
            [orderId]
        );
        if (r.affectedRows === 0) return res.status(404).json({ error: 'Order not found' });
        res.json({ message: 'Marked as paid' });
    } catch (e) {
        console.error('Mark paid failed:', e.message);
        res.status(500).json({ error: 'Failed to update payment' });
    }
});

// QR Code Generator Route
app.get('/qr/:tableNumber', async (req, res) => {
    const tableNumber = Math.min(99, Math.max(1, parseInt(req.params.tableNumber, 10) || 1));
    const baseUrl = process.env.BASE_URL || 'https://qr-food-ordering-app.onrender.com';
    const targetUrl = `${baseUrl}/?table=${tableNumber}`;

    try {
        const qrBuffer = await QRCode.toBuffer(targetUrl);
        res.type('png');
        res.send(qrBuffer);
    } catch (err) {
        console.error('QR Generation Error:', err);
        res.status(500).send('Error generating QR Code');
    }
});

app.listen(PORT, '0.0.0.0', () => {
    const baseUrl = process.env.BASE_URL || 'https://qr-food-ordering-app.onrender.com';
    console.log(`\n==================================================`);
    console.log(`ELTEO Server running locally on: http://localhost:${PORT}`);
    console.log(`Live Render Production URL: ${baseUrl}`);
    console.log(`==================================================\n`);
});
