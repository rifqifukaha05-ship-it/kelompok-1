# My Laundry

Aplikasi pemesanan laundry dengan tiga peran: **Pengguna**, **Admin/Mitra**, dan **Super Admin**.
Dibuat dengan HTML, CSS, JavaScript, dan Node.js + SQLite bawaan. **Tanpa `npm install`.**

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

## Menjalankan

Butuh [Node.js](https://nodejs.org) 22.5 atau lebih baru.

```bash
git clone <url-repo-kamu>
cd <nama-repo>
node server.js        # atau: npm start  (di Windows: klik Jalankan.bat)
```

- Aplikasi: http://localhost:3000
- Isi database: http://localhost:3000/database.html (hanya untuk Admin / Super Admin yang sudah login)
- Port lain: `PORT=8080 node server.js`
- Database `laundry.db` (SQLite) dibuat otomatis saat pertama jalan dan tidak ikut di-commit.

## Akun demo

| Peran | Username | Password |
| --- | --- | --- |
| Super Admin | `superadmin` | `super123` |
| Admin | `admin` | `admin123` |
| Pengguna | `pengguna` | `user123` |

Ganti password akun demo ini sebelum dipakai sungguhan. Pengguna baru bisa mendaftar sendiri lewat tab **Daftar Pengguna**; akun admin hanya dibuat oleh Super Admin.

## Login, daftar, dan keluar

- Password disimpan sebagai hash (scrypt) di tabel `users`.
- Login/daftar membuat sesi di server (tabel `sessions`) dan cookie `HttpOnly` selama 7 hari.
- **Keluar** menghapus sesi di server dan di browser, lalu kembali ke halaman masuk. Tombol Back tidak lagi membuka halaman yang dilindungi.
- Setiap halaman memeriksa sesi ke server; mengubah localStorage tidak bisa menaikkan peran.
- Akses API dibatasi per peran, dan login dibatasi 5 percobaan salah per 5 menit.

## Mode tanpa server (GitHub Pages)

Folder ini juga bisa dipublikasikan sebagai situs statis (lihat `.github/workflows/pages.yml`).
Tanpa `server.js`, aplikasi otomatis memakai **mode demo localStorage**: data dan akun hanya ada di browser masing-masing, dan password tidak aman. Cocok untuk demo, bukan untuk produksi.

Untuk mengaktifkan: **Settings → Pages → Source: GitHub Actions**.

## Struktur

```
server.js        server HTTP + API + SQLite
auth.js          login, daftar, keluar, penjaga halaman (dipakai semua halaman)
index.html       portal masuk / daftar
Pengguna/        aplikasi pelanggan
Admin/           aplikasi admin/mitra
Super Admin/     aplikasi super admin
database.html    dokumentasi skema + data langsung
docs/            dokumen fungsional
tests/           tes otomatis (npm test)
```

## Tes

```bash
npm test
```

## Lisensi

MIT, lihat [LICENSE](LICENSE).
