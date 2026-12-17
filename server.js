// My Laundry - server (Node 22+, tanpa dependensi). Jalankan: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const PORT = process.env.PORT || 3000, ROOT = __dirname;
const db = new DatabaseSync(process.env.DB_PATH || path.join(ROOT, 'laundry.db'));
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'pengguna');
CREATE TABLE IF NOT EXISTS services(id TEXT PRIMARY KEY, nama TEXT NOT NULL, deskripsi TEXT, harga_per_kg INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mitra(id INTEGER PRIMARY KEY, nama TEXT NOT NULL, hp TEXT, alamat TEXT, status TEXT DEFAULT 'Aktif');
CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY, nama TEXT NOT NULL, email TEXT, role TEXT, status TEXT DEFAULT 'Aktif', mitra_id INTEGER REFERENCES mitra(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), mitra_id INTEGER REFERENCES mitra(id) ON DELETE SET NULL, service_id TEXT REFERENCES services(id), customer TEXT, phone TEXT, layanan_nama TEXT, kg INTEGER, total INTEGER, catatan TEXT, metode TEXT DEFAULT 'qris', status TEXT DEFAULT 'menunggu', note_status TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS order_steps(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, tahap INTEGER NOT NULL CHECK(tahap BETWEEN 1 AND 4), waktu TEXT, UNIQUE(order_id,tahap));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);`);

const hash = (pw, salt) => { salt = salt || crypto.randomBytes(8).toString('hex'); return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex'); };
const verify = (pw, h) => {
  const a = Buffer.from(hash(pw, h.split(':')[0])), b = Buffer.from(h);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
if (!db.prepare('SELECT COUNT(*) c FROM users').get().c) {
  const u = db.prepare('INSERT INTO users(username,password_hash,name,role) VALUES(?,?,?,?)');
  [['superadmin','super123','Super Admin','superadmin'],['admin','admin123','Admin','admin'],['pengguna','user123','Pengguna','pengguna']].forEach(a => u.run(a[0], hash(a[1]), a[2], a[3]));
}
if (!db.prepare('SELECT COUNT(*) c FROM services').get().c) {
  const s = db.prepare('INSERT INTO services VALUES(?,?,?,?)');
  s.run('paket','Paket lengkap','Siap pakai rapi dan wangi',3000); s.run('cuci','Cuci + Setrika','Dicuci bersih lalu dikeringkan',2500); s.run('setrika','Setrika saja','Untuk pakaian yang sudah bersih',1500);
}

// Kunci localStorage yang disinkronkan ke database (sesi login tetap lokal di tiap browser)
const KEYS = ['mylaundry.orders.v1', 'mylaundry.admin.orders.v1', 'mylaundry.super.v1'];
const tx = fn => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
const svcId = n => { n = String(n || '').toLowerCase(); return n.includes('paket') ? 'paket' : n.includes('setrika') && !n.includes('cuci') ? 'setrika' : n.includes('cuci') ? 'cuci' : null; };

function project(key, v) {
  if (key === 'mylaundry.super.v1') tx(() => {
    db.exec('DELETE FROM admins; DELETE FROM mitra');
    const m = db.prepare('INSERT INTO mitra VALUES(?,?,?,?,?)'), a = db.prepare('INSERT INTO admins VALUES(?,?,?,?,?,NULL)');
    (v.data || []).forEach(x => m.run(x.id, x.nama, x.hp || '', x.alamat || '', x.status || 'Aktif'));
    (v.admins || []).forEach(x => a.run(x.id, x.nama, x.email || '', x.role || 'Admin', x.status || 'Aktif'));
    const s = db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)');
    Object.keys(v.settings || {}).forEach(k => s.run(k, String(v.settings[k])));
  });
  if (key === 'mylaundry.admin.orders.v1') tx(() => {
    db.exec('DELETE FROM order_steps; DELETE FROM orders');
    const o = db.prepare('INSERT INTO orders(id,service_id,customer,phone,layanan_nama,kg,total,catatan,status,note_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    const st = db.prepare('INSERT INTO order_steps(order_id,tahap,waktu) VALUES(?,?,?)');
    (v || []).forEach(x => {
      o.run(x.id, svcId(x.layananNama), x.customer || '', x.phone || '', x.layananNama || '', x.kg || 0, x.total || 0, x.catatan || '', x.status || 'menunggu', x.noteStatus || '', new Date(x.createdAt || Date.now()).toISOString());
      (x.steps || []).forEach((w, i) => st.run(x.id, i + 1, w || null));
    });
  });
}


// ===== Sesi login (cookie HttpOnly, disimpan di SQLite) =====
const COOKIE = 'ml_sid', SESSION_MS = 7 * 24 * 3600 * 1000;
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
const cookieOf = req => { const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + COOKIE + '=([a-f0-9]{64})')); return m ? m[1] : null; };
const setCookie = (res, token, maxAgeSec) => res.setHeader('Set-Cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAgeSec);
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, userId, Date.now() + SESSION_MS);
  setCookie(res, token, SESSION_MS / 1000);
}
function sessionUser(req) {
  const t = cookieOf(req); if (!t) return null;
  const u = db.prepare('SELECT u.id,u.username,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?').get(t, Date.now());
  return u || null;
}
// Batasi percobaan login salah per IP (5 kali / 5 menit)
const attempts = new Map();
const blocked = ip => { const a = attempts.get(ip); return !!a && a.n >= 5 && Date.now() - a.t < 300000; };
const fail = ip => { const a = attempts.get(ip); attempts.set(ip, a && Date.now() - a.t < 300000 ? { n: a.n + 1, t: a.t } : { n: 1, t: Date.now() }); };

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 5e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch (e) { r({}); } }); });
const safeUser = u => ({ username: u.username, name: u.name, role: u.role });
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = decodeURIComponent(url.pathname);
  try {
    const ip = req.socket.remoteAddress || '';
    if (p === '/api/me' && req.method === 'GET') {
      const u = sessionUser(req);
      return json(res, 200, u ? { ok: true, user: safeUser(u) } : { ok: false });
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (blocked(ip)) return json(res, 429, { ok: false, error: 'Terlalu banyak percobaan. Coba lagi dalam 5 menit.' });
      const b = await body(req), name = String(b.username || '').trim().toLowerCase();
      if (!name || !b.password) return json(res, 200, { ok: false, error: 'Username dan password wajib diisi.' });
      const u = db.prepare('SELECT * FROM users WHERE username=?').get(name);
      if (!u || !verify(String(b.password), u.password_hash)) { fail(ip); return json(res, 200, { ok: false, error: 'Username atau password salah.' }); }
      attempts.delete(ip);
      startSession(res, u.id);
      return json(res, 200, { ok: true, user: safeUser(u) });
    }
    if (p === '/api/register' && req.method === 'POST') {
      const b = await body(req), n = String(b.name || '').trim(), u = String(b.username || '').trim().toLowerCase(), pw = String(b.password || '');
      if (!n || !u || !pw) return json(res, 200, { ok: false, error: 'Semua kolom wajib diisi.' });
      if (!/^[a-z0-9_.]{3,20}$/.test(u)) return json(res, 200, { ok: false, error: 'Username 3-20 karakter: huruf kecil, angka, titik, atau garis bawah.' });
      if (pw.length < 4) return json(res, 200, { ok: false, error: 'Password minimal 4 karakter.' });
      if (db.prepare('SELECT 1 FROM users WHERE username=?').get(u)) return json(res, 200, { ok: false, error: 'Username sudah dipakai.' });
      const r = db.prepare('INSERT INTO users(username,password_hash,name,role) VALUES(?,?,?,?)').run(u, hash(pw), n.slice(0, 60), 'pengguna');
      startSession(res, Number(r.lastInsertRowid));
      return json(res, 200, { ok: true, user: { username: u, name: n.slice(0, 60), role: 'pengguna' } });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const t = cookieOf(req);
      if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
      setCookie(res, '', 0);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/store' && req.method === 'GET') {
      if (!sessionUser(req)) return json(res, 401, { ok: false, error: 'Belum login.' });
      const out = {}; db.prepare('SELECT key,value FROM kv').all().forEach(r => { out[r.key] = r.value; });
      return json(res, 200, out);
    }
    if (p.startsWith('/api/store/') && req.method === 'PUT') {
      const me = sessionUser(req);
      if (!me) return json(res, 401, { ok: false, error: 'Belum login.' });
      const key = p.slice(11), b = await body(req);
      const need = { 'mylaundry.orders.v1': ['pengguna', 'admin', 'superadmin'], 'mylaundry.admin.orders.v1': ['admin', 'superadmin'], 'mylaundry.super.v1': ['superadmin'] }[key];
      if (need && need.indexOf(me.role) < 0) return json(res, 403, { ok: false, error: 'Tidak punya akses.' });
      if (KEYS.indexOf(key) < 0 || typeof b.value !== 'string') return json(res, 400, { ok: false });
      const parsed = JSON.parse(b.value);
      db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?,?)').run(key, b.value, new Date().toISOString());
      project(key, parsed);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/tables') {
      const me = sessionUser(req);
      if (!me) return json(res, 401, { ok: false, error: 'Belum login.' });
      if (me.role === 'pengguna') return json(res, 403, { ok: false, error: 'Tidak punya akses.' });
      const q = t => db.prepare('SELECT * FROM ' + t).all(), users = db.prepare('SELECT id,username,name,role FROM users').all();
      return json(res, 200, { users, services: q('services'), mitra: q('mitra'), admins: q('admins'), orders: q('orders'), order_steps: q('order_steps'), settings: q('settings') });
    }
    // File statis
    let f = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (!f.startsWith(ROOT + path.sep) && f !== ROOT || /server\.js$|package(-lock)?\.json$|(^|[\\/])\./.test(path.relative(ROOT, f)) || !MIME[path.extname(f)] || !fs.existsSync(f)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)], 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(res);
  } catch (e) { json(res, 500, { ok: false, error: String(e.message) }); }
}).listen(PORT, () => console.log('My Laundry berjalan di http://localhost:' + PORT));
