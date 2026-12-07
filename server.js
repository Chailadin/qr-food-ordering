const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const QRCode = require('qrcode');

const app = express();
const PORT = process.env.PORT || 3000;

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
app.use(express.static('public', {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    }
}));

// Anti-Spam Rate Limiter
const requestTracker = new Map();
function orderRateLimiter(req, res, next) {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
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

// Local Fallback Storage
let inMemoryOrders = [];
let nextOrderId = 20;
let isDbConnected = false;

// Aiven Cloud MySQL Pool
const db = mysql.createPool({
    host: process.env.DB_HOST || 'mysql-1c1c57cb-qr-ordering-db.c.aivencloud.com',
    user: process.env.DB_USER || 'avnadmin',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'defaultdb',
    port: process.env.DB_PORT || 12017,
    ssl: { rejectUnauthorized: false },
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000
});

// ELTEO'S Official Menu & Add-ons
let defaultMenu = [
    // SOLO MEALS (With Rice)
    { id: 1, name: 'Sizzling Pork Sisig (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=500&auto=format&fit=crop' },
    { id: 2, name: 'Sizzling Breaded Porkchop (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?w=500&auto=format&fit=crop' },
    { id: 3, name: 'Sizzling Burger Steak (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=500&auto=format&fit=crop' },
    { id: 4, name: 'Sizzling Buffalo Wings (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1608039755401-742074f0548d?w=500&auto=format&fit=crop' },
    { id: 5, name: 'Sizzling Hungarian Sausage (Solo)', price: 150.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1544025162-d76694265947?w=500&auto=format&fit=crop' },
    { id: 6, name: 'Pork Ala King (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?w=500&auto=format&fit=crop' },
    { id: 7, name: 'Chicken Fillet (Solo)', price: 99.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1626645738196-c2a7c87a8f58?w=500&auto=format&fit=crop' },
    { id: 8, name: 'Fried Chicken Barbecue (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1626645738196-c2a7c87a8f58?w=500&auto=format&fit=crop' },
    { id: 9, name: 'Chicken Ala King (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?w=500&auto=format&fit=crop' },
    { id: 10, name: 'Chicken Inasal (Solo)', price: 140.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1598103442097-8b74394b95c6?w=500&auto=format&fit=crop' },
    { id: 11, name: 'Fish Fillet (Solo)', price: 99.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?w=500&auto=format&fit=crop' },
    { id: 12, name: 'Calamares (Solo)', price: 115.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?w=500&auto=format&fit=crop' },
    { id: 13, name: 'Shrimp Tempura (Solo)', price: 120.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1615361200141-f45040f367be?w=500&auto=format&fit=crop' },
    { id: 14, name: 'Rice (Add-On)', price: 20.00, category: 'SOLO MEALS', image_url: 'https://images.unsplash.com/photo-1516684732162-798a0062be99?w=500&auto=format&fit=crop' },

    // PLATTERS (Good for 2-3 persons)
    { id: 15, name: 'Calamares Platter', price: 250.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?w=500&auto=format&fit=crop' },
    { id: 16, name: 'Shrimp Tempura Platter', price: 260.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1615361200141-f45040f367be?w=500&auto=format&fit=crop' },
    { id: 17, name: 'Fish Fillet Platter', price: 225.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?w=500&auto=format&fit=crop' },
    { id: 18, name: 'Sinigang na Baboy Platter', price: 350.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1547592166-23ac45744acd?w=500&auto=format&fit=crop' },
    { id: 19, name: 'Sizzling Sisig Platter', price: 185.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=500&auto=format&fit=crop' },
    { id: 20, name: 'Lumpia Shanghai Platter', price: 180.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1544025162-d76694265947?w=500&auto=format&fit=crop' },
    { id: 21, name: 'Liempo Platter', price: 320.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1529193591184-b1d58069ecdd?w=500&auto=format&fit=crop' },
    { id: 22, name: 'Tinolang Manok Platter', price: 330.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1547592166-23ac45744acd?w=500&auto=format&fit=crop' },
    { id: 23, name: 'Buffalo Wings Platter', price: 330.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1608039755401-742074f0548d?w=500&auto=format&fit=crop' },
    { id: 24, name: 'Fried Chicken Barbecue Platter', price: 350.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1626645738196-c2a7c87a8f58?w=500&auto=format&fit=crop' },
    { id: 25, name: 'Beef Steak Platter', price: 250.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop' },
    { id: 26, name: 'Chopsuey Platter', price: 270.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=500&auto=format&fit=crop' },
    { id: 27, name: 'Bam-e Platter', price: 270.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?w=500&auto=format&fit=crop' },
    { id: 28, name: 'Lomi Platter', price: 200.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?w=500&auto=format&fit=crop' },
    { id: 29, name: 'Rice Platter (Add-On)', price: 150.00, category: 'PLATTERS', image_url: 'https://images.unsplash.com/photo-1516684732162-798a0062be99?w=500&auto=format&fit=crop' },

    // SNACKS & DESSERTS
    { id: 30, name: 'French Fries', price: 55.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=500&auto=format&fit=crop' },
    { id: 31, name: 'French Fries (Cheese / Sour Cream)', price: 60.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=500&auto=format&fit=crop' },
    { id: 32, name: "Elteo's Burger", price: 155.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=500&auto=format&fit=crop' },
    { id: 33, name: "Elteo's Crispy Chicken Burger", price: 155.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1553979459-d2229ba7433b?w=500&auto=format&fit=crop' },
    { id: 34, name: 'Carbonara', price: 180.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1612874742237-6526221588e3?w=500&auto=format&fit=crop' },
    { id: 35, name: 'Fries Overload (Beef/Chicken/Pork)', price: 180.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=500&auto=format&fit=crop' },
    { id: 36, name: 'Nachos Overload (Beef/Chicken/Pork)', price: 200.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1513456852971-30c0b8199d4d?w=500&auto=format&fit=crop' },
    { id: 37, name: 'Halo-halo', price: 95.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1563805042-7684c019e1cb?w=500&auto=format&fit=crop' },
    { id: 38, name: 'Mais Con Yelo', price: 85.00, category: 'SNACKS & DESSERTS', image_url: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?w=500&auto=format&fit=crop' },

    // DRINKS
    { id: 39, name: 'Black Coffee', price: 50.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=500&auto=format&fit=crop' },
    { id: 40, name: 'Cafe Latte', price: 70.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1541167760496-162955ed8a9f?w=500&auto=format&fit=crop' },
    { id: 41, name: 'Chocolate Milk', price: 60.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1542990253-0d0f5be5f0ed?w=500&auto=format&fit=crop' },
    { id: 42, name: 'Matcha Latte', price: 60.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1515823064-d6e0c04616a7?w=500&auto=format&fit=crop' },
    { id: 43, name: 'Citrus Tea (Hot / Healthy Option)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=500&auto=format&fit=crop' },
    { id: 44, name: 'Citrus Tea (Iced / Healthy Option)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=500&auto=format&fit=crop' },
    { id: 45, name: 'Mango Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 46, name: 'Mango Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 47, name: 'Avocado Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 48, name: 'Avocado Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 49, name: 'Cookies & Cream Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 50, name: 'Cookies & Cream Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 51, name: 'Buko Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 52, name: 'Buko Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 53, name: 'Vanilla Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 54, name: 'Vanilla Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 55, name: 'Coffee Crumble Milkshake (Small)', price: 49.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 56, name: 'Coffee Crumble Milkshake (Large)', price: 59.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop' },
    { id: 57, name: 'Iced Tea Pitcher', price: 110.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=500&auto=format&fit=crop' },
    { id: 58, name: 'Cucumber Lemonade Pitcher', price: 110.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?w=500&auto=format&fit=crop' },
    { id: 59, name: 'Mismo', price: 30.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1622483767028-3f66f32aef97?w=500&auto=format&fit=crop' },
    { id: 60, name: 'Softdrinks in Can', price: 55.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1622483767028-3f66f32aef97?w=500&auto=format&fit=crop' },
    { id: 61, name: 'Bottled Water', price: 20.00, category: 'DRINKS', image_url: 'https://images.unsplash.com/photo-1548839140-29a749e1cf4d?w=500&auto=format&fit=crop' }
];

const validAddons = {
    'Extra Rice (+₱20)': 20.00,
    'Extra Cheese (+₱15)': 15.00,
    'Crispy Bacon (+₱25)': 25.00,
    'Extra Cheese': 15.00,
    'Crispy Bacon': 25.00,
    'Upgrade to Large Combo': 45.00
};

// Connect & Sync ELTEO Menu to Aiven Cloud MySQL
db.getConnection((err, conn) => {
    if (err) {
        console.error('❌ Cloud DB connection failed (Local Fallback Mode):', err.message);
        isDbConnected = false;
    } else {
        console.log('✅ Connected to Aiven Cloud MySQL Database!');
        isDbConnected = true;
        conn.query("ALTER TABLE orders ADD COLUMN payment_method VARCHAR(50) DEFAULT 'Cash / Counter'", () => {});
        conn.query("ALTER TABLE orders ADD COLUMN items_summary TEXT NULL", () => {});

        conn.query('SELECT COUNT(*) AS cnt FROM menu', (qErr, rows) => {
            if (!qErr && rows && rows[0].cnt <= 6) {
                conn.query('DELETE FROM menu', () => {
                    const values = defaultMenu.map(m => [m.id, m.name, m.price, m.category, m.image_url]);
                    conn.query('INSERT INTO menu (id, name, price, category, image_url) VALUES ?', [values], () => {
                        console.log('✅ Seeded ELTEO\'S official 61-item menu to Cloud MySQL!');
                    });
                });
            }
            conn.release();
        });
    }
});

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

// Menu Routes (Read, Create, Update, Delete)
app.get('/api/menu', (req, res) => {
    if (!isDbConnected) return res.json(defaultMenu);
    db.query('SELECT * FROM menu ORDER BY id ASC', (err, results) => {
        if (err || !results.length) return res.json(defaultMenu);
        res.json(results);
    });
});

app.post('/api/menu', (req, res) => {
    const name = String(req.body.name || '').trim();
    const price = parseFloat(req.body.price);
    const category = String(req.body.category || 'SOLO MEALS').trim().toUpperCase();
    const image_url = String(req.body.image_url || '').trim() || 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=500&auto=format&fit=crop';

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

app.put('/api/menu/:id', (req, res) => {
    const menuId = parseInt(req.params.id, 10);
    const name = String(req.body.name || '').trim();
    const price = parseFloat(req.body.price);
    const category = String(req.body.category || 'SOLO MEALS').trim().toUpperCase();
    const image_url = String(req.body.image_url || '').trim() || 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=500&auto=format&fit=crop';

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

app.delete('/api/menu/:id', (req, res) => {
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
app.get('/api/orders', (req, res) => {
    if (!isDbConnected) return res.json(inMemoryOrders);
    db.query('SELECT * FROM orders ORDER BY id DESC', (err, results) => {
        if (err) return res.json(inMemoryOrders);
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
    const items = req.body.items || [];
    const rawTotal = parseFloat(req.body.total_amount) || 0;
    const payMethod = req.body.payment_method || 'Cash / Pay at Counter';

    let finalTotal = rawTotal;
    let itemsSummary = 'Standard Meal Order';
    let verifiedItems = items;

    if (Array.isArray(items) && items.length > 0) {
        const verified = await calculateVerifiedOrder(items);
        if (verified.verifiedTotal > 0) {
            finalTotal = verified.verifiedTotal;
            itemsSummary = verified.itemsSummary;
            verifiedItems = verified.verifiedItems;
        }
    }

    if (finalTotal <= 0) {
        return res.status(400).json({ error: 'Invalid order total.' });
    }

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

app.put('/api/orders/:id/status', (req, res) => {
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

// PayMongo Online Checkout Endpoint (Checkout Session + Payment Link Fallback)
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

    let recordedOrderId = Math.floor(1000 + Math.random() * 9000);
    if (isDbConnected) {
        try {
            const [result] = await db.promise().query(
                'INSERT INTO orders (table_number, total_amount, payment_method, items_summary, status) VALUES (?, ?, ?, ?, ?)',
                [tableNum, verifiedTotal, 'Online (PayMongo)', itemsSummary, 'Pending']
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
            payment_method: 'Online (PayMongo)',
            items_summary: itemsSummary,
            status: 'Pending',
            created_at: new Date()
        });
    }

    const authHeader = 'Basic ' + Buffer.from(PAYMONGO_SECRET_KEY + ':').toString('base64');
    const protocol = req.get('x-forwarded-proto') || req.protocol || 'https';
    const host = req.get('host');
    const baseUrl = `${protocol}://${host}`;
    const amountInCentavos = Math.max(100, Math.round(verifiedTotal * 100));
    const description = `ELTEO Table ${tableNum} Order #${recordedOrderId} - ${itemsSummary}`.slice(0, 200);

    const line_items = verifiedItems.map(item => ({
        currency: 'PHP',
        amount: Math.max(100, Math.round(item.price * 100)),
        name: String(item.name).slice(0, 120),
        quantity: item.quantity
    }));

    try {
        // 1. Try PayMongo Checkout Session first
        const checkoutRes = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'Authorization': authHeader
            },
            body: JSON.stringify({
                data: {
                    attributes: {
                        send_email_receipt: false,
                        show_description: true,
                        show_line_items: true,
                        payment_method_types: ['gcash', 'paymaya', 'card'],
                        line_items,
                        description: `ELTEO Table ${tableNum} Order #${recordedOrderId}`,
                        success_url: `${baseUrl}/?table=${tableNum}&status=success&orderId=${recordedOrderId}`,
                        cancel_url: `${baseUrl}/?table=${tableNum}&status=cancelled`
                    }
                }
            })
        });

        const checkoutData = await checkoutRes.json();
        const sessionUrl = checkoutData?.data?.attributes?.checkout_url;

        if (checkoutRes.ok && sessionUrl) {
            return res.json({
                checkout_url: sessionUrl,
                orderId: recordedOrderId
            });
        }

        console.warn('Checkout session fallback to /v1/links:', JSON.stringify(checkoutData));

        // 2. Fallback to PayMongo Payment Links (/v1/links)
        const linkRes = await fetch('https://api.paymongo.com/v1/links', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'Authorization': authHeader
            },
            body: JSON.stringify({
                data: {
                    attributes: {
                        amount: amountInCentavos,
                        description,
                        remarks: `Table ${tableNum} | Order #${recordedOrderId}`
                    }
                }
            })
        });

        const linkData = await linkRes.json();
        const linkUrl = linkData?.data?.attributes?.checkout_url;

        if (linkRes.ok && linkUrl) {
            return res.json({
                checkout_url: linkUrl,
                orderId: recordedOrderId
            });
        }

        const errDetail =
            linkData?.errors?.[0]?.detail ||
            checkoutData?.errors?.[0]?.detail ||
            'Failed to create PayMongo payment link';

        console.error('PayMongo Link Error Details:', JSON.stringify(linkData, null, 2));
        return res.status(linkRes.status || checkoutRes.status || 400).json({
            error: errDetail,
            details: { checkoutData, linkData }
        });
    } catch (error) {
        console.error('PayMongo Checkout Server Error:', error);
        return res.status(500).json({ error: 'Internal server error processing payment' });
    }
});

// QR Code Generator Route
app.get('/qr/:tableNumber', async (req, res) => {
    const tableNumber = parseInt(req.params.tableNumber, 10) || 1;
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