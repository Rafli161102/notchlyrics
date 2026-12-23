# Site (Landing / Download)

Static landing page untuk NotchLyrics (`https://notchlyrics.mrr.my.id`).

## Isi

- `index.html` — halaman utama
- `styles.css` — styling
- `app.js` — interaksi (OS detection, demo, dsb.)
- `vercel.json` — konfigurasi lama deploy/header Vercel
- `locales/` — string lokal

## Local preview

Karena static site, cukup buka `index.html` atau jalankan static server sederhana dari folder ini.

## Maintenance

- Jaga klaim platform/status sesuai `../README.md` dan `../PRD.md` (jangan tandai platform sebagai shipped bila masih planned).
- Update link release/download saat versi rilis berubah.
- Deployment satu-project Vercel kini memakai `../community` sebagai Root Directory.
  Landing page yang dikirim ke Vercel ada di `../community/public/`; salin ulang
  HTML, CSS, JS, font, dan aset ke sana setelah mengubah file di folder ini.
