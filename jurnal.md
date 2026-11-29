# Jurnal Jejak

Format: tanggal — perubahan — file terdampak. Entri terbaru di atas.

## 2026-11-29 (12)
- Ganti mesin rute: OSRM foot → **Valhalla `pedestrian`** (`valhalla1.openstreetmap.de/route`, GET `?json=` tanpa preflight). Pejalan kaki mengabaikan satu arah, jadi jalur satu arah (mis. segitiga di jalan bernomor) bisa dilalui. Tambah `decodePoly()` (polyline presisi 6). `NEXT_PUBLIC_ROUTING_URL` sekarang harus endpoint Valhalla.
- Verifikasi: cek sintaks TS + tes decoder di node. `next build` belum dijalankan; CORS & hasil rute di browser belum diuji (sandbox tanpa jaringan). Valhalla tetap mengikuti larangan akses di data OSM (mis. jalan `foot=no`), hanya tidak peduli arah.
- Files: `components/TrackPlayer.tsx`, `.env.example`, `README.md`, `jurnal.md`

## 2026-11-29 (11)
- Fitur: tombol **Info** siklus 3 mode keterangan (nama jalan, pace/elevasi, info km): di penanda (lama) / tetap pojok kanan atas / sembunyi. Pilihan disimpan (`jejak.info`). Mode pojok = overlay DOM di dalam bingkai preview + `drawInfoTR()` di kanvas video (margin 12 px × skala), jadi sama di 16:9 dan 9:16. Mode sembunyi juga menghentikan pencarian nama jalan.
- Titik km di rute tidak ikut diatur tombol ini (tetap tampil).
- Verifikasi: cek sintaks TS. `next build` belum dijalankan (sandbox tanpa jaringan). Belum diuji visual.
- Files: `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (10)
- Fitur: **Buat rute** (rencana lari). Klik peta tambah titik, antar titik dirutekan di jalan/jalur pejalan kaki (OSRM foot, `routing.openstreetmap.de`, override `NEXT_PUBLIC_ROUTING_URL`). Titik menempel ke jalan, bisa digeser, urungkan, hapus, loop, pilih pace, tombol Lokasiku. Hasil → `Track` (`trackFromCoords`: buang titik dobel, rapatkan ≤ ~25 m, waktu = jarak × pace, `hasEle=false`, warna seragam) → dimainkan seperti GPX.
- Gagal rute → titik ditolak (tidak ada garis lurus).
- Fix: `fmtPace` bisa tampil "5:60" (pembulatan detik terpisah dari menit) → bulatkan total detik dulu.
- Fix: keterangan di penanda tidak lagi menampilkan "0 m" bila GPX/rute tanpa elevasi.
- Verifikasi: cek sintaks TS + tes `trackFromCoords` di node. `next build` BELUM dijalankan (sandbox tanpa jaringan). Belum diuji visual; belum diuji CORS ke routing.openstreetmap.de dari browser.
- Files: `lib/gpx.ts`, `components/TrackPlayer.tsx`, `.env.example`, `README.md`, `jurnal.md`

## 2026-11-29 (9)
- Fitur: tombol **Posisi** (tengah / ikuti laju). Tengah = penanda dikunci di tengah (snap). Ikuti laju = kamera smoothing (lag sesuai kecepatan), pad 0.3 di mode ikuti. Nonaktif di mode "semua rute". Default: tengah.
- Verifikasi: `tsc` + `next build`. Belum diuji visual.
- Files: `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (8)
- **Fix penanda geter saat jeda**: (1) `Marker` MapLibre membulatkan posisi ke piksel bulat, sedangkan penanda dikunci di tengah layar (bisa jatuh di .5 px) → loncat 1 px bolak-balik. Fix: `subpixelPositioning: true` di semua marker. (2) `jumpTo` dan `head.setData` dipanggil tiap frame walau tidak ada perubahan → sekarang hanya bila nilai berubah (cache `lc`/`lh`).
- Verifikasi: `tsc` + `next build`. Belum diuji visual.
- Files: `components/TrackPlayer.tsx`, `jurnal.md`

