# PDF Editor

Editor PDF berbasis browser (semua diproses lokal, file tidak diunggah).

## Fitur
- **Edit teks langsung di halaman**: klik teks lalu ketik. Potongan teks sebaris digabung jadi satu kotak edit.
- **Deteksi font**: nama font asli (mis. `Calibri-Bold`), tipe, ukuran pt, serta klasifikasi sans/serif/mono + bold/italic. Panel kanan juga merangkum semua font di dokumen.
- **Ganti font / ukuran / warna / latar**, atau unggah font `.ttf/.otf` sendiri; satu klik untuk menerapkan font ke semua teks yang berfont sama.
- Warna teks & warna latar diambil otomatis dari hasil render halaman.
- **Gambar**: klik gambar asli untuk pindah, ubah ukuran, ganti, atau hapus; tambah gambar PNG/JPG baru.
- Tambah teks baru, geser teks (ikon ✥), undo/redo (Ctrl+Z / Ctrl+Shift+Z), zoom, simpan (Ctrl+S).

## Menjalankan
```bash
npm install
npm run dev        # pengembangan
npm run build && npm run preview
```

## Deploy ke GitHub Pages
Workflow `.github/workflows/pages.yml` membangun dan menerbitkan situs setiap push ke `main`.
1. Gabungkan branch ini ke `main`.
2. Di GitHub: **Settings → Pages → Source: GitHub Actions**.
3. Situs tersedia di `https://<user>.github.io/<nama-repo>/` (base path diatur otomatis lewat `BASE_PATH`).

Catatan: repo private butuh paket GitHub berbayar untuk Pages.

## Cara kerja & batasan
Teks/gambar asli yang diubah **ditutup** dengan kotak berwarna latar, lalu teks/gambar baru digambar di atasnya (pdf-lib).
- Konten lama tetap ada di balik penutup (bisa terbaca lewat copy/search); jangan dipakai sebagai redaksi data sensitif.
- Font asli di PDF biasanya subset, jadi edit memakai font pengganti (Helvetica/Times/Courier) atau font unggahan. Untuk hasil identik, unggah font aslinya.
- Font bawaan hanya mendukung karakter Latin (WinAnsi); karakter lain diganti `?` dan ada peringatan — unggah font kustom.
- Latar bergradien/foto akan terlihat kotak penutupnya; atur warna "Latar" di panel.

## Tes
`node test/make-sample.mjs sample.pdf` membuat PDF contoh; `test/e2e*.mjs` menjalankan skenario di Chromium (butuh `PW_ROOT` ke folder `node_modules` global Playwright).
