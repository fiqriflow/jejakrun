# Jejak — animasi rute GPX

Next.js (App Router, TS) + Tailwind v4 + MapLibre GL. PWA. Deploy ke Vercel.

## Jalankan
```bash
npm install
npm run dev
```
Buka http://localhost:3000, tarik file `.gpx` dari Strava (Export GPX).

## Fitur
- Parse GPX (trkpt/rtept), downsample maks ~2000 titik, hitung jarak, naik, pace, arah.
- "Naik" = elevation gain (total tanjakan, turunan tidak dihitung), histeresis 1 m dari tag `<ele>`. Bila GPX tidak punya data elevasi, tampil `–`.
- Animasi rute berwarna sesuai kecepatan. Kamera 3 mode (tombol siklus): ikuti (miring, gaya navigasi) → bird eye (tegak lurus dari atas, utara di atas, ikut pelari) → semua rute.
- Tombol **Posisi**: *tengah* = penanda dikunci di tengah layar (peta yang bergerak); *ikuti laju* = kamera mengikuti dengan jeda halus, penanda agak ke bawah di mode ikuti, zoom keluar saat laju tinggi (gaya navigasi).
- Tombol **Info** (disimpan): keterangan (nama jalan, pace/elevasi, info km) tampil *di penanda* / *tetap di pojok kanan atas* / *sembunyi*. Berlaku di preview & video, rasio 16:9 maupun 9:16.
- Titik tiap 1 km (angka km; oranye = belum, hijau = sudah dilewati).
- Keterangan di atas penanda: pace + elevasi live; saat melewati km muncul `KM n • waktu • pace` selama ±3,5 dtk.
- Nama jalan muncul di keterangan saat dilalui (dari tile vektor: gaya Liberty/MapTiler; gaya OSM raster tidak punya data nama jalan). Ikut masuk video.
- Titik km & keterangan ikut masuk video ekspor.
- Opsi: kecepatan putar, zoom, ukuran penanda, penanda (Dot / Flow / ikon sendiri PNG 256×256).
- Rasio preview 16:9 / 9:16 = rasio ekspor (WYSIWYG).
- Ekspor video 1080p @30/60fps (MediaRecorder, MP4 bila didukung, kalau tidak WebM) + HUD & atribusi peta.
- PWA: installable, service worker cache cangkang app (tile peta tidak di-cache).

## Buat rute (rencana lari)
- Tombol **Buat rute** (layar awal) / **Buat rute baru** (toolbar). Klik peta = tambah titik; antar titik otomatis dirutekan lewat jalan/jalur pejalan kaki (Valhalla `pedestrian`, `valhalla1.openstreetmap.de`; pejalan kaki mengabaikan satu arah).
- Titik menempel ke jalan. Seret titik untuk geser (segmen terkait dihitung ulang). Tombol: Lokasiku, Urungkan, Hapus semua, Balik ke awal (loop), Pace.
- **Selesai, putar** → jadi track biasa: animasi, kamera, HUD, km, nama jalan, ekspor video (preview rencana lari). Waktu = jarak × pace pilihan; tanpa data elevasi (naik tampil `–`).
- Klik di tempat tanpa jalan / layanan gagal → titik ditolak + pesan. Ganti layanan lewat `NEXT_PUBLIC_ROUTING_URL` (harus API Valhalla `/route`).

## Peta
- Tombol **Peta** ganti gaya (disimpan): OSM, Liberty (OpenFreeMap, gratis tanpa key, mirip Google), MapTiler (muncul bila key diisi). Atribusi di video ikut gaya terpilih.
- Ganti gaya diabaikan selama gaya sebelumnya masih memuat; bila gagal >8 dtk otomatis kembali ke gaya sebelumnya.
- Tanpa env: tile OSM (jangan dipakai trafik tinggi, ada kebijakan pemakaian).
- Produksi: isi `NEXT_PUBLIC_MAPTILER_KEY` di Vercel (tile mendukung CORS, wajib untuk ekspor video).

## Ekspor video
Perekaman real-time 1920×1080 (atau 1080×1920) lewat MediaRecorder. Jangan pindah tab atau ubah ukuran jendela saat merekam. Disarankan Chrome/Edge desktop.

## Struktur
- `app/` — layout, page, manifest, ikon
- `components/TrackPlayer.tsx` — peta, animasi, kontrol, ekspor, mode Buat rute
- `components/RegisterSW.tsx` — registrasi service worker + tombol pasang
- `lib/gpx.ts` — parser & kalkulasi rute, `trackFromCoords()` (rute gambar tangan)
- `public/sw.js` — service worker

## Changelog
Lihat `jurnal.md`.
