import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const db = new DatabaseSync(process.env.DB_FILE || path.join(dir, 'data.db'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS menu(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,category TEXT NOT NULL,description TEXT DEFAULT '',price INTEGER,image TEXT DEFAULT '',available INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY,name TEXT,phone TEXT,date TEXT,time TEXT,guests TEXT,note TEXT,items TEXT,total INTEGER,status TEXT DEFAULT 'pending',created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS offers(id INTEGER PRIMARY KEY,title TEXT NOT NULL,description TEXT DEFAULT '',active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);`);
const q = (sql, ...a) => db.prepare(sql).all(...a), one = (sql, ...a) => db.prepare(sql).get(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
const setSet = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
// seed
if (!one('SELECT 1 x FROM menu')) {
  const seed = JSON.parse((await import('node:fs')).readFileSync(path.join(dir, 'seed.json'), 'utf8'));
  for (const [n, c, p, d] of seed) run('INSERT INTO menu(name,category,price,description) VALUES(?,?,?,?)', n, c, p, d);
}
for (const [k, v] of Object.entries({ whatsapp: '', phone: '', hours: '', address: '37, National Highway, Jagiroad, Assam 782413', maps: 'https://maps.app.goo.gl/ioXTA9SuhdKc2ErVA' }))
  if (!one('SELECT 1 x FROM settings WHERE key=?', k)) setSet(k, v);
// admin password (scrypt)
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const setPw = pw => { const s = crypto.randomBytes(16).toString('hex'); setSet('admin', s + ':' + hashPw(pw, s)); };
if (!one("SELECT 1 x FROM settings WHERE key='admin'")) {
  const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  setPw(pw); if (!process.env.ADMIN_PASSWORD) console.log('\n  Admin password (shown once): ' + pw + '\n');
}
const checkPw = pw => { const [s, h] = one("SELECT value FROM settings WHERE key='admin'").value.split(':'); const a = Buffer.from(hashPw(pw, s)), b = Buffer.from(h); return a.length === b.length && crypto.timingSafeEqual(a, b); };
// sessions: signed cookie
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const mkSession = () => { const e = Date.now() + 12 * 3600e3; return e + '.' + sign(String(e)); };
const authed = req => { const m = /(?:^|; )sp_sess=([^;]+)/.exec(req.headers.cookie || ''); if (!m) return false; const [e, s] = m[1].split('.'); return +e > Date.now() && s && s.length === 64 && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(sign(e))); };
const hits = new Map(); // simple in-memory rate limiter
const limit = (key, max, ms) => { const now = Date.now(), h = (hits.get(key) || []).filter(t => now - t < ms); if (h.length >= max) return false; h.push(now); hits.set(key, h); return true; };
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const app = express(); app.set('trust proxy', 1); app.disable('x-powered-by'); app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' }); next(); });
// ---------- public API
app.get('/api/menu', (req, res) => res.json(q('SELECT name,category,description,price,image,available FROM menu')));
app.get('/api/settings', (req, res) => res.json(Object.fromEntries(q("SELECT key,value FROM settings WHERE key!='admin'").map(r => [r.key, r.value]))));
app.get('/api/offers', (req, res) => res.json(q('SELECT title,description FROM offers WHERE active=1')));
app.post('/api/bookings', (req, res) => {
  if (!limit('b' + req.ip, 10, 3600e3)) return res.status(429).json({ error: 'Too many requests' });
  const b = req.body || {}, name = str(b.name, 80), phone = str(b.phone, 10), date = str(b.date, 10), time = str(b.time, 5), guests = str(String(b.guests ?? ''), 4), note = str(b.note, 300);
  if (name.length < 2 || !/^[6-9]\d{9}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || !/^(\d{1,2}\+?)$/.test(guests)) return res.status(400).json({ error: 'Invalid booking details' });
  if (date < new Date().toISOString().slice(0, 10)) return res.status(400).json({ error: 'Date is in the past' });
  let total = 0; const items = [];
  for (const it of Array.isArray(b.items) ? b.items.slice(0, 40) : []) {
    const m = one('SELECT name,price,available FROM menu WHERE name=?', str(it.name, 80)), qty = Math.min(50, Math.max(1, parseInt(it.qty) || 1));
    if (m && m.available) { items.push({ name: m.name, qty, price: m.price }); total += (m.price || 0) * qty; }   // price always taken from the database
  }
  const r = run('INSERT INTO bookings(name,phone,date,time,guests,note,items,total) VALUES(?,?,?,?,?,?,?,?)', name, phone, date, time, guests, note, JSON.stringify(items), total);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});
// ---------- auth
app.post('/api/login', (req, res) => {
  if (!limit('l' + req.ip, 5, 15 * 60e3)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  if (!checkPw(str(req.body?.password, 200))) return res.status(401).json({ error: 'Wrong password' });
  res.set('Set-Cookie', `sp_sess=${mkSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${req.secure ? '; Secure' : ''}`).json({ ok: true });
});
app.post('/api/logout', (req, res) => res.set('Set-Cookie', 'sp_sess=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0').json({ ok: true }));
const admin = express.Router(); admin.use((req, res, next) => authed(req) ? next() : res.status(401).json({ error: 'Login required' })); app.use('/api/admin', admin);
admin.get('/stats', (req, res) => {
  const t = new Date().toISOString().slice(0, 10);
  res.json({ today: one("SELECT COUNT(*) n FROM bookings WHERE date=? AND status!='cancelled'", t).n, pending: one("SELECT COUNT(*) n FROM bookings WHERE status='pending'").n,
    upcoming: one("SELECT COUNT(*) n FROM bookings WHERE date>=? AND status IN('pending','confirmed')", t).n, preorderToday: one("SELECT COALESCE(SUM(total),0) n FROM bookings WHERE date=? AND status!='cancelled'", t).n, menuItems: one('SELECT COUNT(*) n FROM menu').n });
});
admin.get('/bookings', (req, res) => {
  const d = str(req.query.date, 10), s = str(req.query.status, 12);
  res.json(q(`SELECT * FROM bookings WHERE (?1='' OR date=?1) AND (?2='' OR status=?2) ORDER BY date DESC,time DESC LIMIT 500`, d, s).map(r => ({ ...r, items: JSON.parse(r.items || '[]') })));
});
admin.patch('/bookings/:id', (req, res) => { const s = str(req.body?.status, 12); if (!['pending', 'confirmed', 'completed', 'cancelled'].includes(s)) return res.status(400).json({ error: 'Bad status' }); run('UPDATE bookings SET status=? WHERE id=?', s, +req.params.id); res.json({ ok: true }); });
admin.delete('/bookings/:id', (req, res) => { run('DELETE FROM bookings WHERE id=?', +req.params.id); res.json({ ok: true }); });
admin.get('/menu', (req, res) => res.json(q('SELECT * FROM menu ORDER BY category,name')));
const menuBody = b => ({ name: str(b.name, 80), category: str(b.category, 40), description: str(b.description, 300), price: b.price === '' || b.price == null ? null : Math.max(0, Math.min(100000, parseInt(b.price))), image: /^(https?:\/\/|\/)/.test(str(b.image, 400)) ? str(b.image, 400) : '', available: b.available ? 1 : 0 });
admin.post('/menu', (req, res) => { const m = menuBody(req.body || {}); if (!m.name || !m.category) return res.status(400).json({ error: 'Name and category required' });
  try { const r = run('INSERT INTO menu(name,category,description,price,image,available) VALUES(?,?,?,?,?,?)', m.name, m.category, m.description, m.price, m.image, m.available); res.status(201).json({ id: Number(r.lastInsertRowid) }); } catch { res.status(409).json({ error: 'Item already exists' }); } });
admin.put('/menu/:id', (req, res) => { const m = menuBody(req.body || {}); if (!m.name || !m.category) return res.status(400).json({ error: 'Name and category required' });
  run('UPDATE menu SET name=?,category=?,description=?,price=?,image=?,available=? WHERE id=?', m.name, m.category, m.description, m.price, m.image, m.available, +req.params.id); res.json({ ok: true }); });
admin.delete('/menu/:id', (req, res) => { run('DELETE FROM menu WHERE id=?', +req.params.id); res.json({ ok: true }); });
admin.get('/offers', (req, res) => res.json(q('SELECT * FROM offers ORDER BY id DESC')));
admin.post('/offers', (req, res) => { const t = str(req.body?.title, 80); if (!t) return res.status(400).json({ error: 'Title required' }); run('INSERT INTO offers(title,description) VALUES(?,?)', t, str(req.body?.description, 300)); res.status(201).json({ ok: true }); });
admin.patch('/offers/:id', (req, res) => { run('UPDATE offers SET active=? WHERE id=?', req.body?.active ? 1 : 0, +req.params.id); res.json({ ok: true }); });
admin.delete('/offers/:id', (req, res) => { run('DELETE FROM offers WHERE id=?', +req.params.id); res.json({ ok: true }); });
admin.put('/settings', (req, res) => { for (const k of ['whatsapp', 'phone', 'hours', 'address', 'maps']) if (k in (req.body || {})) setSet(k, str(req.body[k], 300)); res.json({ ok: true }); });
admin.post('/password', (req, res) => { const p = str(req.body?.password, 200); if (p.length < 10) return res.status(400).json({ error: 'Use at least 10 characters' }); setPw(p); res.json({ ok: true }); });
app.use(express.static(path.join(dir, 'public'), { extensions: ['html'] }));
app.listen(PORT, () => console.log(`Satvik Point running on http://localhost:${PORT}  (admin: /admin)`));
