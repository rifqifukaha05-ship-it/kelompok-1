/* ===== My Laundry - autentikasi & role (dipakai semua halaman) =====
   Dua mode:
   - Dengan server (node server.js): login/daftar/keluar lewat server, sesi berupa cookie HttpOnly.
   - Tanpa server (mis. GitHub Pages / buka dari file): mode demo localStorage.
     Password tersimpan apa adanya di browser, jadi JANGAN dipakai untuk produksi. */
(function (w) {
  'use strict';

  var USERS_KEY = 'mylaundry.auth.users.v1';
  var SESSION_KEY = 'mylaundry.auth.session.v1';
  var PORTAL = 'index.html';

  // Folder tiap role (relatif dari root proyek)
  var HOME = {
    superadmin: 'Super%20Admin/super.html',
    admin: 'Admin/Admin.html',
    pengguna: 'Pengguna/index.html'
  };

  // Akun bawaan, bisa diganti
  var SEED = [
    { username: 'superadmin', password: 'super123', name: 'Super Admin', role: 'superadmin' },
    { username: 'admin',      password: 'admin123', name: 'Admin',       role: 'admin' },
    { username: 'pengguna',   password: 'user123',  name: 'Pengguna',    role: 'pengguna' }
  ];

  function read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }
  function write(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } }

  function users() {
    var list = read(USERS_KEY);
    if (!Array.isArray(list) || !list.length) { list = SEED.slice(); write(USERS_KEY, list); }
    return list;
  }

  // Path ke portal dihitung dari lokasi auth.js sendiri, jadi aman dipanggil dari subfolder
  function root() {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/auth\.js(\?.*)?$/, '') : '';
  }
  var ROOT = root();

  // ===== Sambungan ke database (server.js) =====
  // Bila server tidak aktif (mis. dibuka langsung dari file), aplikasi tetap jalan memakai localStorage.
  var SYNC = ['mylaundry.orders.v1', 'mylaundry.admin.orders.v1', 'mylaundry.super.v1'];
  var ONLINE = /^https?:/.test(w.location.protocol);
  function api(method, path, data) {
    if (!ONLINE) return null;
    try {
      var x = new XMLHttpRequest();
      x.open(method, ROOT + 'api/' + path, false);
      x.setRequestHeader('Content-Type', 'application/json');
      x.send(data ? JSON.stringify(data) : null);
      var j = JSON.parse(x.responseText);          // bukan JSON (mis. 404 hosting statis) = tidak ada server
      return j && typeof j === 'object' ? j : null;
    } catch (e) { return null; }
  }
  function push(k, v) {
    try { fetch(ROOT + 'api/store/' + k, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: v }), keepalive: true }); } catch (e) { /* abaikan */ }
  }
  // ===== Status sesi =====
  // SERVER: true bila server.js menjawab. Saat itu server yang menentukan siapa yang login.
  var SERVER = false, cache, checked = false;
  var SESSION_KEYS = [SESSION_KEY, 'mylaundry.admin.session.v1', 'mylaundry.super.session'];

  function wipeLocalSession() {
    try { SESSION_KEYS.forEach(function (k) { localStorage.removeItem(k); }); sessionStorage.removeItem('mylaundry.super.session'); } catch (e) { /* abaikan */ }
  }

  function current() {
    if (checked) return cache;
    checked = true;
    var s = read(SESSION_KEY);
    s = s && s.username && HOME[s.role] ? s : null;
    var me = api('GET', 'me');
    SERVER = !!me;
    if (SERVER) {
      if (me.ok && me.user && HOME[me.user.role]) { s = me.user; write(SESSION_KEY, s); }
      else { s = null; wipeLocalSession(); }
    }
    return (cache = s);
  }
  function resetCheck() { checked = false; cache = undefined; }

  // ===== Sinkronisasi data ke database (hanya saat sudah login lewat server) =====
  (function () {
    if (!current() || !SERVER) return;
    var server = api('GET', 'store');
    if (!server || server.ok === false) return;
    var rawSet = Storage.prototype.setItem;
    SYNC.forEach(function (k) {
      if (server[k] != null) rawSet.call(localStorage, k, server[k]);       // database -> browser
      else { var l = localStorage.getItem(k); if (l) push(k, l); }           // data lama browser -> database
    });
    Storage.prototype.setItem = function (k, v) {                             // browser -> database
      rawSet.call(this, k, v);
      if (this === localStorage && SYNC.indexOf(k) >= 0) push(k, String(v));
    };
    w.addEventListener('load', function () {                                  // isi awal (seed) ikut tersimpan
      SYNC.forEach(function (k) { if (server[k] == null) { var l = localStorage.getItem(k); if (l) push(k, l); } });
    });
  })();

  var Auth = {
    HOME: HOME,

    current: current,

    login: function (username, password) {
      var u = String(username || '').trim().toLowerCase();
      if (!u || !password) return { ok: false, error: 'Username dan password wajib diisi.' };
      var rs = api('POST', 'login', { username: u, password: password });
      if (rs) {
        if (!rs.ok) return { ok: false, error: rs.error || 'Login gagal.' };
        write(SESSION_KEY, rs.user); resetCheck();
        return { ok: true, user: rs.user };
      }
      var found = users().filter(function (x) { return x.username.toLowerCase() === u && x.password === password; })[0];
      if (!found) return { ok: false, error: 'Username atau password salah.' };
      var sess = { username: found.username, name: found.name, role: found.role };
      write(SESSION_KEY, sess); resetCheck();
      return { ok: true, user: sess };
    },

    // Pendaftaran publik hanya untuk role pengguna.
    // Admin dan superadmin tidak bisa dibuat dari sini.
    register: function (name, username, password) {
      var n = String(name || '').trim(), u = String(username || '').trim().toLowerCase();
      password = String(password || '');
      if (!n || !u || !password) return { ok: false, error: 'Semua kolom wajib diisi.' };
      if (!/^[a-z0-9_.]{3,20}$/.test(u)) return { ok: false, error: 'Username 3-20 karakter: huruf kecil, angka, titik, atau garis bawah.' };
      if (password.length < 4) return { ok: false, error: 'Password minimal 4 karakter.' };
      var rs = api('POST', 'register', { name: n, username: u, password: password });
      if (rs) {
        if (!rs.ok) return { ok: false, error: rs.error || 'Pendaftaran gagal.' };
        write(SESSION_KEY, rs.user); resetCheck();
        return { ok: true, user: rs.user };
      }
      var list = users();
      if (list.some(function (x) { return x.username.toLowerCase() === u; })) return { ok: false, error: 'Username sudah dipakai.' };
      list.push({ username: u, password: password, name: n, role: 'pengguna' });
      write(USERS_KEY, list);
      return Auth.login(u, password);
    },

    // Panggil di <head> tiap halaman: Auth.guard(['admin','superadmin'])
    guard: function (allowed) {
      function check() {
        resetCheck();
        var s = current();
        if (!s) { w.location.replace(ROOT + PORTAL); return null; }
        if (allowed.indexOf(s.role) < 0) { w.location.replace(ROOT + HOME[s.role]); return null; }
        return s;
      }
      // Tombol Back setelah keluar akun: periksa ulang saat halaman dipulihkan dari cache browser
      w.addEventListener('pageshow', function (e) { if (e.persisted) check(); });
      var s = check();
      if (!s) document.documentElement.style.visibility = 'hidden';   // jangan tampilkan isi halaman ke yang belum login
      return s;
    },

    goHome: function () {
      resetCheck();
      var s = current();
      w.location.replace(ROOT + (s ? HOME[s.role] : PORTAL));
    },

    logout: function () {
      api('POST', 'logout', {});                          // hapus sesi di server (cookie ikut dihapus)
      wipeLocalSession();
      if (SERVER) {                                       // data hidup di database: jangan tinggalkan salinan di browser bersama
        try { SYNC.forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { /* abaikan */ }
      }
      resetCheck();
      w.location.replace(ROOT + PORTAL);
    }
  };

  w.Auth = Auth;
})(window);
