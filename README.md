# PDF Editor

Editor PDF berbasis browser (semua diproses lokal, file tidak diunggah).

## Fitur
- **Edit teks lewat tombol**: klik teks untuk memilihnya, lalu tekan **✎ Edit** di toolbar mengambang (atau klik dua kali / Enter). Seret untuk memilih sebagian huruf, dan tombolnya menjadi **Edit bagian terpilih** sehingga hanya bagian itu yang diganti saat mengetik. Potongan teks sebaris digabung jadi satu kotak edit.
- **Deteksi & pemakaian font asli**: font yang ter-embed di PDF dibaca ulang dan dipakai langsung untuk huruf yang sudah ada di dalamnya, sehingga hasil edit tidak terlihat berganti font. Huruf yang belum ada di subset diambil dari font pengganti yang dicocokkan lewat nama (Calibri→Carlito, Cambria→Caladea, Georgia→Gelasio, Arial/Helvetica, Times, Courier, Roboto, Open Sans, Lato, Montserrat, Poppins, Inter, dll.). Panel kanan menampilkan font asli, tipe, status ter-embed, dan font yang dipakai.
- **Pilih banyak teks & gabungkan**: Shift/Ctrl+klik, atau seret kotak seleksi di area kosong. Tombol **⛓ Gabung** menyatukan potongan sesuai urutan baca (satu baris disambung dengan spasi; beda baris tetap multi‑baris dengan jarak baris asli, atau pilih **1 baris**). Font, ukuran, dan warna mengikuti teks pertama.
- **Bandingkan dengan aslinya**: tombol **🔍 Bandingkan font** (dan otomatis saat Simpan) memeriksa setiap teks yang diedit: ukuran, tebal, miring, dan warna yang berubah, plus pengukuran pada piksel halaman (lebar huruf, ketebalan goresan, kemiripan bentuk) antara font yang dipakai dan rupa asli. Temuan ditandai ✓/⚠/✖ di halaman dan panel, lengkap dengan tombol perbaikan (kembalikan font awal/ukuran/tebal/warna, samakan lebar).
- **Tanya Claude (tempel sendiri)**: teks dengan kemiripan bentuk di bawah 95% mendapat tombol **🤖 Tanya Claude**. Dialog menyiapkan gambar perbandingan (asli / font sekarang / hasil edit) dan prompt yang meminta solusi agar hasilnya 100% sama. Tombol **Buka Claude** menyalin gambar ke clipboard dan membuka claude.ai dengan prompt terisi; kamu tinggal menekan Ctrl+V untuk menempel gambar. Tidak ada yang terkirim otomatis dan tidak memakai langganan/API apa pun.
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
- Font asli bisa dipakai ulang bila berformat TrueType atau OpenType‑CFF dan punya pemetaan Unicode. Jika tidak, editor memakai font pengganti.
- Bila nama font tidak dikenal, rupa hurufnya dibandingkan dengan library (kemiringan, tebal, bentuk) dan dipilih yang paling mirip (tanda ≈ di panel). Untuk hasil identik, unggah file font aslinya.
- Teks ber-letter-spacing (mis. judul kapital renggang "P R A I S E") dikenali otomatis: spasi sisipan dibuang, jarak huruf asli dihitung dari posisi huruf di halaman, dan jarak antar kata dipulihkan dari celah piksel.
- Kerning per pasangan huruf dari PDF asli tidak ikut terbawa. Jarak huruf rata (tracking, satuan 1/1000 em) bisa diatur di panel "Jarak huruf" untuk menyamakan lebar.
- Daftar font library dibuat oleh `node scripts/gen-fontlib.mjs` (sumber: paket @fontsource).
- Font bawaan hanya mendukung karakter Latin (WinAnsi); karakter lain diganti `?` dan ada peringatan — unggah font kustom.
- Latar bergradien/foto akan terlihat kotak penutupnya; atur warna "Latar" di panel.

## Tes
`node test/make-sample.mjs sample.pdf` membuat PDF contoh; `test/e2e*.mjs` menjalankan skenario di Chromium (butuh `PW_ROOT` ke folder `node_modules` global Playwright).