## 2026-11-29 (7)
- **Fix "m naik" selalu 0**: ambang per-langkah 0,5 m membuang tanjakan landai (kenaikan per titik < 0,5 m tidak pernah terhitung). Diganti histeresis 1 m (hitung dari titik terendah terakhir).
- Bila GPX tanpa data elevasi (semua `<ele>` sama/tidak ada): tampil `–` (HUD + video), bukan 0. Field baru `Track.hasEle`.
- Verifikasi: `tsc` + `next build`. Angka bisa beda dari Strava (koreksi elevasi mereka).
- Files: `lib/gpx.ts`, `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (6)
- **Fix bug peta freeze** saat ganti-ganti aksi (perlu refresh). Penyebab:
  1. Ganti gaya cepat → handler `once('style.load')` dobel/tertinggal → layer rute hilang → loop animasi berhenti. Fix: listener `style.load` permanen (idempoten), klik diabaikan saat `styling`, timeout 8 dtk balik ke gaya sebelumnya.
  2. Ukuran peta kecil/0 (ganti rasio) → `cameraForBounds` NaN → kamera NaN selamanya. Fix: `fin()` cek nilai terbatas di `calcOv` dan loop kamera; kamera NaN di-reset ke target.
- Ekspor diblok saat gaya masih memuat.
- Verifikasi: `tsc` + `next build`. Belum diuji visual.
- Files: `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (5)
- Perubahan kamera: penanda selalu di **tengah layar** (mode ikuti pad 0.3 → 0; posisi kamera di-snap ke pelari bila jarak < 40 m, tanpa lag). Terbang halus tetap dipakai saat awal/ganti mode.
- Verifikasi: `tsc` + `next build`. Belum diuji visual.
- Files: `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (4)
- Fitur: **nama jalan** di popup keterangan (baris 1 nama jalan, baris 2 pace/elevasi/info km). Sumber: `querySourceFeatures` layer `transportation_name` (OpenMapTiles), jarak terdekat < 40 m, perlu 2 hasil sama berturut-turut (anti kedip), cek tiap 0,5 dtk.
- Gaya peta default tanpa key MapTiler sekarang **Liberty** (OSM raster tidak punya nama jalan).
- `drawCallout` di video jadi 2 baris.
- Verifikasi: `tsc` + `next build`. Belum diuji visual; nama jalan bergantung tile sudah termuat & ada tag `name` di OSM.
- Files: `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (3)
- Fitur: tombol **Peta** ganti gaya: OSM / Liberty (OpenFreeMap) / MapTiler (jika key ada). Pilihan disimpan di localStorage.
- Refactor: `addRouteLayers()` + `setRouteData()` (layer rute dipasang ulang setelah `setStyle`). Atribusi video ikut gaya.
- Verifikasi: `tsc` dan `next build`. Belum diuji visual; Liberty butuh internet ke tiles.openfreemap.org.
- Files: `components/TrackPlayer.tsx`, `README.md`, `jurnal.md`

## 2026-11-29 (2)
- Fitur: mode kamera **bird eye** (pitch 0, utara di atas, ikut pelari, zoom = zoom pilihan − 1). Tombol kamera sekarang siklus: ikuti → bird eye → semua rute.
- Fitur: **titik tiap 1 km** (marker angka, oranye → hijau saat dilewati). Helper `kmMarks()` di `lib/gpx.ts`.
- Fitur: **keterangan** di atas penanda (pace/elevasi live; info `KM n • waktu • pace` 3,5 dtk saat km tercapai).
- Titik km + keterangan digambar manual ke kanvas video (DOM marker tidak tertangkap).
- Verifikasi: `tsc --noEmit` dan `next build` lolos. Belum diuji visual di browser.
- Files: `components/TrackPlayer.tsx`, `lib/gpx.ts`, `README.md`, `jurnal.md`

## 2026-11-29 (1)
- Pelajari project dari `jejak.zip` (baseline, belum ada perubahan kode).
- Fix `README.md`: hapus baris sisa `# jejakrun` (encoding UTF-16, rusak), tulis ulang lengkap (fitur, struktur).
- Buat `jurnal.md`.
- Files: `README.md`, `jurnal.md`

## Baseline (kondisi saat diterima)
- Stack: Next.js ^16, React ^19, Tailwind ^4, maplibre-gl ^5, TS.
- `lib/gpx.ts`: parse GPX, hav/bearing, `at()` interpolasi, warna kecepatan, demo GPX.
- `components/TrackPlayer.tsx`: peta MapLibre, loop animasi, kamera ikuti, marker (dot/flow/custom), ekspor video via canvas + MediaRecorder, HUD.
- PWA: `app/manifest.ts`, `public/sw.js` (cache `jejak-v2`), `RegisterSW.tsx`.

## Catatan / Ide
- Rute gambar: elevasi belum ada (bisa pakai API elevasi), ekspor GPX rencana, simpan draf.
- Belum ada tes otomatis.
- Ekspor hanya real-time (tab harus aktif).
