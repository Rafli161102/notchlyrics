# Product Requirements Document (PRD) — NotchLyrics & NotchLyrics Community

| Field | Value |
|---|---|
| Status | **FINAL v1.6** (revisi aditif Universal Lyrics Platform + sprint 25 hari + owner override otomasi; requirement ID tetap menjadi baseline) |
| Tanggal | 2026-12-26 (rev 1.6) |
| Pemilik produk | Rafli161102 (owner repo `Rafli161102/notchlyrics`) |
| Baseline repo | `main`; rilis patch `v2.4.2` (desktop assets + Android preview APK) |
| Target rilis | `v2.5.0` (Community + Local Lyrics beta); `v3.0.0` (Universal Lyrics Platform + Community launch, subject to RC and owner gates) |
| Dokumen terkait | `README.md`, `CHANGELOG.md`, `MILESTONE_RUST_PORTING.md`, `windows/MILESTONES.md`, `windows/README.md`, `web/README.md` |

> Dokumen ini adalah sumber kebenaran produk. Semua pekerjaan implementasi wajib merujuk ID requirement (`SYNC-*`, `EDIT-*`, `API-*`, dst.) dan fase (`P0`–`P6`). Jika kode dan PRD bertentangan, PRD menang sampai PRD direvisi lewat PR terpisah.
>
> **Revisi 1.1 (aditif):** menambahkan requirement `EDGE-*` (§7.11) dan analisis kompetitif + rekomendasi prioritas (§19, sumber publik per 2026-12-19). Tidak menurunkan requirement MUST, tidak mengubah target rilis, dan tidak mengklaim fitur `EDGE-*` sudah diimplementasikan.
>
> **Revisi 1.2 (aditif):** menambahkan rencana platform Android (bagian 20) sebagai track terpisah di luar gate `v3.0.0`; catatan tersebut menggambarkan status saat revisi dibuat.
>
> **Revisi 1.3 (aditif):** mencatat rilis patch `v2.4.2` dan status APK Android preview yang dibangun serta diuji di CI. Ini tidak mengubah requirement MUST komunitas atau mengklaim Android sudah lolos uji perangkat, audit izin, signing produksi, maupun kepatuhan Play Store.
>
> **Revisi 1.4 (aditif):** menetapkan arah **Universal Lyrics Platform**, lapisan **Lyric Provenance Passport** dan **Explainable Quality Index**, serta charter sprint eksekusi 25 hari menuju **v3.0.0 Release Candidate** paling lambat 20 Januari 2027 pukul 04.08 WIB. Charter ini mengurutkan prioritas implementasi tanpa menghapus requirement, tidak mengubah persetujuan owner untuk rilis/tag/production, dan tidak menyamakan Release Candidate dengan public launch.
>
> **Revisi 1.5 (aditif):** mengonfirmasi penyesuaian deadline owner menjadi **20 Januari 2027 pukul 11.08 WIB**. Kickoff tetap 26 Desember 2026 pukul 04.08 WIB; tambahan tujuh jam merupakan buffer operasional untuk rekonsiliasi bukti dan penyusunan RC readiness report setelah 25 hari eksekusi, tanpa menambah scope atau menurunkan acceptance criteria.

> **Revisi 1.6 (aditif, owner override 26 Desember 2026):** menetapkan otorisasi otomasi repository setelah review independen PR Gate disetujui dan seluruh required checks/jobs serta Preview/evidence relevan sukses pada exact latest HEAD SHA. Roadmap Executor tetap single writer dan tidak self-approve/merge; PR Gate tetap satu-satunya reviewer independen dan merger. Setelah merge, main wajib diverifikasi pada exact merge SHA. Setelah release gate lulus, PR Gate/workflow yang ditunjuk boleh otomatis membuat tag, GitHub Release, dan production deploy aplikasi tanpa approval per-operasi. Otorisasi tidak mencakup force-push, penghapusan data/branch, secrets/credentials, DNS, destructive migration, auth/RLS/copyright/legal/admin policy, OAuth/email produksi, atau perubahan infrastruktur/production configuration sensitif; hal-hal tersebut tetap memerlukan approval owner eksplisit. RC tetap bukan klaim launch/production-ready tanpa bukti.

---

## 1. Ringkasan Eksekutif

NotchLyrics saat ini adalah aplikasi lirik karaoke real-time lintas platform: macOS (Touch Bar + Notch), Windows/Linux (Electron overlay), browser extension MV3, dan widget web. Engine liriknya sudah multi-sumber (LRCLIB, NetEase YRC/LRC, Kugou, Kuwo, Lyrics.ovh) dengan cache lokal, romanisasi, dan sintesis timing per kata di Windows; Rust core sudah dipakai di macOS via `RustBridge.swift`, sementara Windows/Linux masih memakai engine JS.

PRD ini menetapkan dua gelombang pengembangan yang saling terkait:

1. **Kualitas sinkronisasi & paritas platform** — memperbaiki tokenisasi CJK, sintesis saat load cache, partisi backing vocal, kontrak lirik lintas bahasa, paritas Rust core/FFI, dan kesiapan Tauri. Sebagian sudah teridentifikasi di analisa repo.
2. **NotchLyrics Community** — platform komunitas lirik tersinkronisasi:
   - pengguna dapat **mencari, membuat, menyunting, dan memposting lirik** di website komunitas;
   - lirik dapat memiliki timing per baris dan per kata, romaji, terjemahan, backing vocal, riwayat revisi, dan atribusi kontributor;
   - seluruh lirik publik melewati **moderasi** dan tunduk pada kebijakan hak cipta/takedown;
   - aplikasi desktop dan browser extension mengambil lirik komunitas sebagai **sumber tambahan kelas satu** lewat API publik;
   - pengguna juga dapat **mengimpor/menyunting lirik sendiri secara lokal** (override per lagu) lalu mengajukannya ke komunitas.

Visi produk: **Universal Lyrics Platform** — satu kontrak lirik kanonik, satu sistem pemilihan sumber yang dapat dijelaskan, dan pengalaman lirik yang konsisten lintas pemutar musik, perangkat, bahasa, serta komunitas. Prinsip kontribusi komunitas tetap memakai model wiki: revisi terlacak, atribusi, kurasi, dan moderasi.

Revisi 1.1 menambahkan lapisan kompetitif yang aditif: analisis kompetitor publik (LRCLIB, Musixmatch, Apple Music Sing, Spotify, Lyricify, BetterLyrics, LyricsX, Genius) di §19 dan requirement `EDGE-*` di §7.11 untuk menutup celah pada kepercayaan wiki, kedalaman multibahasa, pengalaman desktop, distribusi, dan interoperabilitas. Requirement MUST v1.0 dan target rilis tidak berubah; `EDGE-*` berstatus SHOULD/COULD dan tidak memblokir gate `v3.0.0`.

---

## 2. Baseline & Celah Saat Ini (ringkas, terverifikasi)

| Area | Kondisi sekarang (snapshot 26 Desember 2026) | Celah yang ditangani PRD |
|---|---|---|
| macOS Swift | Rilis universal; Rust core diintegrasikan melalui RustBridge; ABI v2 mendukung word timing/backing dan fallback ABI v1 | CI build/test bukan runtime di perangkat nyata; verifikasi UI Local Lyrics dan e2e Community di macOS tetap perlu bukti |
| Windows/Linux Electron | Electron tetap shell rilis; engine JS; SYNC-01..05 dan fixture lintas bahasa tercatat di changelog; Community client dengan timeout, cache dan fallback tersedia di engine | UI Local Lyrics desktop, provenance lintas hasil, runtime matrix dan parity adapter perlu diselesaikan; kualitas timing sumber tetap bervariasi |
| Rust core | Parser/timing word-level, backing metadata, cache migration, ABI v2 dan Community fetcher tersedia; macOS memakai RustBridge | E2E lintas semua client masih wajib; Tauri bukan bukti bahwa Electron sudah pindah ke Rust |
| Tauri shell | Lapisan parity eksperimental; CI check/test ada | Belum menjadi shell rilis; feature parity, runtime, bundle dan decision gate tetap terbuka. Jangan memaksakan migrasi dalam sprint 25 hari |
| Browser extension & web widget | MV3 extension dan widget ada sebagai surface terpisah | Integrasi kontrak/provenance dan test pemilihan sumber belum lengkap; browser runtime perlu verifikasi |
| Community web/API | Next.js TypeScript app, health/lookup API, Supabase schema/migrations/RLS/seed dan lookup RPC telah dikembangkan; lookup lokal dengan seed tercatat di changelog | Public reader/editor, auth/moderation end-to-end, deployment produksi, legal review dan beta operation belum boleh dianggap selesai |
| Android | Kotlin/Compose preview scaffold dan CI APK/unit tests; MediaSession, notification/overlay fallback, local import dan Community client scaffold | Uji perangkat nyata, izin, baterai, safe area, signing/distribution dan Play policy belum terverifikasi |
| CI & release | Workflow lintas platform, Community checks, Tauri checks dan Android build tersedia; v2.4.2 adalah baseline produk | Setiap merge wajib diperiksa pada exact SHA; runtime/signing/production artifacts tidak dapat disimpulkan dari compile/test saja |
| Dokumentasi | PRD, changelog, README dan milestone files masih perlu direkonsiliasi dengan implementasi aktual | OPS-02 tetap wajib: hilangkan klaim milestone lama yang tidak cocok dengan source dan evidence terkini |
| Risiko sumber | Multi-source provider fallback sudah tersedia; Kuwo dapat intermittent 301; tidak semua sumber memberi native word timing | Resolver harus mempertahankan fallback, membedakan native vs synthesized timing, dan tidak mengasumsikan API provider stabil |

---

## 3. Visi, Tujuan, Metrik, dan Non-Goals

### 3.1 Tujuan (Goals)

| ID | Tujuan | Metrik keberhasilan |
|---|---|---|
| G1 | Akurasi sinkronisasi lirik | 100% test CJK memecah baris ≥2 karakter CJK menjadi ≥2 word; cache-hit menghasilkan `words`; 0 regresi pada 7 suite Node, test Rust, test Swift (via CI) |
| G2 | Komunitas lirik yang terkurasi | Saat launch: ≥50 lirik published, ≥20 kontributor, ≥5 bahasa (JA/KO/ZH/ID/EN); 90 hari pasca-launch: ≥300 lirik published, ≥100 kontributor; ≥90% antrean moderasi diputuskan <48 jam; <2% lirik published dilaporkan |
| G3 | Integrasi klien yang mulus | Semua klien (macOS, Windows/Linux Electron, extension; Tauri bila aktif) dapat mengambil lirik komunitas; lookup klien dibatasi deadline 1500 ms dan tidak pernah memblokir tampilan sumber lain; fallback offline bekerja |
| G4 | Kepercayaan & keamanan | 100% revisi published punya jejak moderator atau audit auto-publish; 0 temuan keamanan kritis; takedown hak cipta ditangani ≤72 jam; backup restore teruji |
| G5 | Kualitas rekayasa | Semua PR lolos CI resmi 100%; release gate menjalankan Swift + Rust + Node + komunitas test; target API read p95 <300 ms (cached) / <500 ms (uncached) |
| G6 | Universal lyrics contract | Semua klien yang dinyatakan didukung memakai adapter teruji untuk LyricsDocument kanonik; satu fixture lintas bahasa memeriksa kesetaraan parser, timing, metadata, dan fallback. Platform yang tidak diuji diberi status eksplisit, bukan klaim kompatibilitas. |
| G7 | Provenance & trust | Kandidat lirik dapat membawa sumber, identitas track/variant, bahasa, revision/hash, atribusi/lisensi, cakupan timing, dan event verifikasi. Quality Index menjelaskan kelengkapan bukti; tidak mengklaim akurasi empiris tanpa dataset penilaian manusia yang terdokumentasi. |

### 3.2 Non-Goals (Final — tidak dikerjakan dalam PRD ini)

- Hosting/pemutaran musik, upload audio, atau distribusi file lagu.
- Transkripsi otomatis audio→lirik (ASR) atau pemaksaan ground-truth timing dari audio pengguna.
- Fitur jejaring sosial umum (chat, DM, feed pribadi, following) di luar diskusi/kurasi lirik.
- Monetisasi, langganan berbayar, iklan, atau marketplace.
- Aplikasi mobile native iOS; web komunitas harus responsif. (Android direncanakan sebagai track terpisah, lihat bagian 20; di luar gate `v3.0.0`.)
- Menghapus atau menggantikan sumber pihak ketiga (LRCLIB/NetEase/Kugou/Kuwo); komunitas adalah sumber tambahan dan fallback tetap berjalan.
- Menyimpan password lokal; autentikasi sepenuhnya didelegasikan ke penyedia auth terkelola.

---

## 4. Pengguna & Peran

### 4.1 Persona

| Persona | Kebutuhan utama |
|---|---|
| **Listener** (tamu/anggota) | Lirik akurat muncul otomatis di notch; bisa mencari/melihat lirik di web; tahu sumber lirik |
| **Contributor** | Membuat/menyunting/memposting lirik dengan editor timing; mengelola draf & revisinya; melihat status moderasi |
| **Trusted Contributor** | Publikasi langsung (auto-publish) untuk kontribusi yang sudah terbukti; tetap dapat dilaporkan/diaudit |
| **Moderator** | Meninjau antrean dengan diff, menyetujui/menolak/minta perubahan, menggabungkan track duplikat, menangani laporan |
| **Admin** | Mengelola peran, banned user, takedown legal, pengaturan sistem, audit log |
| **Developer / pengguna API** | Membaca API publik & dokumentasi; membuat token pribadi untuk submit dari aplikasi |

### 4.2 Matriks Izin (RBAC)

| Aksi | Tamu | Member | Trusted | Moderator | Admin |
|---|---|---|---|---|---|
| Baca halaman/API publik, cari lirik, unduh ekspor | ✅ | ✅ | ✅ | ✅ | ✅ |
| Buat draf, ajukan lirik/revisi, tarik pengajuan, hapus draf sendiri | ❌ | ✅ | ✅ | ✅ | ✅ |
| Sunting draf/pending milik sendiri | ❌ | ✅ | ✅ | ✅ | ✅ |
| Publikasi langsung tanpa antrean | ❌ | ❌ | ✅ | ✅ | ✅ |
| Review antrean (approve/reject/request changes) | ❌ | ❌ | ❌ | ✅ | ✅ |
| Approve pengajuan sendiri | ❌ | ❌ | ❌ | ❌ | ✅ (dengan audit wajib) |
| Merge track duplikat, arsipkan/takedown lirik | ❌ | ❌ | ❌ | ✅ | ✅ |
| Laporan pengguna & moderasi komentar | ❌ | buat laporan | buat laporan | ✅ | ✅ |
| Kelola peran, banned user, takedown legal | ❌ | ❌ | ❌ | ❌ | ✅ |
| Token API pribadi | ❌ | ✅ | ✅ | ✅ | ✅ |

> Anggota baru berstatus `member` setelah verifikasi email. Status `trusted` diberikan manual oleh admin/moderator setelah minimal 5 kontribusi disetujui tanpa pelanggaran. Moderator tidak boleh memutuskan pengajuannya sendiri (harus moderator lain; admin boleh dengan catatan audit).

---

## 5. Keputusan Produk Final

| ID | Keputusan |
|---|---|
| D-01 | **Lokasi komunitas**: aplikasi web terpisah `community/` (Next.js App Router + TypeScript) di path `https://notchlyrics.mrr.my.id/community` (`basePath: /community`); situs utama `site/` menautkan ke sana. URL dasar dapat dikonfigurasi lewat env untuk staging/local. |
| D-02 | **Stack final**: Next.js + TypeScript di Vercel; Supabase untuk Postgres, Auth, dan RLS. API publik di route handler `/api/v1/*`. Tidak ada server yang di-host manual pada MVP. |
| D-03 | **Format lirik kanonik**: `LyricsDocument v1` berbasis JSON dengan timestamp **milidetik (integer)**. Klien yang memakai detik (engine JS) mengonversi eksplisit di adapter. Ekspor/impor LRC, Enhanced LRC, dan YRC. |
| D-04 | **Identitas track**: track = kombinasi ternormalisasi `artist + title + variant` dengan `durationMs`; pencocokan durasi toleransi ±3000 ms. Duplikat di-merge moderator (track lama diarahkan ke `merged_into_id`). Varian (live, cover, remix, acoustic) wajib memakai field `variant`. |
| D-05 | **Model lirik**: satu `lyrics` = satu dokumen untuk satu track dalam satu bahasa lagu (`kind=original`) atau terjemahan (`kind=translation`, merujuk `base_lyric_id`). Romaji disimpan per baris pada dokumen asli. Satu track dapat punya banyak lirik (bahasa/terjemahan berbeda). |
| D-06 | **Siklus revisi**: setiap perubahan pada lirik published membuat revisi baru berstatus `pending`; revisi published lama tetap melayani pengguna sampai revisi baru disetujui. Status revisi: `draft`, `pending`, `changes_requested`, `rejected`, `published`, `superseded`, `withdrawn`, `archived`. |
| D-07 | **Moderasi**: default **pre-moderation** untuk member biasa; `trusted` mendapat **auto-publish** dengan audit dan tetap bisa dilaporkan/di-archive. SLA tinjauan 48 jam. |
| D-08 | **Lisensi & hak cipta**: kontributor menyatakan berhak membagikan konten dan memberi NotchLyrics lisensi non-eksklusif, worldwide, royalty-free untuk menyimpan, menampilkan, dan mendistribusikan lirik melalui situs, API, dan klien. Anotasi buatan pengguna (timing, terjemahan, romaji) dipublikasikan di bawah CC BY-SA 4.0; teks lirik tetap milik pemegang hak masing-masing. Tersedia alur laporan/takedown (DMCA/permintaan pemilik hak) dengan SLA 72 jam. Teks legal final wajib ditinjau owner sebelum launch (lihat §16). |
| D-09 | **Sumber lirik di klien**: lirik komunitas diperlakukan sebagai kandidat sumber kelas satu yang di-race bersama sumber lain dengan deadline 1500 ms. Prioritas pemilihan: komunitas published cocok-eksak dengan word timing > NetEase YRC native > komunitas line-level / sumber line-level lain (skor detail memakai pipeline scoring yang ada). Sumber komunitas diberi label `NotchLyrics Community`. |
| D-10 | **Cache klien**: hasil komunitas disimpan di cache lokal yang sudah ada dengan metadata `communityRevisionId` dan `communityFetchedAt`; TTL lunak 7 hari (sajikan cache dulu, revalidasi di latar/berikutnya); `forceRefresh`/refetch menghapus cache track. API mati → cache/sumber lain tetap jalan. |
| D-11 | **Lirik lokal pengguna** ("Lirik Saya"): pengguna dapat mengimpor file `.lrc`/`.yrc`/`.json`, menempel teks, menyunting timing, menyimpan override per lagu, dan mengekspor. Override lokal mengalahkan semua sumber jaringan. Pengajuan ke komunitas dilakukan lewat ekspor/unduh atau (fase 4) login perangkat/token API. |
| D-12 | **Bahasa UI web**: enam bahasa yang sama dengan klien (`en`, `id`, `ja`, `ko`, `zh-Hans`, `es`), default mengikuti locale browser. Bahasa konten memakai tag BCP-47 dan tidak dibatasi. |
| D-13 | **Autentikasi**: Supabase Auth dengan email magic link + OAuth GitHub + Google. Username unik; email tidak pernah tampil publik. API token pribadi (prefix `nlc_`) di-hash SHA-256, ditampilkan sekali. |
| D-14 | **Konten pengguna dirender sebagai teks** (tidak ada HTML mentah), validasi server-side, sanitasi, rate limit, audit log untuk semua aksi moderasi/admin. |
| D-15 | **Versi rilis**: `v2.4.2` untuk Phase 0+1; `v2.5.0` untuk Phase 2+3 (Community + Local Lyrics beta); `v3.0.0` untuk Universal Lyrics Platform + Community launch setelah RC dan semua owner gates. Nomor versi tidak dinaikkan di PR fitur; hanya di PR rilis terpisah setelah keputusan owner. |
| D-16 | **Vendor netral di batas API**: semua akses klien lewat `/api/v1/*` (OpenAPI). Implementasi Supabase berada di balik lapisan repository server sehingga dapat diganti tanpa mengubah kontrak klien. |
| D-17 | **Provenance envelope**: metadata asal, varian track, versi dokumen, atribusi/lisensi, timing provenance, dan event verifikasi disimpan sebagai envelope aditif di luar `LyricsDocument v1`; tidak mengubah payload kanonik atau membuat atribusi/lisensi berdasarkan tebakan. |
| D-18 | **Explainable Quality Index**: skor kualitas menghitung kelengkapan dan bukti yang tersedia secara deterministik; tidak disebut akurasi empiris, tidak menggunakan popularitas sebagai bukti, dan menyatakan data hilang sebagai `unknown`. |

---

## 6. Ruang Lingkup Rilis & Milestone

| Milestone | Isi wajib | Requirement kunci |
|---|---|---|
| **v2.4.2** | Phase 0 + Phase 1: hygiene, kontrak/regresi, perbaikan sinkronisasi JS | `SYNC-01..05`, `CONTRACT-01`, `REL-01..02`, `OPS-01..02` |
| **v2.5.0** | Phase 2 + Phase 3: komunitas MVP (baca, editor, submit, moderasi) + integrasi klien baca + lirik lokal | `WEB-*`, `EDIT-*`, `MOD-*`, `API-*`, `CLIENT-*`, `CORE-*` |
| **v3.0.0** | Universal Lyrics Platform: Community, source resolver, Local Lyrics, provenance, explainable quality, cross-surface adapters, hardening dan launch setelah semua owner gate | `COM-*`, `CLIENT-*`, `PROV-*`, `QIDX-*`, `REL-03..05`, `LAUNCH-*` |

> Requirement `EDGE-*` (§7.11, revisi 1.1) bersifat SHOULD/COULD dan **tidak memblokir** milestone. Bila owner memprioritaskan, `EDGE-*` dapat masuk `v3.0.0`; jika tidak, dikerjakan setelah `v3.0.0` dengan catatan penundaan di PR.

---

## 7. Kebutuhan Fungsional

Prioritas: **MUST** (wajib untuk milestone terkait), **SHOULD** (diinginkan kuat; boleh ditunda hanya dengan catatan di PR), **COULD** (opsional).

### 7.1 Kualitas Sinkronisasi & Engine (`SYNC`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| SYNC-01 | Tokenisasi CJK di sintesis word timing: teks Jepang/Korea/China tanpa spasi dipecah menjadi unit per karakter kana/hanzi/Hangul (atau mora) sebelum pembobotan, tanpa memecah kata latin | MUST | P1 | Test: `君がひとり` → ≥3 word; `夜空を見上げて` → ≥3 word; `hello world` tetap 2 token; total durasi, monotonic, non-overlap, dan batas `endTime` tetap lolos semua test lama + baru |
| SYNC-02 | Cache-load synthesis: entri cache yang tidak punya `words`/word timing disintesis saat dimuat | MUST | P1 | Cache hit lama (tanpa `words`) mengembalikan baris dengan `words`; hasil tidak merusak data asli; tersimpan ulang atau dihitung deterministik |
| SYNC-03 | Metadata `hasWordTimings` konsisten setelah sintesis dan saat cache disimpan/dimuat | MUST | P1 | `hasWordTimings` mencerminkan keberadaan word timing; test unit untuk kedua keadaan |
| SYNC-04 | Partisi backing vocal untuk `words` gabungan tanpa `mainWords` | MUST | P1 | Kasus main+backing dalam satu array terbagi benar; tidak ada kata keluar window; test baru |
| SYNC-05 | Korpus regresi lintas bahasa (JP/KO/ZH/ID/EN) untuk sintesis & parser, dipakai JS/Swift/Rust | MUST | P1 | Fixture `tests/fixtures/lyrics-regression.json` (hasil salvage PR #15) dijalankan ketiga implementasi di CI |
| SYNC-06 | Sumber word-level native tambahan (Kugou KRC, QQ QRC, Musixmatch richsync) di belakang feature flag | SHOULD | P5 | Parser punya fixture offline; kegagalan jaringan jatuh ke fallback; tidak ada ketergantungan pada satu IP/endpoint; hanya diaktifkan jika terverifikasi |
| SYNC-07 | Auto-align offset berbasis audio WASAPI di Windows (onset vokal) dengan mode aman dan fallback timestamp | SHOULD | P5 | Test DSP offline sinyal sintetis lulus; runtime smoke Windows membuktikan tidak crash & ada efek terukur; perilaku jujur saat audio tidak tersedia |

### 7.2 Kontrak Lirik Bersama (`CONTRACT`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| CONTRACT-01 | Tetapkan `ENGINE_CONTRACT.md`: timestamp ms, urutan baris menaik, field wajib/opsional, adapter detik↔ms untuk Swift/JS/Rust, batas validasi | MUST | P0 | Dokumen ada di repo dan dirujuk test; ketiga parser divalidasi fixture yang sama |
| CONTRACT-02 | `LyricsDocument v1` sebagai format kanonik komunitas/lokal/API dengan validator bersama di sisi server dan konverter LRC/YRC/Enhanced LRC | MUST | P2 | Unit test roundtrip + kasus invalid (timestamp mundur, baris kosong berlebih, dokumen terlalu besar) |
| CONTRACT-03 | Tipe Rust core (`types.rs`) mendukung word timing, backing vocal, `end_ms` per baris, dan terjemahan tanpa memutus API aman yang ada | MUST | P3 | `cargo test` lulus; tipe FFI lama tetap atau ABI dinaikkan eksplisit |

### 7.3 Komunitas Web Publik (`WEB`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| WEB-01 | Beranda komunitas: pencarian, lirik terbaru/populer, kontributor, CTA kontribusi | MUST | P2 | Halaman SSR/ISR; Playwright smoke lulus |
| WEB-02 | Pencarian track/lirik: berdasarkan judul, artis, potongan lirik, bahasa, filter `hasWordTimings`/terjemahan; paginasi cursor | MUST | P2 | Query mengembalikan hasil relevan untuk seed; pencarian kosong/aneh tidak error; debounce + URL query persisten |
| WEB-03 | Halaman track & lirik: metadata, lirik tersaji dengan preview karaoke (simulasi waktu menggunakan `web/` Notch UI), pilihan bahasa/terjemahan, kontributor, riwayat revisi publik, lisensi, tombol unduh LRC/YRC/JSON, tombol "Buka di NotchLyrics" (deep link), tombol "Sunting"/"Fork" (sesuai izin) | MUST | P2 | Playwright: halaman tampil untuk lirik published; revisi lama dapat dilihat; ekspor valid; halaman unpublished 404 untuk tamu |
| WEB-04 | Halaman profil kontributor `@username`: statistik kontribusi, lirik published | MUST | P2 | Profil publik hanya menampilkan data non-PII; statistik sesuai data |
| WEB-05 | Halaman statis: panduan kontribusi, ketentuan layanan, kebijakan privasi, DMCA/takedown, dokumentasi API | MUST | P2/P6 | Tautan footer; konten legal final disetujui owner sebelum launch |
| WEB-06 | SEO & berbagi: metadata per track, sitemap, canonical, Open Graph; halaman published dapat diindeks | MUST | P2 | Lighthouse SEO basic; sitemap memuat lirik published |
| WEB-07 | Tautan dari situs utama `site/` ke komunitas dan sebaliknya | SHOULD | P2 | Link ada di halaman utama situs |
| WEB-08 | 6 bahasa UI (`en`, `id`, `ja`, `ko`, `zh-Hans`, `es`) | MUST | P2 | Semua string UI lewat kamus; ganti bahasa tanpa reload/ ke URL locale; tidak ada string hardcoded Inggris di halaman utama |
| WEB-09 | Aksesibilitas WCAG 2.2 AA: navigasi keyboard, fokus terlihat, kontras, `prefers-reduced-motion` | MUST | P2 | Audit axe tanpa pelanggaran serius; uji manual keyboard pada alur utama |

### 7.4 Editor, Pengajuan, & Revisi (`EDIT`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| EDIT-01 | Autentikasi & profil: magic link email, OAuth GitHub/Google, onboarding username unik, pengaturan locale, hapus akun (request) | MUST | P2 | E2E: login → onboarding → edit profil; route terproteksi redirect ke login |
| EDIT-02 | Membuat draf lirik baru: pilih track yang ada atau buat track baru (judul, artis, album, durasi, varian), bahasa, jenis (`original`/`translation`), tempel teks/lirik | MUST | P2 | Draf tersimpan; track duplikat menawarkan merge/attach ke track ada |
| EDIT-03 | Editor timing baris: daftar baris, input timestamp ms, tambah/hapus/urutkan baris, validasi urutan & durasi, toolbar salin offset | MUST | P2 | Validasi menolak timestamp mundur/baris melebihi durasi; autosave; keyboard shortcut; state bisa di-undo/redo |
| EDIT-04 | Editor word timing: mode per-kata (pecah/gabung kata, geser/atur durasi), tombol "Sintesis otomatis" memakai algoritma yang sama dengan engine (dengan konversi ms), preview karaoke real-time | MUST | P2 | Hasil sintesis sesuai fixture bersama (toleransi yang disepakati); preview mengikuti `words`; edit manual menang atas hasil sintesis |
| EDIT-05 | Dukungan romaji & terjemahan: field romaji per baris; pengelolaan lirik `translation` yang teraligned per baris dengan base lyric | MUST | P2 | Editor terjemahan menampilkan baris base; jumlah baris teraligned tervalidasi; published translation tampil di halaman track |
| EDIT-06 | Dukungan backing vocal: field `backingText`, `backingTimeMs`, `backingEndTimeMs`, `backingIsSuffix`, `backingWords` | MUST | P2 | Dapat diisi di editor; validasi dalam batas window; preview menampilkan backing |
| EDIT-07 | Impor/ekspor: unggah `.lrc`, Enhanced LRC, `.yrc`, atau `LyricsDocument JSON`; ekspor LRC/JSON (YRC bila lossless) | MUST | P2 | Roundtrip import→export mempertahankan baris & timing (dalam batas format); file invalid menghasilkan pesan error jelas |
| EDIT-08 | Pratinjau audio lokal di browser (file audio tidak pernah diunggah ke server) | SHOULD | P2 | `URL.createObjectURL` dipakai; tidak ada request jaringan berisi file; ada peringatan privasi singkat |
| EDIT-09 | Pengajuan untuk ditinjau, penarikan pengajuan, hapus draf, minta perubahan dari moderator ditampilkan ke pemilik | MUST | P2 | Status lifecycle sesuai D-06; pemilik menerima notifikasi/status |
| EDIT-10 | Menyunting lirik published milik sendiri: membuat revisi `pending` baru tanpa mengganggu versi live; editor menampilkan diff terhadap versi live | MUST | P2 | Versi live tetap tersaji selama revisi pending; setelah approve, versi baru menjadi live dan lama `superseded` |
| EDIT-11 | Riwayat revisi & revert: melihat revisi (publik untuk published, internal untuk moderator), revert membuat revisi `pending` baru | MUST | P2 | Diff line/word-level; revert tidak menghapus histori |
| EDIT-12 | Fork lirik orang lain menjadi draf baru untuk perbaikan (dengan atribusi sumber) | MUST | P2 | Fork mencatat `forkedFromRevisionId`; kontributor asli tetap tercatat |
| EDIT-13 | Validasi & sanitasi server-side: ukuran dokumen ≤512 KB, ≤1000 baris, teks dibersihkan dari karakter kontrol, tidak ada HTML/script yang dieksekusi | MUST | P2 | Test payload jahat (XSS, kontrol, terlalu besar, timestamp invalid) ditolak dengan error jelas |

### 7.5 Moderasi, Admin, & Keamanan Konten (`MOD`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| MOD-01 | Antrean moderasi: daftar revisi `pending` dengan filter (jenis, bahasa, risiko, tanggal), urutan FIFO default | MUST | P2 | Hanya moderator/admin dapat akses; query efisien dengan indeks; paginasi |
| MOD-02 | Keputusan moderasi: approve, reject, request changes dengan catatan/alasan (template + bebas); approve mempromosikan revisi dan men-supersede yang lama dalam satu transaksi | MUST | P2 | Test transaksi: tepat satu `published` per lirik; audit log tercatat; notifikasi ke pemilik |
| MOD-03 | Diff viewer baris & kata antara revisi baru dan versi live | MUST | P2 | Perbedaan ditampilkan jelas; tidak ada data internal bocor ke publik |
| MOD-04 | Auto-check sebelum/untuk antrean: validasi skema, timing monoton, durasi wajar, duplikat (fingerprint/isi), rate limit, kata terlarang; hasil ditampilkan ke moderator | MUST | P2 | Unit test tiap aturan; tidak ada auto-reject permanen tanpa jalan banding |
| MOD-05 | Manajemen track: edit metadata, merge duplikat (pindahkan lirik & alias ke track target, `merged_into_id`), lock/unlock track, tambah alias | MUST | P2 | Lirik pada track yang di-merge tetap dapat diakses lewat track target; slug lama redirect |
| MOD-06 | Laporan pengguna: laporan untuk track/lirik/komentar/user dengan alasan (spam, timing salah, hak cipta, pelecehan, lain-lain); antrean laporan; resolve/dismiss dengan catatan; admin dapat langsung mengarsipkan (takedown) | MUST | P2 | Laporan masuk antrean; lirik yang di-archive langsung 404/hilang dari API publik; audit tercatat |
| MOD-07 | Manajemen pengguna & peran: grant/revoke `trusted`/`moderator`, suspend/ban sementara/permanen, alasan wajib | MUST | P2 | Perubahan peran langsung berlaku; tidak bisa menghapus admin terakhir; audit tercatat |
| MOD-08 | Audit log imutabel untuk aksi moderasi/admin (aktor, aksi, target, metadata, waktu); hanya admin yang dapat melihat | MUST | P2 | Semua aksi sensitif tercatat; tamu/member tidak dapat mengakses |
| MOD-09 | Rate limit & anti-abuse: batas submit/hari, komentar, laporan, login; blokir akun baru yang spam; CAPTCHA/penahanan bila perlu | MUST | P2 | Test batas; respons `429` dengan pesan jelas; konfigurasi terdokumentasi |

### 7.6 Komunitas & Engagement (`COM`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| COM-01 | Statistik kontribusi & reputasi di profil: jumlah lirik published, revisi disetujui, bahasa, terjemahan, word timing; leaderboard bulanan (opsional opt-out) | SHOULD | P4 | Angka dihitung dari data published; leaderboard dapat diakses publik |
| COM-02 | Diskusi per track/lirik: komentar berutas (thread), edit/hapus komentar sendiri, laporkan komentar, moderasi sembunyikan komentar | SHOULD | P4 | Komentar disanitasi; rate limit; moderasi tersedia |
| COM-03 | Umpan balik kualitas: penanda "akurat"/"perlu perbaikan" pada lirik published oleh anggota terautentikasi (satu per pengguna per revisi) | COULD | P4 | Tidak dapat dimanipulasi tanpa akun; ditampilkan agregat |
| COM-04 | Notifikasi: in-app untuk keputusan moderasi, balasan komentar, penerimaan perubahan; email digest opsional | SHOULD | P4 | Pusat notifikasi punya status baca; email dapat dimatikan |
| COM-05 | Auto-publish `trusted` dengan audit dan mekanisme laporan; admin dapat meninjau ulang | SHOULD | P4 | Revisi trusted langsung published + tercatat di audit; laporan tetap dapat men-archive |
| COM-06 | Token API pribadi (`nlc_...`): buat, beri nama, scope (`lyrics:write`, `lyrics:read`), lihat sekali, revoke; halaman manajemen token | MUST | P4 | Token disimpan hash; token revoked langsung ditolak; audit pemakaian terakhir |
| COM-07 | Pengajuan dari aplikasi desktop: ekspor draf lokal → buka editor web (deep link/prefill), atau (fase 4) login perangkat/token API untuk submit langsung | COULD | P4 | Tidak ada kredensial tersimpan diam-diam; pengguna melihat status pengajuan |
| COM-08 | Panduan gaya kontribusi: konvensi timing, terjemahan, romaji, penamaan track, lisensi | MUST | P2/P4 | Halaman panduan tersedia di 6 bahasa UI |
| COM-09 | Seed konten awal & kurasi: ≥50 lirik berkualitas (5 bahasa) dan ≥20 kontributor beta dengan hak yang jelas | MUST | P6 | Checklist seed selesai; lirik seed published dan lolos moderasi |

### 7.7 API Publik v1 (`API`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| API-01 | `GET /api/v1/health` publik | MUST | P2 | Mengembalikan status DB & versi API |
| API-02 | `GET /api/v1/tracks/search` dengan parameter `q`, `title`, `artist`, `durationMs`, `language`, `hasWordTimings`, `limit`, `cursor` | MUST | P2 | Kontrak sesuai OpenAPI; hanya data published; cursor stabil |
| API-03 | `GET /api/v1/lyrics/lookup?title=&artist=&album=&durationMs=&language=` — endpoint utama klien; mengembalikan kandidat terbaik + metadata (`revisionId`, `hasWordTimings`, `lines` ms, `translations`, `license`, `webUrl`, `source: "community"`) | MUST | P2 | Toleransi durasi ±3000 ms; hanya published; bila tidak cocok → `{match:null}`; kontrak diuji untuk klien |
| API-04 | `GET /api/v1/lyrics/{id}` dan `GET /api/v1/lyrics/{id}/revisions` (publik untuk published); `GET /api/v1/lyrics/{id}/export?format=lrc|yrc|json` | MUST | P2 | Revisi unpublished hanya terlihat pemilik/moderator; format ekspor valid |
| API-05 | Endpoint tulis terautentikasi (session web atau bearer token): buat lirik/draf, tambah revisi, submit, withdraw, hapus draf, kelola token, kirim laporan | MUST | P2/P4 | Seluruh otorisasi dicek server-side; respons error konsisten; rate limit |
| API-06 | Skema error seragam `{error:{code,message,details?}}` dengan kode `unauthorized`, `forbidden`, `not_found`, `validation_failed`, `rate_limited`, `conflict`, `internal` | MUST | P2 | Contract test untuk setiap kode |
| API-07 | OpenAPI 3.1 spec di repo (`community/openapi.yaml`) + halaman dokumentasi API | MUST | P2 | Spec valid; test kontrak membandingkan implementasi dengan spec |
| API-08 | CORS: GET publik boleh lintas origin dengan rate limit; endpoint tulis hanya origin komunitas + bearer token; preflight benar | MUST | P2 | Test preflight & header; tidak ada `*` untuk endpoint ber-kredensial |
| API-09 | Caching: `ETag` berbasis `revisionId`, `Cache-Control` publik untuk GET published, dukungan `If-None-Match` → 304 | SHOULD | P2 | Respons 304 bekerja; cache tidak menyajikan revisi superseded setelah approve |
| API-10 | Rate limit berlapis (IP + user/token): baca 120/menit/IP; tulis 30/jam/user; login 10/menit; payload ≤512 KB | MUST | P2 | `429` + header `Retry-After`; test batas |
| API-11 | Versi API: `/api/v1` hanya perubahan aditif; breaking change → `/api/v2`; deprecation diumumkan di changelog | MUST | P2 | Kebijakan tertulis di OpenAPI/docs |

### 7.8 Integrasi Klien & Lirik Lokal (`CLIENT`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| CLIENT-01 | Engine JS Windows/Linux: modul `windows/engine/community.js` memanggil `/api/v1/lyrics/lookup`, memvalidasi `LyricsDocument v1` → format internal (detik), dan ikut race di `windows/engine/fetcher.js` dengan deadline 1500 ms | MUST | P3 | Unit test dengan transport mock: sukses, timeout, 500, respons invalid, durasi jauh; tidak memblokir sumber lain; fallback mulus |
| CLIENT-02 | Scoring & prioritas sumber: lirik komunitas published dengan word timing + kecocokan eksak diprioritaskan (lihat D-09); `sourceName: "NotchLyrics Community"`; flag `hasWordTimings` benar | MUST | P3 | Test scoring: komunitas word-level menang atas line-level; tanpa word timing tetap kompetitif; `hasWordTimings` konsisten |
| CLIENT-03 | Setting `communityLyrics` (default ON) di UI Settings/penyesuaian klien; bila OFF tidak ada request ke API komunitas; privacy note singkat | MUST | P3 | Toggle tersimpan di settings; test handleMediaState/fetcher; UI di 6 bahasa |
| CLIENT-04 | Cache komunitas: metadata `communityRevisionId`/`communityFetchedAt` disimpan bersama cache lirik; TTL lunak 7 hari; refetch/forceRefresh menghapus; API down → cache/fallback | MUST | P3 | Test cache hit/miss/stale/refetch; tidak ada crash saat metadata lama tidak ada |
| CLIENT-05 | Lirik lokal "Lirik Saya" di Electron (Windows/Linux): impor `.lrc`/`.yrc`/`.json`, tempel teks, edit timing per baris (minimal offset & timestamp) + preview, simpan override per track, hapus override, ekspor; override mengalahkan semua sumber | MUST | P3 | Test unit parser/penyimpanan; test presedensi override; runtime smoke Windows (buka app, terapkan override via UI/seed, verifikasi label & lirik); data tersimpan di `userData/local-lyrics` |
| CLIENT-06 | Lirik lokal di macOS: impor file JSON/LRC lewat UI + override per track lewat `RustBridge`/Swift; label sumber `Lokal` | MUST | P3 | Test unit Swift/ Rust + build/test macOS CI; **runtime diverifikasi hanya bila ada mesin macOS** (dicatat jujur) |
| CLIENT-07 | Lirik lokal di Tauri shell & browser extension | SHOULD | P3/P4 | Tauri: override tersimpan di user data; extension: override dari storage lokal; test unit |
| CLIENT-08 | Atribusi & tautan: sumber lirik komunitas menampilkan label + tautan "Lihat di NotchLyrics Community" (buka browser) di UI yang relevan | SHOULD | P3 | Tautan memakai `webUrl` dari API; tidak error saat offline |
| CLIENT-09 | Deep link "Buka di NotchLyrics" dari web: skema URL (mis. `notchlyrics://track?...`) atau instruksi salin; minimal menampilkan petunjuk bila protokol belum terdaftar | COULD | P4 | Terdokumentasi; tidak merusak keamanan |
| CLIENT-10 | Browser extension membaca API komunitas sebagai sumber tambahan dengan fallback; update `host_permissions` untuk domain komunitas | SHOULD | P3/P4 | Manual verification steps + unit test fungsi pemilihan sumber (diekspor untuk test) |
| CLIENT-11 | Web widget (`web/notch.js`) tidak wajib fetch sendiri; menerima data lirik dari host/embed | COULD | P4 | Kontrak widget terdokumentasi |

### 7.9 Rust Core, FFI, & Tauri (`CORE`, `TAURI`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| CORE-01 | Perluas tipe Rust (`CoreLine`, tipe internal, parser LRC/YRC) dengan `end_ms`, daftar `words` (text, start_ms, duration_ms), `main_words`, `backing_*`; tanpa memutus API aman yang ada | MUST | P3 | `cargo test` untuk parse + serialisasi; migrasi cache lama tetap terbaca |
| CORE-02 | Port sintesis word timing ke Rust dengan perilaku setara JS/Swift (termasuk tokenisasi CJK) dan test terhadap fixture bersama | MUST | P3 | Test Rust lulus korpus `tests/fixtures/lyrics-regression.json` + kasus CJK/backing |
| CORE-03 | FFI ABI v2: header `include/notchlyrics_core.h` diperbarui, fungsi versi ABI eksplisit, guard ukuran struct, `RustBridge.swift` membaca field baru dengan fallback aman bila dylib lama | MUST | P3 | `cargo test` + `macos-build-test` (compile + Swift tests) sukses; tidak crash dengan dylib ABI lama |
| CORE-04 | Sumber komunitas di Rust core: modul `fetcher/community.rs` / `community.rs` dengan klien HTTP lookup, model `serde`, timeout 1500 ms, cache TTL, fallback; basis URL dapat dikonfigurasi | MUST | P3 | Test dengan mock transport/server lokal; `fetch_track_with_cache_path` dan `fetch_lyrics` mempertimbangkan komunitas; tidak memutus test lama |
| CORE-05 | Tauri shell memakai model word timing + sumber komunitas + setting `communityLyrics`; command yang ada tetap kompatibel | MUST | P3 | `cargo test` Tauri lulus; test unit pemilihan sumber komunitas |
| TAURI-01 | Paritas Tauri: audio reactivity WASAPI, customization window, updater, autostart, ikon final, MPRIS Linux, bundling rilis | SHOULD | P5 | **Decision gate**: pengukuran nyata ukuran biner + RAM Electron vs Tauri; jika lanjut, semua item + bundle nyata di CI; jika tidak, shell diarsipkan dengan status jelas di docs |
| TAURI-02 | Audit keamanan Tauri (CSP, capabilities, izin command) | SHOULD | P5 | Checklist keamanan selesai; tidak ada command tanpa validasi |

### 7.10 Rilis, CI, & Operasional (`REL`, `OPS`)

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| OPS-01 | Salvage PR #15: rebase ke `main`, buang commit yang sudah ada di main, pertahankan `ENGINE_CONTRACT.md`, korpus `tests/fixtures/lyrics-regression.json`, test lintas parser Rust/Swift/JS, dan check `cargo test` core di CI | MUST | P0 | PR baru/terbarui lolos semua job; tidak ada perubahan perilaku tanpa test |
| OPS-02 | Perbaiki drift dokumentasi: `MILESTONE_RUST_PORTING.md` (hapus klaim "v2.5.0 complete"/M5 selesai yang salah), `windows/MILESTONES.md` (versi 2.4.0), tautkan `PRD.md` | MUST | P0 | Tidak ada klaim versi/status yang bertentangan dengan fakta repo |
| OPS-03 | Script + CI check sinkronisasi versi di semua lokasi (VERSION, Info.plist, package.json, manifest extension, Cargo.toml core & Tauri, tauri.conf.json, ffi.rs, user-agent, site, README) | MUST | P0 | CI gagal bila ada versi tidak sinkron; test script lulus di main |
| OPS-04 | Bersihkan remote branch yang sudah merged (kecuali yang masih aktif) setelah konfirmasi | SHOULD | P0 | Daftar branch remote rapi |
| REL-01 | Semua PR wajib lolos 5 job CI yang ada + job `community-checks` baru setelah komunitas ada; merge hanya saat semua `conclusion=success` | MUST | P0+ | Tidak ada merge dengan job `cancelled`/`queued`/`failed` |
| REL-02 | Job macOS di `release.yml` menjalankan `tests/run.sh` + `cargo test` core sebelum packaging; rilis juga menjalankan gate komunitas bila relevan | MUST | P0 | Release workflow gagal bila test Swift/Rust gagal |
| REL-03 | Smoke test runtime otomatis: Windows launch/exit; Linux AppImage launch di xvfb; macOS `codesign --verify` + launch check di runner | SHOULD | P5 | Job CI membuktikan aplikasi bisa start/stop |
| REL-04 | Code signing Windows (bila sertifikat tersedia) & notarisasi macOS (bila kredensial tersedia) | SHOULD | P5 | Artefak terverifikasi; jujur bila kredensial tidak tersedia |
| REL-05 | Benchmark ringan CPU/RAM/waktu fetch sebagai regression guard | COULD | P5 | Baseline tercatat di docs |
| OPS-05 | Observability komunitas: structured logging, error tracking, metrik API (p95, error rate), alert; backup harian + uji restore | MUST | P5/P6 | Dashboard/alert aktif; restore test terdokumentasi |

### 7.11 Peningkatan Daya Saing (`EDGE`)

> Ditambahkan di revisi 1.1. Semua `EDGE-*` berprioritas SHOULD/COULD sehingga **tidak memblokir gate rilis `v3.0.0`**; alasan penundaan dicatat di PR. Rujukan kompetitif ada di §19.

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| EDGE-01 | Metadata & badge kualitas publik: field aditif `quality` (`wordLevel`, `translationComplete`, `reviewed`), `hasTranslation`, `translationLanguages`, agregat laporan timing; tampil di halaman track, hasil pencarian, dan API | SHOULD | P4 | Dihitung dari data published (bukan input manual); klien lama tetap kompatibel; lirik tanpa word timing tidak berlabel word-level |
| EDGE-02 | Siklus terjemahan/romaji: pilih base lyric, editor berdampingan per baris dengan validasi jumlah baris, indikator kelengkapan, serta penandaan `needs_update` + notifikasi ke pemilik saat revisi base baru published | SHOULD | P4 | Base revision approved → terjemahan tertaut ditandai; editor menolak baris tidak selaras; terjemahan tidak pernah menimpa base; test unit/E2E |
| EDGE-03 | Konkurensi edit optimistis: `baseRevisionId`/`If-Match` saat membuat revisi; `409 conflict` + UI diff tiga-arah/gabung/fork bila dasar sudah berubah | SHOULD | P4 | Dua editor bersamaan: yang kedua menerima `conflict`, tidak ada overwrite senyap; contract test API + E2E |
| EDGE-04 | `recent-changes` & rollback: umpan publik revisi published (tanpa PII) + aksi moderator rollback ke revisi published sebelumnya sebagai revisi baru ber-audit (histori tidak dihapus) | SHOULD | P4 | Umpan hanya published; rollback hanya moderator/admin, tercatat `audit_log`, lirik langsung kembali ke versi sebelumnya; test RBAC |
| EDGE-05 | Laporan `wrong_timing` terstruktur: pilih baris/kata + offset yang diharapkan; pemilik/moderator mendapat tautan editor dengan baris tertandai; agregat per revisi | SHOULD | P4 | Indeks baris/kata tervalidasi; tanpa PII; rate limit; test laporan → tautan editor |
| EDGE-06 | Pencarian romaji/transliterasi & alias: indeks `romaji`, alias judul/artis, normalisasi diakritik; hasil menjelaskan alasan cocok (judul/artis/romaji/potongan lirik) | SHOULD | P4 | Query `kimi ga hitori` menemukan `君がひとり` pada seed; ranking & paginasi; query kosong/aneh aman |
| EDGE-07 | Kustomisasi tampilan notch/overlay: preset tema (default, minimal, kontras tinggi), font/ukuran, warna aksen, opacity, posisi, kecepatan animasi; tersimpan per perangkat; hormati `prefers-reduced-motion` | SHOULD | P5 | Tiap preset tersimpan & diterapkan; tanpa regresi performa (REL-05); screenshot per platform hanya diklaim bila runtime dijalankan |
| EDGE-08 | Mode duet/multi-vokal & terjemahan sinkron: render `mainWords` vs `backingWords` terpisah saat data ada + opsi tampilan terjemahan per baris mengikuti pergantian baris | SHOULD | P5 | Fixture duet/backing tampil benar tanpa overflow; terjemahan berganti tepat di batas baris; tanpa perubahan skema |
| EDGE-09 | Offset manual per track: langkah 50 ms (shortcut keyboard/global), reset, tersimpan lokal dan ikut ekspor override; verifikasi dukungan media session per platform (SMTC/MPRIS/MediaRemote) | SHOULD | P5 | Offset menggeser line & word timing secara deterministik dan persisten; test unit; runtime per platform hanya diklaim bila diuji |
| EDGE-10 | Kartu lirik & embed: kartu berbagi (kutipan terbatas + metadata + atribusi + tautan kanonik) dan iframe embed lirik published; batas kutipan ditinjau owner | COULD | P5 | Hanya published (unpublished 404); XSS aman; atribusi/lisensi tampil; OG image test; checklist legal |
| EDGE-11 | Hub artis/album/bahasa: halaman agregasi track, lirik, terjemahan, dan word timing published + navigasi jelajah | COULD | P5 | Canonical & sitemap; paginasi; hanya konten published; test |
| EDGE-12 | Dashboard transparansi publik `/stats`: jumlah lirik published, bahasa, kontributor, median waktu moderasi, laporan selesai, status API; agregat tanpa PII | COULD | P5 | Angka konsisten dengan DB; tanpa data internal/PII; cache; test |
| EDGE-13 | Visualisasi per-syllable Latin (opsional): derivasi suku kata di klien untuk lirik Latin, fallback ke per-kata; tidak mengubah `LyricsDocument` | COULD | P5 | Test deterministik korpus (EN/ES/ID); durasi/monotonic tetap; setting opt-in; test SYNC tidak berubah |
| EDGE-14 | Interoperabilitas LRCLIB word-sync: parser `lyricsfile` YAML (`lines[].words`) + flag `hasWordSync` di klien; fixture offline; fallback ke LRC/format lama | SHOULD | P5 | Mock test `hasWordSync` true/false; fallback utuh; tidak ada dependensi wajib baru; test LRCLIB lama lulus |

---

### 7.12 Lyric Provenance Passport (`PROV`)

Provenance adalah envelope aditif di luar LyricsDocument v1 agar dokumen lirik tetap kompatibel dan sumber dapat ditelusuri tanpa mencampur kepemilikan hak dengan asal teknis.

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| PROV-01 | Identitas asal: source kind, provider/source ID, retrieval timestamp, canonical source URL atau local/community identifier bila tersedia | MUST | P3 | Adapter/provider tests mempertahankan metadata; field tidak diketahui dinyatakan unknown/null, bukan dibuat-buat |
| PROV-02 | Track identity envelope: normalized artist/title, duration, explicit variant dan BCP-47 content language | MUST | P3 | Track matching fixture membedakan live/cover/remix/acoustic dan bahasa; tidak menggabungkan varian yang tidak cocok |
| PROV-03 | Integrity identity: document version, community revision ID bila berlaku, content hash dan hubungan superseded/revision | MUST | P3 | Hash deterministik untuk canonical serialization; perubahan isi menghasilkan hash berbeda; revision lama tidak ditimpa |
| PROV-04 | Attribution and license: simpan atribusi dan lisensi hanya dari sumber yang menyediakannya; pisahkan provider, submitter, publisher, dan rights holder | MUST | P3 | API/klien menampilkan status diketahui/tidak diketahui; tidak mengklaim kontributor sebagai pemegang hak |
| PROV-05 | Timing provenance: native, synthesized, manually edited, atau unavailable; coverage line/word/backing | MUST | P3 | Fixture membedakan timing asli dari sintesis; UI, resolver dan API tidak melabeli synthesized sebagai native |
| PROV-06 | Verification events: schema validation, moderator review, accepted correction, report/takedown disposition dengan waktu dan aktor/role yang aman dipublikasikan | MUST | P4 | Audit trail immutable; public response tidak mengekspos PII atau informasi moderator yang privat |
| PROV-07 | Privacy projection: public passport hanya mengeluarkan field aman; tidak memuat email, token, IP, private note atau path lokal pengguna | MUST | P3 | Contract/security tests memeriksa redaction untuk guest, member, moderator dan API token |

### 7.13 Explainable Quality Index (`QIDX`)

Quality Index adalah indikator **kelengkapan dan evidence**, bukan klaim bahwa teks lirik benar secara objektif. Skor hanya boleh dihitung dari komponen yang dapat diperiksa dan alasannya harus dapat dijelaskan.

| ID | Requirement | Prioritas | Fase | Kriteria penerimaan |
|---|---|---|---|---|
| QIDX-01 | Deterministic quality breakdown: metadata completeness, format validity, timing coverage/source type, language metadata, provenance completeness, verification events | MUST | P4 | Input identik menghasilkan output identik; tiap komponen dan alasan dapat ditampilkan/diaudit |
| QIDX-02 | Missing evidence semantics: data yang tidak tersedia tetap `unknown`, bukan otomatis dianggap benar atau salah | MUST | P4 | Test untuk missing provider, attribution, license, language dan verification event |
| QIDX-03 | Accuracy-claim guard: dilarang menyebut skor sebagai lyric accuracy atau percentage correctness tanpa benchmark manusia yang representatif, metodologi dan periode yang dipublikasikan | MUST | P4 | Copy/API/docs tidak memakai klaim akurasi; benchmark gate terdokumentasi bila kelak dibuat |
| QIDX-04 | Popularity separation: play count, views, likes atau reputasi kontributor tidak boleh menjadi bukti kebenaran teks/timing | MUST | P4 | Unit test scoring; kontribusi populer tidak otomatis menaikkan correctness/completeness |
| QIDX-05 | Explainability and compatibility: API mengembalikan komponen/alasan secara additive; klien lama mengabaikan field yang tidak dikenal | MUST | P4 | OpenAPI contract test, compatibility fixture dan UI state saat skor belum tersedia |

## 8. Data Model & Format Lirik

### 8.1 Skema Database (Supabase Postgres)

| Tabel | Kolom kunci | Catatan |
|---|---|---|
| `profiles` | `id` (PK = `auth.users.id`), `username` (unik, 3–30 `[a-z0-9_]`), `display_name`, `avatar_color`, `role` (`member|trusted|moderator|admin`), `locale`, `banned_until`, `created_at`, `deleted_at` | Trigger `on auth.users insert` membuat profil; email tidak disimpan di tabel publik |
| `tracks` | `id`, `slug` (unik), `title`, `artist`, `album`, `duration_ms`, `variant`, `language_original`, `fingerprint` (unik), `merged_into_id` (FK self), `locked`, `created_by`, `created_at`, `updated_at` | `fingerprint = sha256(lower(trim(artist)) + "\|" + lower(trim(title)) + "\|" + lower(trim(variant ?? "")))`; pencocokan durasi ±3000 ms saat lookup |
| `track_aliases` | `id`, `track_id`, `title`, `artist`, `source`, `created_at` | Untuk judul alternatif/romanisasi |
| `lyrics` | `id`, `track_id`, `language` (BCP-47), `kind` (`original|translation`), `base_lyric_id` (FK `lyrics.id`, wajib untuk translation), `status` (`draft|pending|published|changes_requested|rejected|archived`), `current_revision_id`, `current_published_revision_id`, `created_by`, `created_at`, `published_at` | Unik parsial: satu `original` published per `(track_id, language)` |
| `lyric_revisions` | `id`, `lyric_id`, `revision_no`, `document` (jsonb, `LyricsDocument v1`), `change_summary`, `forked_from_revision_id`, `status` (`draft|pending|changes_requested|rejected|published|superseded|withdrawn|archived`), `created_by`, `created_at`, `reviewed_by`, `reviewed_at`, `review_note` | Imutabel setelah keluar dari `draft`; hanya status yang berubah saat review |
| `reports` | `id`, `target_type` (`track|lyric|revision|comment|user`), `target_id`, `reason` (`spam|wrong_timing|copyright|abuse|other`), `details`, `reporter_id`, `status` (`open|resolved|dismissed`), `resolved_by`, `resolution_note`, `created_at` | Laporan copyright dapat langsung ditangani admin |
| `comments` | `id`, `lyric_id`, `author_id`, `parent_id`, `body`, `status` (`visible|hidden|deleted`), `created_at` | Fase 4; body max 2000 karakter |
| `quality_feedback` | `id`, `revision_id`, `user_id`, `kind` (`accurate|needs_work`), `created_at` | Fase 4; unik `(revision_id, user_id)` |
| `api_tokens` | `id`, `user_id`, `name`, `token_hash` (SHA-256), `prefix`, `scopes` (text[]), `last_used_at`, `revoked_at`, `created_at` | Plain token hanya tampil sekali |
| `notifications` | `id`, `user_id`, `kind`, `payload` (jsonb), `read_at`, `created_at` | Fase 4 |
| `audit_log` | `id`, `actor_id`, `action`, `target_type`, `target_id`, `metadata` (jsonb), `created_at` | Imutabel (tanpa policy update/delete); hanya admin baca |
| `rate_limit_events` | disimpan di memori/Redis-like atau tabel ringan; minimal dicek di API layer | Implementasi dapat memakai Upstash/DB; kontrak perilaku yang diuji |

**RLS (garis pertahanan berlapis):** semua tabel `enable row level security`. Publik hanya boleh `SELECT` baris published/visible lewat view/API; penulisan hanya lewat server (service role) setelah otorisasi aplikasi. Service role key hanya di server (env Vercel), tidak pernah dikirim ke browser.

### 8.2 Indeks wajib
- `lyrics (track_id, status)`, `lyric_revisions (lyric_id, status)`, `lyric_revisions (status, created_at)` untuk antrean.
- `tracks` trigram/`tsvector` untuk pencarian judul/artis; pencarian potongan lirik memakai `to_tsvector` pada dokumen published (atau tabel FTS terpisah `lyrics_search`).
- `reports (status, created_at)`, `audit_log (created_at desc)`, `api_tokens (user_id)`.

### 8.3 `LyricsDocument v1` (kanonik, API & lokal)

```json
{
  "schemaVersion": 1,
  "language": "ja",
  "lines": [
    {
      "timeMs": 12000,
      "endTimeMs": 18500,
      "text": "君がひとり",
      "romaji": "kimi ga hitori",
      "words": [
        { "text": "君", "timeMs": 12000, "durationMs": 420 }
      ],
      "mainWords": [
        { "text": "君", "timeMs": 12000, "durationMs": 420 }
      ],
      "backingText": "ひとり",
      "backingTimeMs": 16000,
      "backingEndTimeMs": 18200,
      "backingIsSuffix": true,
      "backingWords": [
        { "text": "ひとり", "timeMs": 16000, "durationMs": 1100 }
      ]
    }
  ]
}
```

Aturan validasi (server & klien):
1. `schemaVersion = 1`; `language` BCP-47 valid.
2. `lines` 0–1000 item, diurutkan `timeMs` menaik ketat (boleh sama hanya jika salah satunya instrumental kosong? Tidak — wajib menaik; baris Instrumental diwakili `text: ""`).
3. `timeMs`, `endTimeMs`, `durationMs` integer ≥ 0. `endTimeMs` (jika ada) > `timeMs`; tidak melebihi durasi track + 5000 ms (jika durasi diketahui).
4. `words`/`mainWords`/`backingWords`: setiap item `text` non-kosong, `timeMs` menaik non-overlap (toleransi 0), `durationMs ≥ 50` praktis; seluruh kata berada dalam `[timeMs, endTimeMs + 5000]` baris.
5. `backingTimeMs`/`backingEndTimeMs` berada dalam `[timeMs, nextLineTimeMs]`; `backingIsSuffix` boolean.
6. Teks: UTF-8, tanpa karakter kontrol kecuali newline di dalam field yang diizinkan (baris tunggal tidak boleh newline); panjang total dokumen ≤512 KB.
7. Field tak dikenal ditolak (validator strict) pada versi skema ini; penambahan field = `schemaVersion` baru atau field opsional yang didokumentasikan (aditif).
8. Konversi: engine JS internal memakai detik (`time`, `duration`, `endTime`); adapter `ms ↔ s` wajib membulatkan ke 3 desimal; Rust/Swift memakai ms seperti API.

### 8.4 Konversi format
- **LRC**: `[mm:ss.xx]text`; Enhanced LRC `<mm:ss.xx>` per kata → `words`; baris kosong ber-timestamp → instrumental (`text: ""`).
- **YRC**: parser NetEase yang ada (`parseYRC`) memetakan timing kata native.
- **Ekspor JSON** selalu `LyricsDocument v1`.
- **Impor YRC/LRC** harus melewati validator yang sama sebelum menjadi draf.

---

## 9. API v1 — Ringkasan Kontrak

Semua respons JSON UTF-8. Base URL produksi: `https://notchlyrics.mrr.my.id/community`. Auth web: cookie sesi Supabase (httpOnly). Auth mesin: `Authorization: Bearer nlc_...`.

### 9.1 Endpoint

| Method | Path | Auth | Ringkasan |
|---|---|---|---|
| GET | `/api/v1/health` | publik | Status API/DB |
| GET | `/api/v1/tracks/search` | publik | Cari track (`q`, `title`, `artist`, `durationMs`, `language`, `hasWordTimings`, `limit`, `cursor`) |
| GET | `/api/v1/lyrics/lookup` | publik | Lookup klien (`title`, `artist`, `album?`, `durationMs`, `language?`); mengembalikan `match` terbaik + metadata |
| GET | `/api/v1/lyrics/{id}` | publik* | Dokumen published + metadata (`*pemilik/moderator` dapat melihat status lain) |
| GET | `/api/v1/lyrics/{id}/revisions` | publik* | Daftar revisi published (pemilik/moderator: semua) |
| GET | `/api/v1/lyrics/{id}/export?format=lrc\|yrc\|json` | publik* | Ekspor |
| GET | `/api/v1/recent-changes` | publik | Umpan revisi published terbaru tanpa PII (`cursor`, `language`, `limit`) — `EDGE-04`, SHOULD Fase 4 |
| POST | `/api/v1/lyrics` | sesi/token | Buat lirik baru + revisi draf (body: `track`, `language`, `kind`, `baseLyricId?`, `document`, `changeSummary?`, `submit?: boolean`) |
| POST | `/api/v1/lyrics/{id}/revisions` | sesi/token | Tambah revisi (draft/pending) |
| POST | `/api/v1/lyrics/{id}/revisions/{revId}/submit` | sesi/token | Ajukan review |
| POST | `/api/v1/lyrics/{id}/revisions/{revId}/withdraw` | sesi/token | Tarik pengajuan |
| DELETE | `/api/v1/lyrics/{id}` | sesi/token | Hapus draf milik sendiri (soft delete) |
| GET | `/api/v1/me` / `/api/v1/me/lyrics` | sesi/token | Profil & daftar lirik/revisi sendiri |
| GET/POST/DELETE | `/api/v1/me/tokens` | sesi | Kelola token API (Fase 4) |
| POST | `/api/v1/reports` | sesi/token | Kirim laporan |
| GET | `/api/v1/mod/queue` | moderator | Antrean revisi pending |
| POST | `/api/v1/mod/revisions/{id}/decision` | moderator | `{decision: approve\|reject\|request_changes, note}` |
| POST | `/api/v1/mod/tracks/merge` | moderator | `{sourceTrackId, targetTrackId}` |
| POST | `/api/v1/mod/lyrics/{id}/archive` | moderator/admin | Arsip/takedown + alasan |
| GET | `/api/v1/admin/reports` / `POST /api/v1/admin/reports/{id}/resolve` | moderator/admin | Kelola laporan |
| PATCH | `/api/v1/admin/users/{id}` | admin | Ubah peran/ban |

> Endpoint moderasi/admin boleh diimplementasikan sebagai server actions untuk UI web pada P2, tetapi harus tersedia konsisten sebagai route API sebelum P4 (kontrak OpenAPI).

### 9.2 Contoh `GET /api/v1/lyrics/lookup` (sukses)

```json
{
  "match": {
    "lyricId": "8f6c...",
    "revisionId": "0d2a...",
    "track": { "id": "t_...", "title": "…", "artist": "…", "durationMs": 245000, "slug": "artist-title" },
    "language": "ja",
    "kind": "original",
    "hasWordTimings": true,
    "hasTranslation": true,
    "translationLanguages": ["en", "id"],
    "quality": { "wordLevel": true, "translationComplete": true, "reviewed": true },
    "document": { "schemaVersion": 1, "language": "ja", "lines": [] },
    "translations": [ { "lyricId": "…", "language": "en", "lines": [] } ],
    "source": "community",
    "license": "CC-BY-SA-4.0 (annotations); lyrics © respective rights holders",
    "webUrl": "https://notchlyrics.mrr.my.id/community/tracks/artist-title",
    "updatedAt": "2026-12-19T10:00:00Z"
  },
  "candidates": []
}
```

Jika tidak ada kecocokan: `{ "match": null, "candidates": [] }` dengan status 200. Error validasi memakai §7.7 `API-06`.

### 9.3 Kontrak klien
- Deadline total 1500 ms; timeout/5xx/invalid response diabaikan tanpa log error ke pengguna.
- Klien mengirim judul/artis/durasi persis dari media session (judul/artis bisa mengandung versi/remaster; server melakukan normalisasi dan mengembalikan kandidat bila cocok).
- Klien tidak pernah mengirim data pribadi pengguna; hanya metadata track.
- `webUrl` dipakai untuk atribusi/tautan; tidak ada tracking unik per pengguna.
- Revisi baru untuk lirik yang sudah ada SHOULD menyertakan `baseRevisionId` (atau `If-Match`); bila dasar sudah berubah, server membalas `409 conflict` agar perubahan orang lain tidak tertimpa (`EDGE-03`).
- Field kualitas (`quality`, `hasTranslation`, `translationLanguages`) bersifat aditif/opsional; klien lama tetap berjalan tanpa field tersebut (`EDGE-01`).

---

## 10. UX Flows (Web Komunitas)

### 10.1 Peta halaman
| Route | Isi |
|---|---|
| `/` | Hero + pencarian, lirik terbaru/populer, statistik komunitas, CTA kontribusi |
| `/search` | Hasil pencarian + filter bahasa/word timing/terjemahan |
| `/recent-changes` | Umpan revisi published terbaru tanpa PII (`EDGE-04`; SHOULD Fase 4) |
| `/tracks/[slug]` | Metadata track, viewer lirik dengan preview karaoke & pemilih bahasa/terjemahan/revisi, kontributor, lisensi, tombol unduh/ekspor, "Sunting"/"Fork"/"Laporkan", "Buka di NotchLyrics" |
| `/new` | Buat lirik baru: pilih/buat track → editor |
| `/lyrics/[id]/edit` | Editor lirik (khusus pemilik/berizin) |
| `/dashboard` | Draf, pending, changes requested, published milik saya; token API; pengaturan akun |
| `/moderation` | Antrean review + diff + keputusan |
| `/moderation/tracks` | Merge duplikat, alias, arsip |
| `/moderation/reports` | Antrean laporan |
| `/admin/users` | Peran, ban, audit log |
| `/u/[username]` | Profil publik kontributor |
| `/artists/[slug]`, `/albums/[slug]`, `/languages/[code]` | Hub agregasi konten published per artis/album/bahasa (`EDGE-11`; COULD Fase 5) |
| `/embed/tracks/[slug]` | Embed pemutar lirik published + atribusi + tautan kanonik (`EDGE-10`; COULD Fase 5) |
| `/stats` | Statistik publik & transparansi komunitas, agregat tanpa PII (`EDGE-12`; COULD Fase 5) |
| `/guidelines` | Panduan gaya kontribusi |
| `/docs/api` | Dokumentasi API (dari OpenAPI) |
| `/terms`, `/privacy`, `/dmca` | Halaman legal |

### 10.2 Alur kontributor: posting lirik baru
1. Login (magic link/OAuth) → verifikasi email → onboarding username.
2. Klik **Kontribusi** → cari track yang ada; jika tidak ada, buat track baru (judul, artis, album opsional, durasi, varian).
3. Tempel lirik atau unggah file LRC/YRC/JSON → sistem memvalidasi & menampilkan error per baris.
4. Editor: atur timestamp baris (input atau tap-to-sync dengan audio lokal di browser), opsional word timing/sintesis otomatis, romaji, backing vocal, terjemahan.
5. Preview karaoke menampilkan hasil seperti di notch.
6. **Ajukan Review** → status `pending`; pemilik melihat status di dasbor; notifikasi saat diputuskan.
7. Moderator meninjau diff → approve/reject/request changes. Bila approve, lirik published dan dapat diambil klien.

### 10.3 Alur edit lirik published
1. Pemilik membuka lirik published miliknya → **Sunting** (atau pengguna lain **Fork**).
2. Editor bekerja di revisi baru `draft/pending`; versi live tetap tampil ke publik.
3. Setelah approve, revisi baru menjadi live; versi lama `superseded` dan tetap terlihat di riwayat publik.

### 10.4 Alur moderasi
1. `/moderation` menampilkan antrean FIFO dengan badge risiko auto-check (duplikat, timing aneh, akun baru, rate tinggi).
2. Moderator membuka diff baris/kata, memutar preview bila perlu (audio lokal moderator tidak diunggah).
3. Keputusan + catatan; untuk kontribusi trusted, revisi langsung published dan masuk audit.
4. Laporan pengguna masuk `/moderation/reports`; moderator dapat menyembunyikan komentar, mengarsipkan lirik, atau meneruskan ke admin untuk takedown.
5. Semua keputusan tercatat di `audit_log`.

### 10.5 Alur lirik lokal (aplikasi desktop)
1. Pengguna membuka pengaturan/lirik → **Lirik Saya** → pilih lagu yang sedang/akan diputar.
2. Impor file atau tempel teks → validasi → edit timing minimum (timestamp/offset) → simpan override.
3. Saat lagu diputar, override lokal dipakai lebih dulu; label sumber menunjukkan `Lokal`.
4. Ekspor untuk dibagikan atau salin ke editor web komunitas (deep link/ekspor JSON). Fase 4: submit langsung dengan token perangkat.

---

## 11. Arsitektur Teknis & Perubahan Repo

### 11.1 Struktur yang ditambahkan
```text
PRD.md                              # Dokumen ini (sumber kebenaran produk)
community/                          # Aplikasi Next.js + TypeScript (web komunitas + API v1)
  src/app/                          # Halaman & route handler /api/v1/*
  src/lib/                          # domain, validasi LyricsDocument, repository Supabase, auth, rate limit
  src/components/                   # UI editor, viewer karaoke (memanfaatkan web/notch.*)
  supabase/migrations/              # SQL migrations (skema, RLS, indeks, fungsi)
  supabase/seed.sql                 # Seed lokal/staging (idempoten)
  openapi.yaml                      # Kontrak API v1
  tests/                            # Vitest unit/contract + Playwright E2E
  .env.example                      # Tanpa secret
tests/fixtures/lyrics-regression.json  # Korpus lintas bahasa (dari salvage PR #15)
ENGINE_CONTRACT.md                  # Kontrak engine lintas platform (dari salvage PR #15)
windows/engine/community.js         # Sumber komunitas di engine JS
windows/app/local-lyrics.js         # Penyimpanan & override lirik lokal Electron
core/src/community.rs               # Klien + model komunitas Rust core
core/src/timing.rs                  # Sintesis word timing Rust (atau modul setara)
```

### 11.2 Alur data klien
```text
Desktop app (Electron JS / Rust core / Tauri)
  ├─ Lirik lokal (override)  ── prioritas tertinggi (jika ada)
  ├─ Race sumber jaringan: LRCLIB, NetEase, Kugou, Kuwo, [NotchLyrics Community]
  │     └─ GET /api/v1/lyrics/lookup (deadline 1500 ms) → LyricsDocument v1 → adapter detik/ms
  ├─ Skoring & pemilihan (D-09) → renderer notch (karaoke)
  └─ Cache lokal (DiskLyricsCache / CacheManager) + metadata komunitas, TTL lunak 7 hari
```

### 11.3 CI/CD
- `ci-build.yml` tetap 5 job + **job baru `community-checks`** (Node 24): `npm ci`, lint, typecheck, unit/contract test, build Next.js, Playwright smoke dengan backend mock/local tanpa secret. Job berjalan di PR & main.
- `release.yml`: tambah gate test Swift + Rust core di job macOS dan test komunitas bila menyentuh `community/`; rilis tetap tag `v*`.
- Deploy komunitas: Vercel project terpisah dari `site/` (root directory `community/`), env di dashboard Vercel; migrasi Supabase dijalankan lewat Supabase CLI pada staging/prod oleh owner/CI dengan secret yang disediakan owner. **Tidak ada secret di repo.**
- Feature flag/konfigurasi klien: `COMMUNITY_API_BASE` (default produksi, dapat dioverride saat build/test), setting pengguna `communityLyrics` (default ON).

### 11.4 Ketergantungan eksternal (aksi owner, bukan pekerjaan kode)
1. Proyek Supabase (staging + produksi) dan kunci API; koneksi DB untuk migrasi.
2. Proyek Vercel untuk `community/` melayani path `https://notchlyrics.mrr.my.id/community` (rewrite domain utama ke deployment community atau reverse proxy; klien memakai env default).
3. OAuth app GitHub & Google (client ID/secret) dan pengaturan redirect URL Supabase.
4. Pengiriman email magic link (Supabase SMTP default atau penyedia lain) dan uji deliverability.
5. Peninjauan legal owner atas Terms/Privacy/DMCA/License sebelum launch.
6. Akun admin/moderator awal; keputusan nama domain & kebijakan konten.
7. Kredensial signing Windows / notarization Apple bila signing ingin diaktifkan.

---

## 12. Non-Functional Requirements

| Kategori | Requirement |
|---|---|
| Performa | API read cached p95 <300 ms; uncached <500 ms; lookup klien timeout 1500 ms; halaman web LCP <2.5 s pada koneksi cepat; editor responsif untuk 1000 baris |
| Ketersediaan | Target 99.5% bulanan untuk API publik; degradasi anggun saat down (klien fallback); health check dan alert |
| Keamanan | OWASP ASVS dasar; semua input divalidasi server; XSS dicegah dengan render teks; CSRF untuk cookie; token API di-hash; rate limit; RLS aktif; secret hanya di env; dependency lockfile; audit log; tidak ada `dangerouslySetInnerHTML` untuk konten pengguna |
| Privasi | Data minimal; email privat; tidak ada pelacakan iklan; ekspor/hapus akun; kebijakan retensi (draf terhapus setelah 90 hari? → simpan soft-delete 30 hari lalu hapus permanen; audit disimpan 2 tahun) |
| Aksesibilitas | WCAG 2.2 AA untuk halaman publik & editor; navigasi keyboard penuh; screen reader label; reduced motion |
| Internasionalisasi | 6 locale UI; konten BCP-47; dukungan tampilan RTL untuk konten Arab/Ibrani; format tanggal sesuai locale |
| SEO | SSR/ISR untuk halaman publik; sitemap; metadata Open Graph; canonical; halaman unpublished `noindex`/404 |
| Observability | Structured logs; error tracking; metrik API (latency, error rate, 429); metrik produk (submission, approval time); alert untuk error rate/availability |
| Backup/DR | Backup harian Supabase; uji restore minimal sekali sebelum launch; prosedur rollback migrasi & deploy terdokumentasi |
| Biaya | MVP harus muat di kuota gratis/rendah Supabase + Vercel; hindari layanan berbayar baru tanpa persetujuan owner |

---

## 13. Rencana Eksekusi Bertahap

Setiap task = satu PR (boleh digabung bila saling bergantung dan kecil) dengan judul menyebut ID, mis. `fix(engine): CJK tokenization in word timing (SYNC-01)`.

### Phase 0 — Hygiene & Baseline
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P0.1 | Salvage PR #15 ke branch baru dari `main`: `ENGINE_CONTRACT.md`, `tests/fixtures/lyrics-regression.json`, test Rust/Swift/JS korpus, check cargo core di CI | — | CI 5/5 success (termasuk `macos-build-test`); tes korpus gagal bila parser rusak |
| P0.2 | Perbaiki `MILESTONE_RUST_PORTING.md` & `windows/MILESTONES.md`; tautkan `PRD.md` di README | — | Tidak ada klaim versi/status palsu; `git grep` klaim lama bersih |
| P0.3 | Script `scripts/check-versions.js` + job CI | — | Test script mendeteksi versi palsu; lulus di main |
| P0.4 | Hapus remote branch merged (setelah daftar dikonfirmasi) | P0.1 | `git branch -r` hanya menyisakan branch aktif |
| P0.5 | Gate test di `release.yml` (macOS Swift+Rust; Node sudah ada) | P0.1 | Dry-run workflow valid; job macOS memanggil test sebelum package |

### Phase 1 — Kualitas Sinkronisasi (target `v2.4.2`)
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P1.1 | `SYNC-01` tokenisasi CJK di `windows/engine/timing.js` | — | Test baru + semua suite lama lulus; verifikasi manual output `君がひとり` ≥3 word |
| P1.2 | `SYNC-02` + `SYNC-03` sintesis saat load cache & `hasWordTimings` | — | Test cache lama → punya `words`; metadata benar; tidak ada regresi cache test |
| P1.3 | `SYNC-04` partisi backing vocal | — | Test kasus gabungan main+backing lulus |
| P1.4 | `SYNC-05` perluas korpus/test sintesis lintas bahasa | P0.1, P1.1–P1.3 | Semua suite Node lulus; fixture dipakai juga Rust/Swift |
| P1.5 | Rebuild + install lokal Windows, smoke test launch; PR rilis `v2.4.2` terpisah (semua versi + changelog + tag + pantau release run) | P1.1–P1.4, P0.2–P0.5 | 7 suite lulus; run CI PR/main success; rilis punya aset dan log sukses; tidak ada klaim berlebih |

### Phase 2 — Fondasi Komunitas (target `v2.5.0`)
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P2.1 | Scaffold `community/` (Next.js TS, lint/typecheck/test/build), `.env.example`, layout DB & migrasi Supabase + RLS + seed idempoten | D-01/D-02 | Migrasi dari DB kosong sukses; seed 2x idempoten; `npm run build` sukses tanpa secret |
| P2.2 | `CONTRACT-02`: validator `LyricsDocument v1` + konverter LRC/YRC + unit test (pakai fixture bersama) | P0.1 | Semua aturan §8.3 diuji; roundtrip lulus |
| P2.3 | `EDIT-01`: Supabase Auth (magic link, GitHub, Google), onboarding username, proteksi route, profil dasar, pengaturan locale, hapus akun | P2.1 | E2E auth mock/local; route terproteksi; RLS terbukti |
| P2.4 | `API-01..04`, `API-06..08`, `API-11`, `WEB-01..06`, `WEB-08..09`: API baca + halaman publik + viewer karaoke + SEO + OpenAPI | P2.1, P2.2 | Contract test OpenAPI; Playwright halaman; curl lookup seed; audit axe |
| P2.5 | `EDIT-02..13` (kecuali audio lokal SHOULD): editor draf, timing baris/kata, sintesis, romaji/terjemahan/backing, impor/ekspor, submit/withdraw, revisi & diff, fork, validasi XSS | P2.2, P2.3 | E2E: buat draf → edit → submit → status; test payload jahat ditolak |
| P2.6 | `MOD-01..09`: antrean, keputusan transaksional, diff, auto-check, merge track, laporan/takedown, peran/ban, audit log, rate limit | P2.3, P2.5 | E2E moderasi (member→pending→moderator approve→published); test RBAC tiap peran; audit lengkap |
| P2.7 | Halaman statis/panduan + dokumentasi API + `site/` link | P2.4 | Link berfungsi; halaman panduan 6 locale |
| P2.8 | Job CI `community-checks` + Playwright | P2.1–P2.6 | Job hijau di PR & main; tanpa secret |

### Phase 3 — Integrasi Klien & Lirik Lokal (target `v2.5.0`)
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P3.1 | `CONTRACT-03`, `CORE-01`, `CORE-02`: tipe Rust word timing/backing + parser + sintesis CJK setara; migrasi cache aman | P1.4 | `cargo test` + fixture korpus lulus; cache lama terbaca |
| P3.2 | `CORE-03`: FFI ABI v2 + header + `RustBridge.swift` fallback aman | P3.1 | `cargo test` + `macos-build-test` sukses; tidak crash dengan dylib lama |
| P3.3 | `CORE-04`: sumber komunitas di Rust core (lookup, timeout, cache TTL, mock test) | P2.4, P3.1 | Test mock sukses/timeout/invalid; `fetch_track*` mempertimbangkan komunitas |
| P3.4 | `CLIENT-01..04`: engine JS komunitas, scoring/prioritas, setting toggle, cache metadata, label sumber | P2.4, P1.4 | Semua suite Node lulus; mock HTTP test; tidak memblokir sumber lain; setting tersimpan |
| P3.5 | `CLIENT-05`: Lirik Saya di Electron (impor/tempel/edit/override/ekspor + UI 6 bahasa + IPC) | P3.4 | Unit test + runtime smoke Windows (override aktif, label `Lokal`, hapus override); tidak ada data keluar tanpa aksi pengguna |
| P3.6 | `CLIENT-06`: Lirik Saya di macOS (Swift + RustBridge) | P3.2 | Swift unit test + macOS CI build sukses; runtime ditandai belum terverifikasi lokal |
| P3.7 | `CORE-05`: Tauri memakai word timing + sumber komunitas + setting | P3.3 | `cargo test` Tauri lulus; test unit pemilihan sumber |
| P3.8 | `CLIENT-08` atribusi/tautan + `CLIENT-10` extension (SHOULD) | P3.4 | Tautan aman offline; extension punya test fungsi ekstraksi |
| P3.9 | Verifikasi end-to-end terhadap `community` dev lokal (seed) di Windows + rebuild/install app | P3.3–P3.7 | Bukti: lookup mengembalikan lirik komunitas (word timing), tampil di app, fallback saat API dimatikan; screenshot/bounds terdokumentasi di PR |
| P3.10 | PR rilis `v2.5.0` terpisah (semua versi, changelog, catatan beta) | P2, P3 | CI + release run sukses; aset terunggah; tidak mengklaim v3.0.0 |

### Phase 4 — Komunitas & Engagement (`COM`)
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P4.1 | `COM-01` statistik/reputasi/leaderboard | P2.6 | Data konsisten dengan published; halaman profil/leaderboard |
| P4.2 | `COM-02` komentar berutas + moderasi + laporan | P2.6 | E2E komentar; rate limit; XSS aman |
| P4.3 | `COM-04` notifikasi in-app (+email opsional) | P2.6 | Pusat notifikasi; status baca; preferensi |
| P4.4 | `COM-05` auto-publish trusted + audit + laporan | P4.1 | Trusted publish langsung; audit tercatat; archive tetap bisa |
| P4.5 | `COM-06` token API pribadi + endpoint tulis bearer + docs | P2.4 | Token hash; scope; revoke; contract test |
| P4.6 | `COM-07`/`CLIENT-09` submit dari app via tautan/token; deep link | P4.5, P3.5 | Alur ekspor → web berfungsi; submit token teruji; tidak ada kredensial tersimpan tanpa izin |
| P4.7 | `COM-08` panduan gaya kontribusi 6 bahasa + `COM-03` feedback kualitas (COULD) | P2.7 | Panduan live; feedback (bila dikerjakan) tervalidasi |
| P4.8 | `EDGE-01..06` (SHOULD): metadata/badge kualitas, siklus terjemahan/romaji, konflik edit (`409`), `recent-changes` + rollback, laporan timing terstruktur, pencarian romaji/alias | P2.4–P2.6, P4.1–P4.7 | Unit/contract/E2E per ID di `community-checks`; `409` dan audit rollback teruji; tidak memblokir `v3.0.0` bila ditunda dengan catatan |

### Phase 5 — Paritas Platform & Hardening
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P5.1 | `SYNC-06` sumber word-level native (feature flag, hanya jika endpoint dapat diverifikasi) | P1.4 | Fixture offline + fallback; dokumentasi keterbatasan |
| P5.2 | `SYNC-07` auto-align WASAPI Windows | P3.4 | Test DSP offline + bukti runtime; fallback timestamp |
| P5.3 | `TAURI-01/02`: decision gate ukur Electron vs Tauri; lanjutkan paritas atau arsipkan dengan dokumentasi | P3.7 | Laporan pengukuran nyata; keputusan tercatat di PRD/docs; jika lanjut: bundle nyata di CI |
| P5.4 | `REL-03..05`: smoke test runtime CI, signing/notarization bila kredensial ada, benchmark | P0.5 | Job CI baru; hasil jujur; baseline docs |
| P5.5 | `OPS-05`: observability, alert, backup + restore test, security checklist/audit dependency | P2 | Restore test terdokumentasi; alert aktif; checklist keamanan selesai |
| P5.6 | `EDGE-07..14` (SHOULD/COULD): kustomisasi tampilan, duet & terjemahan sinkron, offset manual, kartu/embed, hub artis/album/bahasa, statistik publik, syllable Latin, adapter `lyricsfile` LRCLIB | P3.5, P4.8, P5.1 | Test per ID; runtime hanya diklaim di platform yang diuji; tidak memblokir `v3.0.0` |

### Phase 6 — Launch (`v3.0.0`)
| Task | Isi | Dependensi | Acceptance |
|---|---|---|---|
| P6.1 | Provision produksi: Supabase prod + migrasi + RLS check, Vercel prod, DNS subdomain, OAuth/email (aksi owner) | §11.4 | Health prod OK; login magic link + OAuth teruji |
| P6.2 | Finalisasi & publish halaman legal + panduan; setup admin/moderator | P6.1 | Terms/Privacy/DMCA/Guidelines live; akun moderator siap |
| P6.3 | `COM-09` seed ≥50 lirik (5 bahasa) & rekrut ≥20 kontributor beta; uji moderasi & feedback | P4, P6.2 | Checklist seed selesai; lirik seed published lolos moderasi |
| P6.4 | PR rilis `v3.0.0` (semua versi, changelog, tag, monitor release run + aset) | Semua MUST P0–P4, P6.3 | CI & release workflow resmi success; 7+ aset terunggah; pengumuman di site/README |
| P6.5 | Hypercare 2 minggu: pantau KPI, error, antrean moderasi, laporan; review PRD | P6.4 | Laporan pasca-launch; perbaikan hotfix lewat PR; PRD direvisi bila scope berubah |

---

## 13.1 Universal Lyrics Platform — charter eksekusi 25 hari

**Kickoff:** 26 Desember 2026, 04.08 WIB.
**Hard deadline:** 20 Januari 2027, 11.08 WIB (deadline owner-adjusted; buffer closeout 7 jam).
**Target akhir:** v3.0.0 Release Candidate dengan bukti acceptance lintas permukaan yang benar-benar tersedia. Ini bukan izin otomatis untuk membuat tag/release, deploy produksi, mengaktifkan kredensial produksi, atau menyatakan public launch. Public launch tetap tunduk pada owner actions §11.4 dan §16.

Charter ini adalah urutan prioritas 25 hari di atas fase P0–P6; tidak menghapus requirement MUST, mengubah keputusan arsitektur, atau menganggap kode yang belum diuji sebagai selesai. Setiap hari adalah target alokasi, bukan alasan untuk melompati dependency atau quality gate. Bila dependency kritis terlambat, drop SHOULD/COULD lebih dahulu dan catat perubahan secara eksplisit.

| Hari / tanggal | Fokus | Output yang harus dibuktikan |
|---|---|---|
| D1 · 26 Des | Baseline, ownership, anti-slop | Main SHA, daftar PR/branch/checks, inventory requirement, AGENTS.md, DESIGN.md, anti-slop policy, gap list berbasis source |
| D2 · 27 Des | P0 reliability dan salvage | Perubahan PR #15 diselamatkan selektif ke PR baru dari main; perbaikan build blocker bila masih relevan; tidak ada merge langsung PR #15 |
| D3 · 28 Des | Canonical engine contract | ENGINE_CONTRACT.md, LyricsDocument ms, fixture lintas bahasa dan uji adapter JS/Rust/Swift/TypeScript |
| D4 · 29 Des | Source resolver foundation | Kontrak kandidat, exact/variant/duration matching, ranking deterministik, timeout 1500 ms, non-blocking fallback dan mock tests |
| D5 · 30 Des | Data model & validator | Validator LyricsDocument v1, batas ukuran, timestamp monotonik, roundtrip LRC/Enhanced LRC/YRC, invalid payload tests |
| D6 · 31 Des | Community security foundation | Migrasi idempoten, RLS/RBAC, auth flows di local/mock, audit fields, rate limit; tidak menyentuh production |
| D7 · 1 Jan | Public API & search | OpenAPI contract, public lookup/search, pagination, caching/ETag, published-only visibility |
| D8 · 2 Jan | Public web surfaces | Search, track/lyrics viewer, contributor profile, SEO, locale, keyboard/axe checks, empty/loading/error/offline states |
| D9 · 3 Jan | Contributor editor | Draft, import/paste, structured editing, save/submit/withdraw, validasi server |
| D10 · 4 Jan | Multilingual timing workspace | Line/word timing, romaji/transliteration, translation, backing vocals, fixture and regression tests |
| D11 · 5 Jan | Revision integrity | Revision/diff/fork, conflict detection (409), immutable published revision, attribution and audit trail |
| D12 · 6 Jan | Moderation operations | Queue, approve/reject/request changes, self-approval restrictions, reports, role tests |
| D13 · 7 Jan | Security & rights workflow | XSS/authz/rate-limit tests, legal/takedown workflow, rights-aware contribution guard; legal review remains owner action |
| D14 · 8 Jan | Deterministic Source Resolver | Multi-source candidate scoring and provenance-aware selection in JS/Rust; strict 1500 ms timeout and fail-soft |
| D15 · 9 Jan | Local-first Lyrics Vault | Import/paste/edit/override/export, local cache, offline read, explicit opt-in before submit/sync |
| D16 · 10 Jan | macOS client | RustBridge/Swift consumes canonical model, local override priority, source attribution and offline fallback |
| D17 · 11 Jan | Windows/Linux Electron clients | JS engine parity, community resolver, local vault, cache migration, runtime/build verification per OS |
| D18 · 12 Jan | Browser extension & web widget | Reuse contract/adapter, source labels, graceful unavailable state, functional extraction/lookup tests |
| D19 · 13 Jan | Android device checkpoint | Real device smoke for Now Playing, permissions, overlay/notification fallback, safe-area behavior; if device unavailable mark BLOCKED |
| D20 · 14 Jan | Cross-client E2E | Community lookup → resolver → displayed synced lyrics → offline/cache fallback across every supported test surface |
| D21 · 15 Jan | Lyric Provenance Passport | Source URI/provider ID, track/variant, language, revision/hash, attribution/license, timing coverage, verification and correction events where available |
| D22 · 16 Jan | Explainable Quality Index | Documented score components and reasons based on completeness/evidence; no unsupported accuracy claims; test score stability and missing evidence |
| D23 · 17 Jan | Hardening | Security review, accessibility, performance baselines, privacy review, backup/restore in non-production, dependency audit |
| D24 · 18 Jan | Beta and corpus | Rights-cleared seed corpus across five target languages; real beta contributors and moderation rehearsal; never fabricate content/users |
| D25 · 19 Jan | RC verification | Full release-gate CI, artifact inventory, rollback/feature-flag drill, known limitations, RC readiness report finalized by the owner-adjusted hard deadline |

### Definisi Universal Platform

1. **Satu model, banyak adapters.** LyricsDocument v1 adalah kontrak data kanonik; JS, Rust, Swift, TypeScript, Android dan extension tidak boleh mengembangkan format yang saling berbeda. Timestamp internal tetap integer milidetik. Conversion ke format eksternal berada di adapter yang diuji.
2. **Deterministic Source Resolver.** Resolver mengumpulkan kandidat dari Community dan provider yang sah/tersedia, memeriksa identitas lagu, versi/variant, bahasa, durasi, timing coverage, freshness, provenance dan trust signal. Ranking harus dapat dijelaskan; request ke satu sumber tidak boleh menahan sumber lain. Batas lookup klien tetap 1500 ms.
3. **Local-first Lyrics Vault.** Lirik lokal dapat dibaca, diedit, diimpor, dan diekspor tanpa login. Override lokal mengalahkan hasil jaringan. Tidak ada unggah atau sinkronisasi lokal tanpa tindakan eksplisit pengguna.
4. **Lyric Provenance Passport.** Metadata asal dan jejak revisi mengikuti lirik melalui API dan klien. Tampilkan hanya data yang benar-benar diketahui; jangan menyamakan provider, kontributor, dan pemegang hak.
5. **Explainable Quality Index.** Nilai meliputi kelengkapan metadata, keberadaan native word timing, coverage, validasi format, asal yang terlacak, dan verifikasi komunitas yang dapat dibuktikan. Indeks bukan pernyataan akurasi lirik kecuali ada benchmark manusia yang representatif dan terdokumentasi.
6. **Cross-surface, not false parity.** macOS, Windows/Linux Electron, extension, web/API dan Android memiliki status verifikasi terpisah. Android preview harus diuji di perangkat; iOS native bukan target charter; Tauri tetap eksperimen sampai ada evidence parity dan keputusan eksplisit.

### Critical path dan prioritas yang boleh ditunda

**Critical path:** contract + fixtures → validator/data model → API/community trust → editor/moderation/security → resolver + local vault → client adapters → E2E → provenance/quality → RC verification.

Jika batas waktu terancam, tunda dahulu fitur engagement non-esensial (leaderboard lanjutan, komentar berutas, in-app notifications), OAuth provider kedua, source providers tambahan yang tidak stabil, WASAPI auto-align, Tauri migration, theme marketplace/plugin ecosystem, native iOS, dan fitur visual dekoratif. Jangan menunda authz/RLS, hak cipta/takedown, local fallback, regression tests, provenance, ataupun observability minimum demi mengejar tanggal.

### Gate D25 — syarat Release Candidate

- [ ] Semua requirement MUST pada jalur P0–P3 yang dipertahankan mempunyai PR merged dan CI main pada exact merge SHA lulus.
- [ ] Community lookup/search, LyricsDocument validator, revision integrity, moderation/RBAC, rate limit dan takedown workflow telah diuji di local/staging.
- [ ] Source resolver tidak memblokir sumber lain; batas 1500 ms, ranking, cache, attribution dan fallback dibuktikan melalui automated tests.
- [ ] Local Vault dapat beroperasi offline dan tidak mengunggah data tanpa instruksi eksplisit.
- [ ] Platform matrix mencatat build, test, runtime, device, signing dan batas yang belum diverifikasi per OS.
- [ ] Tidak ada temuan security Critical/High yang tidak dimitigasi; backup/restore diuji di non-production.
- [ ] UI/copy melewati anti-slop Delivery Gate; seluruh kontrol berfungsi, keyboard/focus, kontras, reduced motion, dan state error/offline diverifikasi.
- [ ] Konten seed memiliki hak/izin yang jelas; angka kontributor/beta hanya memakai orang nyata yang benar-benar ikut.
- [ ] Owner action (legal approval, prod credentials, OAuth/email, DNS, production backup/monitoring, beta recruitment) dicatat dan tidak diasumsikan selesai.
- [ ] RC readiness report menyebut PASS / BLOCKED per gate, bukti, SHA dan owner action yang tersisa.

**Makna final:** bila seluruh gate teknis lolos, hasilnya adalah v3.0.0 RC. Bila legal approval, rights-cleared corpus, production credentials, perangkat uji, atau pengguna beta nyata belum tersedia, statusnya BLOCKED — Owner Action, bukan public launch. Tag/release dan production deployment tetap memerlukan persetujuan owner terpisah sesuai §16.

### Hasil yang tidak boleh dikorbankan demi cepat

- Tidak ada fitur palsu, metrik palsu, testimoni fiktif, seed contributor fiktif, atau klaim cross-platform tested tanpa hasil per platform.
- Tidak ada merge ketika gate belum selesai atau PR lain masih mengunci file/area terkait.
- Tidak ada breaking change kontrak tanpa adapter/migrasi kompatibel dan fixture.
- Tidak ada bypass RLS/auth, copyright/takedown, consent, atau offline fallback.
- Tidak ada UI generik yang dibuat hanya untuk memenuhi daftar fitur; setiap keputusan visual harus mempunyai tujuan dan lolos anti-slop gate.

## 14. Protokol Kerja AI Agent

1. **Baca PRD & requirement ID terkait** sebelum menulis kode; cek kode aktual (jangan mengandalkan asumsi).
2. **Satu PR = satu task/fase kecil**; judul menyebut ID (`feat(community): lyric editor (EDIT-03)`). Jangan gabungkan refactor tak terkait.
3. **Branch dari `main` bersih** (`fix/…`, `feat/…`, `docs/…`); commit identity `Rafli161102 <141246668+Rafli161102@users.noreply.github.com>`.
4. **Jangan commit artefak build** (`windows/dist`, `target/`, `.build/`, `.next/`, `node_modules/`). Untuk `windows/dist` yang ter-track: pindahkan hasil build ke `Downloads` lalu `git checkout -- windows/dist`.
5. **Test wajib**:
   - Engine JS: tambah/ubah test di `windows/tests/*.test.js` dan daftarkan di `npm test`.
   - Rust: `cargo test` untuk `core/` dan `windows/src-tauri/` (manifest eksplisit).
   - Komunitas: Vitest unit/contract + Playwright; `npm run build`; tanpa secret di CI.
   - Swift/macOS: pastikan `macos-build-test` sukses; runtime hanya diklaim jika diuji di mesin macOS.
6. **Migrasi DB imutabel** setelah ada di main; perubahan skema = file migrasi baru. Seed harus idempoten.
7. **Keamanan**: tidak ada secret di repo/PR/log; semua konten pengguna dirender sebagai teks; otorisasi dicek server-side; update test untuk RBAC/XSS/rate limit bila menyentuh area itu.
8. **PR body wajib**: ringkasan, ID requirement, file berubah, perintah verifikasi + hasil, batasan/ketidakpastian, dampak rilis. Jangan mengklaim "verified" tanpa bukti.
9. **Gate resmi**: tunggu semua job CI pada PR head `conclusion=success` (termasuk `macos-build-test`, `community-checks`). Jangan merge bila ada job `cancelled`/`queued`/`failed`/`skipped`; ulangi/atasi. Setelah merge, verifikasi run `main` untuk SHA merge `success`.
10. **Aturan kejujuran**: pisahkan *terverifikasi* vs *inferensi*; jangan mengumumkan versi/tag/rilis yang belum ada; jangan mengklaim runtime macOS/Linux yang tidak dijalankan; jangan menaikkan angka test.
11. **Versi**: jangan ubah nomor versi di PR fitur. Hanya PR rilis terpisah (semua lokasi versi + `CHANGELOG.md` + tag) yang menaikkan versi, setelah persetujuan owner.
12. **Jika menemukan konflik PRD/kode**: buat PR docs untuk mengubah PRD terlebih dahulu (dengan alasan), baru implementasi.
13. **Jika API GitHub error 500**: retry dengan backoff; jangan menganggap PR/merge berhasil tanpa verifikasi respons.
14. **Cleanup**: hapus file temp/log setelah selesai; jangan tinggalkan proses aplikasi berjalan.

---

## 15. Strategi Test & Matriks Verifikasi

| Lapisan | Alat | Cakupan | Gate |
|---|---|---|---|
| Engine JS | Node test runner (`windows/tests/*.test.js`) | Parser, scoring, timing, word timing, cache, handleMediaState, audio-analysis, MPRIS, komunitas (mock HTTP), lokal | `npm test` di CI Ubuntu + lokal |
| Rust core | `cargo test --manifest-path core/Cargo.toml` | Parser, fetcher (mock), romanizer, cache, FFI, timing, komunitas, korpus | `tauri-check` + lokal |
| Tauri | `cargo test --manifest-path windows/src-tauri/Cargo.toml --lib` + `cargo check` | Settings, media (Windows), pemilihan sumber, command | `tauri-check` |
| Swift/macOS | `tests/run.sh` | Notch geometry, core engine, parser, kontrak korpus, RustBridge fallback | `macos-build-test` di CI macOS |
| Komunitas unit/contract | Vitest + supertest/fetch terhadap route handler, OpenAPI schema | Validator dokumen, konversi LRC/YRC, RBAC, API read/write, rate limit, auto-check, repository (mock/local Supabase) | `community-checks` |
| Komunitas E2E | Playwright | Auth (mock/local), buat draf → edit → submit → approve → published → lookup API; moderasi; laporan; XSS | `community-checks` (tanpa secret) |
| Runtime Windows | Launch app lokal/installer, bounds/screenshot, log | App start/stop, lirik komunitas tampil dari server lokal, local override, fallback saat API mati | Manual di PC ini; bukti dicatat di PR |
| Runtime Linux/macOS | CI xvfb / macOS runner (fase 5) | Launch/exit, signing verify | CI (harus dibuktikan, bukan diasumsikan) |
| Keamanan | Checklist + test payload jahat + `npm audit`/`cargo audit` bila tersedia | XSS, authz bypass, rate limit, secret leak | Review PR + checklist |
| Aksesibilitas | axe/Lighthouse + manual keyboard | Halaman utama & editor | Audit tercatat |
| Rilis | Workflow resmi GitHub Actions | Build + test + aset | `state.conclusion == success` + verifikasi aset |

**Tidak bisa diverifikasi di mesin pengembangan saat ini (Windows):** runtime SwiftUI/AppKit macOS, CoreAudio, notarization Apple, installer Linux/macOS, deliverability email produksi, dan endpoint eksternal yang tidak stabil. Semua itu wajib ditandai eksplisit sampai ada bukti dari CI/mesin terkait.

---

## 16. Rilis, Versi, dan Launch Checklist

### 16.1 Prosedur rilis (berlaku untuk `v2.4.2`, `v2.5.0`, `v3.0.0`)
1. Semua PR fase terkait merged dan run `main` terakhir sukses.
2. PR rilis terpisah: sinkronkan versi di `VERSION`, `Info.plist`, `windows/package.json` + lock, `windows/browser-extension/manifest.json`, `core/Cargo.toml` + lock, `windows/src-tauri/Cargo.toml` + `tauri.conf.json` + lock, `core/src/ffi.rs`, user-agent, `site/`, `README.md`; pindahkan `CHANGELOG.md` `[Unreleased]` ke section versi + tanggal.
3. Merge PR rilis setelah CI sukses; buat tag `vX.Y.Z` di commit merge; pantau workflow `Release Cross-Platform Binaries` sampai sukses; verifikasi jumlah & nama aset di GitHub Release.
4. Update tautan/versi situs bila perlu; catat di laporan status apa yang terverifikasi.

### 16.2 Launch Checklist Komunitas (`v3.0.0`)
- [ ] Semua requirement MUST Phase 0–4 selesai dan terverifikasi; SHOULD yang ditunda tercatat alasannya.
- [ ] CI `main` hijau; job `community-checks` ada dan lulus; release workflow menjalankan seluruh gate test.
- [ ] Produksi: Supabase prod + migrasi + RLS teruji; backup harian aktif; restore test sukses.
- [ ] Vercel prod + domain + TLS + redirect; OAuth GitHub/Google + magic link teruji end-to-end.
- [ ] Terms, Privacy, DMCA/takedown, Guidelines, lisensi dipublikasikan dan disetujui owner (peninjauan legal).
- [ ] Moderator & admin awal aktif; SLA 48 jam terdefinisi; alur eskalasi jelas.
- [ ] Seed ≥50 lirik published (≥5 bahasa) dengan hak konten yang jelas; ≥20 kontributor beta.
- [ ] Klien rilis dengan sumber komunitas + lirik lokal (macOS, Windows/Linux, extension); fallback offline diuji; setting opt-out bekerja.
- [ ] Keamanan: checklist selesai, tidak ada secret bocor, rate limit aktif, uji XSS/authz lulus.
- [ ] Observability: log, error tracking, metrik, alert, dashboard KPI aktif.
- [ ] Rencana rollback: deploy sebelumnya, feature flag mematikan sumber komunitas di klien, arsip konten.
- [ ] Pengumuman peluncuran (site/README/CHANGELOG) dan laporan pasca-launch 2 minggu.

---

## 17. Risiko & Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Klaim hak cipta atas lirik | Takedown/legal | Pernyataan hak saat submit, lisensi jelas, alur laporan/DMCA, SLA 72 jam, arsip cepat, catatan audit |
| Beban moderasi melebihi kapasitas | Antrean menumpuk, kualitas turun | Auto-check, pre-moderation hanya sampai trusted, target SLA, rekrut moderator, antrean berbasis risiko |
| Spam/abuse/vandalisme | Konten rusak | Rate limit, Reputasi/trusted, auto-check duplikat, laporan, ban, audit |
| API komunitas down/lambat | App lambat | Timeout 1500 ms non-blocking, cache + fallback ke sumber lain, health check & alert |
| Endpoint eksternal (KRC/QRC/richsync) berubah/diblokir | Fitur sumber baru gagal | Feature flag, fixture offline, fallback, tidak dijadikan satu-satunya sumber |
| Data lirik komunitas berkualitas rendah | Kepercayaan turun | Moderasi diff, feedback kualitas, leaderboard/reputasi, panduan gaya, seed terkurasi |
| Duplikasi track | Data kacau | Fingerprint + toleransi durasi, merge moderator, alias, redirect slug |
| Vendor lock-in Supabase/Vercel | Sulit migrasi | Batas API OpenAPI + lapisan repository; Postgres standar |
| macOS tidak dapat diuji lokal | Bug runtime lolos | Wajib CI macOS + review kode hati-hati + tandai belum runtime-verified |
| Scope creep Tauri/Electron | Waktu habis sebelum komunitas | Decision gate terukur (TAURI-01), Phase 4–5 tidak memblokir launch komunitas |
| Batas free tier habis | Biaya tak terduga | Query efisien + indeks + cache; monitoring kuota; persetujuan owner sebelum upgrade |
| Kehilangan data | Kepercayaan hancur | Backup harian + uji restore; migrasi imutabel; audit log |

---

## 18. Definisi Selesai (Definition of Done)

Sebuah task dinyatakan selesai hanya jika:
1. Implementasi sesuai requirement ID & acceptance criteria.
2. Test otomatis baru/terubah lulus lokal dan di CI resmi (semua job relevan `conclusion=success`); tidak ada test yang dihapus/dilemahkan tanpa alasan.
3. PR sudah di-merge ke `main` dan run `main` untuk SHA merge sukses.
4. `CHANGELOG.md` `[Unreleased]` diperbarui untuk perubahan yang berdampak pengguna.
5. Dokumentasi terkait (README/PRD/OpenAPI/panduan) diperbarui; batasan verifikasi dicatat jujur.
6. Tidak ada secret, artefak build, atau file sementara yang tertinggal di repo.

---

## 19. Analisis Kompetitif & Rekomendasi Peningkatan (Revisi 1.1)

### 19.1 Metode & batas bukti

- Data dikumpulkan dari halaman/repo publik pada **2026-12-19** (sumber per kompetitor di §19.2). Tidak ada riset pasar berbayar, benchmark runtime, atau pengujian akun berbayar kompetitor.
- Klaim di §19.2–19.3 hanya menyatakan apa yang tertulis di sumber publik yang dicek. Tanda `—` berarti "tidak ditemukan di sumber yang dicek", **bukan** klaim bahwa produk tidak punya fitur tersebut; fitur kompetitor dapat berubah setelah tanggal ini.
- Kolom NotchLyrics di §19.3 adalah **target PRD** (`v2.5.0`–`v3.0.0`), bukan fitur yang sudah terverifikasi di rilis saat ini. Baseline aktual tetap §2.
- Rekomendasi §19.5 belum diimplementasikan; revisi ini docs-only dan tidak mengubah versi, CI, atau rilis.

### 19.2 Profil kompetitor (dari sumber publik)

| Kompetitor | Kekuatan terverifikasi | Pelajaran untuk NotchLyrics | Sumber dicek |
|---|---|---|---|
| **LRCLIB** | Database lirik gratis & terbuka; API tanpa API key (rate limit lebih ketat untuk klien tak terdaftar; registrasi untuk kuota lebih tinggi); `/api/v2/search` beta; lirik LRC + `lyricsfile` YAML dengan word timing (`hasWordSync`); publish anonim via publish token, flag, dan revisi lama disimpan | Bukan sekadar "LRC line-level": kesederhanaan API + word-sync + revisi adalah standar terbuka. NotchLyrics harus mengungguli lewat moderasi/kurasi, terjemahan/romaji, kualitas terukur, pengalaman desktop, dan adopsi `lyricsfile` | `lrclib.net/docs.txt` |
| **Musixmatch** | Data lirik "line by line or word by word", terjemahan, pencarian berbasis lirik, komunitas Curators, lisensi katalog lintas mitra | Kombinasi word-level + terjemahan + kurasi komunitas adalah ekspektasi pasar. NotchLyrics butuh alur terjemahan yang hidup dan kualitas yang bisa difilter/dibuktikan, bukan hanya field di skema | `about.musixmatch.com/business/features`, `about.musixmatch.com` |
| **Apple Music Sing** | Lirik real-time beranimasi untuk "tens of millions of songs"; Duet view; adjustable vocals; terikat langganan Apple Music | Pengalaman karaoke unggul lewat animasi halus, dukungan duet, dan kontrol. NotchLyrics tidak mengejar katalog, tetapi bisa mendekati rasa lewat mode duet, preset tampilan, dan offset manual | `apple.com/newsroom` (6 Des 2022) |
| **Spotify** | Lirik real-time di paket gratis & Premium; tidak semua lagu/perangkat; tampilan layar penuh | Ketersediaan lirik granular adalah masalah nyata. Multi-sumber + fallback + cache lokal NotchLyrics adalah keunggulan yang harus dijaga, bukan digantikan satu sumber | `support.spotify.com/us/article/lyrics` |
| **Lyricify** | Klien Windows/mobile untuk Spotify, Apple Music, dan aplikasi SMTC/Media Session; library pemroses lirik open source (Apache-2.0) mendukung format Syllable (per kata/karakter) & Lines; alat timing per baris (Lyricify Lines Creator) | Cakupan pemutar + tooling timing adalah magnet pengguna. NotchLyrics butuh offset manual, editor timing yang nyaman, dan cakupan media session yang jelas per platform | `github.com/WXRIW/Lyricify-App`, `WXRIW/Lyricify-Lyrics-Helper`, `WXRIW/Lyricify-Lines-Creator` |
| **BetterLyrics** | Visualizer WinUI 3 dengan highlighting per-syllable + animasi; transliterasi/terjemahan via plugin komunitas; sumber lirik kustom/plugin; output OBS/NDI; kartu lirik artistik; dukungan library lokal/SMB/FTP | Kustomisasi visual, plugin, dan kartu berbagi adalah pembeda yang terlihat pengguna. NotchLyrics perlu preset tampilan dan kartu lirik tanpa mengorbankan fokus sync | `github.com/jayfunc/BetterLyrics` |
| **LyricsX** | macOS: banyak sumber lirik, tampilan desktop/menubar, offset, impor/ekspor LRCX (word time + multi-bahasa), kustomisasi font/warna/posisi | Offset dan impor/ekspor lokal sangat dihargai di desktop. NotchLyrics unggul bila menggabungkannya dengan komunitas terkurasi dan lintas platform | `github.com/ddddxxx/LyricsX` |
| **Genius** | Ensiklopedia lirik & pengetahuan musik; >2 juta kontributor; anotasi; peran/edit berbasis IQ dan moderasi | Kurasi komunitas butuh mekanik kepercayaan (reputasi, peran, diff, audit, rollback). NotchLyrics dapat menerapkannya khusus untuk lirik tersinkronisasi | `genius.com/about` |

### 19.3 Matriks paritas (ringkas)

| Produk | Komunitas & kurasi | Word-level timing | Terjemahan / romaji | Multi-sumber | Override / lokal | Klien desktop / overlay | API publik terbuka | Kustomisasi tampilan |
|---|---|---|---|---|---|---|---|---|
| **NotchLyrics** (target PRD `v2.5.0`–`v3.0.0`) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ (`EDGE-07`) |
| LRCLIB | ✅ publish/flag/revisi | ✅ `lyricsfile`; LRC line-level | — | — | — | — | ✅ tanpa API key | — |
| Musixmatch | ✅ Curators | ✅ word by word | ✅ | — | — | ⚠️ | ⚠️ API developer (ketentuan tidak dicek) | — |
| Apple Music (Sing) | — | ✅ real-time | — | — | — | ✅ aplikasi | — | ⚠️ |
| Spotify | — | ⚠️ real-time; detail per kata tidak dinyatakan | — | — | — | ✅ aplikasi | — | — |
| Lyricify | ⚠️ komunitas pengguna | ✅ format Syllable | — | — | — | ✅ | — | ⚠️ |
| BetterLyrics | ⚠️ plugin komunitas | ✅ per-syllable | ✅ via plugin | ✅ | ✅ library lokal | ✅ | — | ✅ |
| LyricsX | — | ✅ LRCX word time | ✅ multi-bahasa | ✅ | ✅ drag & drop | ✅ macOS | — | ✅ |
| Genius | ✅ >2 juta kontributor | — | ✅ terjemahan | — | — | — | ⚠️ developer API | — |

> ✅ = tersedia/terdokumentasi di sumber publik yang dicek; ⚠️ = sebagian/tidak jelas; — = tidak ditemukan di sumber yang dicek (bukan klaim tidak ada). Penilaian per 2026-12-19.

### 19.4 Implikasi strategis & peluang diferensiasi

1. **Jangan bertarung pada ukuran katalog mentah.** Apple Music mengklaim "tens of millions of songs", Musixmatch bermain di lisensi katalog, Genius di >2 juta kontributor. NotchLyrics menang lewat **kualitas terukur + keterbukaan + pengalaman lokal**: lirik komunitas ber-versi, label sumber jujur, multi-sumber fallback, dan "Lirik Saya".
2. **Word-level + multibahasa adalah meja taruhan, bukan pembeda.** Musixmatch (word by word), LRCLIB (`lyricsfile`), dan Lyricify (Syllable) sudah menyediakan word-level eksplisit, sementara Apple menampilkan lirik real-time beranimasi; NotchLyrics harus menyelesaikan fondasi `SYNC-*` lebih dulu, lalu menambah **siklus terjemahan/romaji** (`EDGE-02`), pencarian romaji (`EDGE-06`), mode duet (`EDGE-08`), dan syllable Latin (`EDGE-13`).
3. **Kepercayaan ala wiki adalah pembeda yang sulit ditiru.** LRCLIB kuat di API terbuka tetapi bukan platform kurasi penuh; Genius kuat di komunitas tetapi tidak sync-first. Kombinasi `MOD-*` + `EDGE-01/03/04/05` (badge kualitas, konflik edit, recent-changes, rollback, laporan timing terstruktur) menjawab keduanya sekaligus.
4. **Rasa desktop adalah celah terbesar saat ini.** BetterLyrics, Lyricify, LyricsX, dan Apple Sing menang di kustomisasi, offset, duet, dan kartu. NotchLyrics punya bentuk unik (notch/Touch Bar/overlay) sehingga `EDGE-07/08/09/10/13` bernilai tinggi, tetapi runtime hanya boleh diklaim setelah diuji.
5. **Interoperabilitas mengalahkan duplikasi.** LRCLIB sudah menjadi sumber klien dan kini mendukung word-sync (`lyricsfile`, `hasWordSync`). Tambahkan adapter (`EDGE-14`) sambil tetap mempertahankan fallback; jangan menyalin konten tanpa lisensi.
6. **Local-first + privasi adalah moat.** Kompetitor besar cloud/closed; "Lirik Saya" tanpa login dan tanpa unggah audio (`D-11`, `CLIENT-05/06`) harus tetap gratis dan tidak dikunci oleh akun.

### 19.5 Rekomendasi berprioritas

| Urutan | Rekomendasi | Requirement | Fase | Alasan & kriteria sukses |
|---|---|---|---|---|
| 1 | **Selesaikan fondasi sync & kontrak sebelum fitur kompetitif.** Akurasi word-level dijadikan janji utama produk. | `SYNC-01..05`, `CONTRACT-01..03`, `CLIENT-01..04` | P0–P3 (MUST v1.0) | Word-level sudah standar pasar; tanpa tokenisasi CJK, sintesis cache, dan `hasWordTimings` yang konsisten, fitur lain kehilangan kepercayaan. Gate: test + fixture lulus, bukan klaim |
| 2 | **Kepercayaan ala wiki:** metadata/badge kualitas, konflik edit `409`, `recent-changes`, rollback moderator, laporan timing terstruktur. | `EDGE-01`, `EDGE-03`, `EDGE-04`, `EDGE-05`; dukung `MOD-04`, `MOD-08` | P4 (SHOULD) | Mengungguli LRCLIB (API murni) dan Genius (tidak sync-first) lewat kurasi terukur; melindungi `trusted` auto-publish dari vandalisme |
| 3 | **Kedalaman multibahasa:** siklus terjemahan/romaji + pencarian romaji/alias. | `EDGE-02`, `EDGE-06`; melengkapi `EDIT-05`, `WEB-02` | P4 (SHOULD) | Parity dengan Musixmatch/Genius; memanfaatkan skema yang sudah ada; terjemahan tidak basi saat base berubah |
| 4 | **Rasa desktop:** preset tampilan, duet/multi-vokal + terjemahan sinkron, offset manual per track, syllable Latin opsional. | `EDGE-07`, `EDGE-08`, `EDGE-09`, `EDGE-13`; melengkapi `CLIENT-05/06`, `CORE-02` | P5 (SHOULD/COULD) | Menjawab BetterLyrics, Lyricify, LyricsX, Apple Sing; mempertahankan keunggulan local-first |
| 5 | **Distribusi & penemuan:** kartu lirik/embed, hub artis/album/bahasa, statistik publik. | `EDGE-10`, `EDGE-11`, `EDGE-12`; dukung `WEB-06` | P5 (COULD) | Akuisisi lewat SEO/berbagi dan transparansi; wajib review legal untuk kutipan & atribusi |
| 6 | **Interop LRCLIB:** adopsi `lyricsfile`/`hasWordSync` sebagai sumber, bukan pesaing yang disalin. | `EDGE-14`; koordinasi `SYNC-06` | P5 (SHOULD) | LRCLIB sudah dipakai klien dan bergerak ke word-sync; adapter menjaga coverage tanpa menyalin konten |

> Rekomendasi 2–6 tidak mengubah gate `v3.0.0`. Bila kapasitas terbatas, kerjakan setelah `v3.0.0` dan catat di PR; owner dapat mempromosikan salah satu menjadi MUST lewat revisi PRD berikutnya.

### 19.6 Metrik keberhasilan kompetitif (usulan, ditinjau setelah 90 hari)

| Metrik | Definisi | Target usulan |
|---|---|---|
| Kelengkapan multibahasa | % lirik published berbahasa non-Inggris dengan ≥1 terjemahan published atau romaji | ≥30% |
| Laporan timing valid | % lirik published yang menerima ≥1 laporan `wrong_timing` valid per 30 hari | <2% |
| Rollback vandalisme | Waktu dari laporan pelanggaran terverifikasi ke rollback/arsip | median <1 jam pada jam moderator; 100% <72 jam (selaras D-08) |
| Kontributor berulang | % kontributor beta yang membuat ≥2 kontribusi approved dalam 30 hari | ≥25% |
| Kualitas API | p95 lookup komunitas cached/uncached; error rate 5xx | <300 ms / <500 ms; <0.5% (selaras §12) |

> Metrik ini adalah target usulan, bukan komitmen MUST baru. Definisi pengukuran harus memakai data server-side agregat tanpa PII; jangan menambah tracking pribadi ke klien.

### 19.7 Yang tidak direkomendasikan (tetap Non-Goals §3.2)

- Mengejar ukuran katalog lewat lisensi berbayar/akuisisi katalog Musixmatch/Apple atau hosting/streaming musik.
- Menghapus vokal (vocal separation), ASR/transkripsi otomatis paksa, atau upload audio pengguna.
- Scraping endpoint tertutup atau menyalin lirik dari kompetitor tanpa lisensi; mengabaikan alur takedown.
- API publik berbayar atau rate limit yang menghalangi klien komunitas; API baca publik tetap tanpa API key dengan batas wajar.
- Jejaring sosial umum (feed pribadi, DM), aplikasi mobile native iOS, iklan/monetisasi. (Android: roadmap bagian 20, bukan bagian rilis `v3.0.0`.)
- Mengunci "Lirik Saya" di balik akun; override lokal harus tetap bekerja tanpa login.
- Mengklaim paritas macOS/Tauri/Linux tanpa verifikasi runtime sesuai §15.

### 19.8 Status revisi

Revisi 1.1 adalah **perubahan dokumen saja**: belum ada implementasi `EDGE-*`, belum ada perubahan kode, versi, CI, atau rilis. Semua requirement `EDGE-*` berstatus usulan berprioritas (SHOULD/COULD) dan mengikuti protokol §14 serta Definition of Done §18 saat diimplementasikan.

---


## 20. Rencana Platform Android (Usulan, track terpisah)

> Status: **DRAFT rencana** (belum diimplementasikan). Track ini tidak masuk gate 3.0.0 dan tidak mengubah requirement MUST SYNC/EDIT/API/MOD/WEB/CLIENT/OPS yang sudah ada.

### 20.1 Tujuan & prinsip

- **AND-GOAL-01**: Menghadirkan pengalaman lirik sinkron NotchLyrics di Android dengan prioritas akurasi timing, keterbacaan, dan privasi.
- **AND-GOAL-02**: Menggunakan kontrak data lirik yang sama (/api/v1/*, LyricsBundle) agar perilaku lintas platform konsisten.
- **AND-GOAL-03**: Local-first: cache lokal, override/"Lirik Saya" lokal, dan aplikasi tetap berguna tanpa akun.
- **AND-GOAL-04**: Hormati batasan platform Android (izin, baterai, background execution, kebijakan Play Store).

### 20.2 Target platform & bentuk produk

| Item | Target awal (usulan) |
|---|---|
| OS minimum | Android 10 (API 29)+; target SDK mengikuti release Android stabil terbaru saat implementasi |
| Bahasa/stack | Kotlin, Android Studio/Gradle, Jetpack (Compose untuk UI), Coroutines/Flow |
| Form factor | Aplikasi Android (phone) dengan overlay lirik + panel in-app; tablet sebagai bonus kompatibilitas |
| Distribusi | APK (GitHub Releases) dulu; Play Store setelah kepatuhan izin/kebijakan diverifikasi |

### 20.3 Sumber Now Playing & integrasi sistem

| ID | Requirement (usulan) | Prioritas |
|---|---|---|
| AND-01 | Baca metadata/posisi playback dari MediaSession/Notification Listener yang diizinkan pengguna (Spotify, YouTube Music, Apple Music, pemutar lokal yang mengekspos session) | MUST (track Android) |
| AND-02 | Tampilkan status permission dengan jelas; tanpa permission, aplikasi tidak crash dan menampilkan panduan setup | MUST |
| AND-03 | Kontrol dasar playback (play/pause/next/prev/seek) hanya jika session mengizinkan; gagal dengan aman bila tidak didukung | SHOULD |
| AND-04 | Tidak menggunakan aksesibilitas/overlay tersembunyi untuk mem-bypass izin; tidak mengumpulkan notifikasi di luar kebutuhan media | MUST |

### 20.4 Pengalaman lirik & UI

| ID | Requirement (usulan) | Prioritas |
|---|---|---|
| AND-10 | Overlay lirik mengambang (floating) yang bisa diposisikan/diubah ukuran, dengan opsi tampil di atas aplikasi musik/video sesuai izin overlay Android | MUST |
| AND-11 | Mode tampilan: overlay mengambang, panel in-app, dan notifikasi ongoing (fallback saat overlay tidak diizinkan) | SHOULD |
| AND-12 | Render lirik line/word-level memakai kontrak LyricsBundle; tampilkan label sumber (community/provider) seperti klien lain | MUST |
| AND-13 | Dukungan offset manual per track, romanisasi/terjemahan (bila tersedia), dan tema gelap/OLED | SHOULD |
| AND-14 | Hormati setting animasi sistem/reduce motion; hemat baterai (tanpa polling agresif saat pause) | MUST |

### 20.5 Data, cache, & integrasi core

| ID | Requirement (usulan) | Prioritas |
|---|---|---|
| AND-20 | Gunakan API komunitas read (GET /api/v1/lyrics/resolve, search, track detail) dengan deadline/timeout yang tidak memblokir UI | MUST |
| AND-21 | Cache lirik + metadata di storage lokal (Room/SQLite atau file cache) dengan TTL dan invalidasi versi | MUST |
| AND-22 | "Lirik Saya" lokal (impor LRC/YRC/JSON, edit offset/timing dasar, override per track) tanpa login | SHOULD |
| AND-23 | Evaluasi reuse 
otchlyrics-core Rust via JNI/NDK (cdylib) untuk parser/normalisasi; bila belum siap, gunakan engine Kotlin dengan kontrak yang sama dan fixture parity | SHOULD |
| AND-24 | Submit/publish ke komunitas memakai auth/token yang sama dengan klien lain; tidak menyimpan secret di log | SHOULD |

### 20.6 Privasi, keamanan, & kepatuhan

- Hanya minta izin yang diperlukan (Notification Listener / akses media / Overlay) dengan penjelasan in-app.
- Tidak merekam audio, tidak mengunggah audio, tidak membaca konten notifikasi non-media.
- Secret/token disimpan di Android Keystore/encrypted storage; log redaksi PII.
- Patuh kebijakan Play Store terkait izin sensitif (terutama Notification Listener) sebelum distribusi Play Store.

### 20.7 Milestone usulan (di luar gate v3.0.0)

| Fase | Target | Hasil |
|---|---|---|
| A0 | Riset & desain | Spike MediaSession/Notification Listener, UX overlay, keputusan engine (Rust JNI vs Kotlin) |
| A1 | MVP read-only | Deteksi Now Playing + fetch/resolve lirik + render line-level + cache |
| A2 | Sync & UX | Word-level/karaoke, offset manual, tema, notifikasi fallback, "Lirik Saya" lokal |
| A3 | Paritas komunitas | Login/token, submit/edit, pelaporan, parity fixture dengan desktop/web |
| A4 | Rilis | Hardening, uji baterai/performa, kepatuhan izin, beta APK, lalu evaluasi Play Store |

### 20.8 Non-Goals Android (awal)

- Tidak ada scraping notifikasi untuk konten pribadi; hanya metadata media.
- Tidak ada ASR/transkripsi audio, vocal separation, atau upload audio.
- Tidak ada fitur sosial umum/DM/feed; fokus lirik.
- Tidak menjanjikan dukungan semua pemutar; dukungan bergantung pada eksposur MediaSession.
- iOS native tetap di luar scope sampai ada keputusan produk terpisah.

### 20.9 Kriteria kesiapan integrasi produksi (Definition of Ready)

Android A1-A4 tersedia sebagai sumber dan debug APK CI; hal tersebut belum memenuhi gate rilis produksi. Untuk mempromosikan track ke rilis produksi atau integrasi komunitas, kontrak LyricsBundle dan endpoint komunitas harus stabil, keputusan engine terdokumentasi, desain izin/UX disetujui, fixture parity tersedia, dan uji perangkat, audit, signing, serta kepatuhan Play Store harus dipenuhi.
## 21. Lampiran

### 21.1 Glosarium
- **Word timing**: timestamp mulai + durasi per kata/frasa di dalam baris lirik.
- **Backing vocal**: lirik/echo latar; memiliki window waktu sendiri (suffix/unison).
- **Pre-moderation**: konten harus disetujui sebelum tampil publik.
- **Trusted**: kontributor yang lolos ambang kualitas sehingga dapat auto-publish.
- **Revisi**: satu versi dokumen lirik; lirik menunjuk revisi live.
- **Lookup**: endpoint klien untuk mencari lirik berdasarkan metadata track yang sedang diputar.
- **Fingerprint track**: hash ternormalisasi artist+title+variant untuk deduplikasi.
- **ABI v2**: versi antarmuka FFI Rust core yang membawa field word timing/backing.
- **Recent changes**: umpan publik revisi lirik yang baru published (tanpa PII), dipakai untuk transparansi dan anti-vandalisme.
- **Rollback**: aksi moderator mengembalikan lirik ke revisi published sebelumnya dengan membuat revisi baru ber-audit; histori tidak dihapus.
- **Lyricsfile**: format YAML LRCLIB; `lines[].words` menandai word timing (`hasWordSync`).
- **If-Match / `baseRevisionId`**: mekanisme konkurensi optimistis agar dua editor tidak saling menimpa.
- **`EDGE-*`**: requirement peningkatan daya saing (revisi 1.1), SHOULD/COULD, tidak memblokir gate `v3.0.0`.

### 20.2 Requirement ID index
`SYNC` (7), `CONTRACT` (3), `WEB` (9), `EDIT` (13), `MOD` (9), `COM` (9), `API` (11), `CLIENT` (11), `CORE` (5), `TAURI` (2), `REL` (5), `OPS` (5), `EDGE` (14). Total 103 ID. Setiap PR wajib merujuk minimal satu ID.

### 20.3 Riwayat dokumen
| Versi | Tanggal | Perubahan |
|---|---|---|
| 1.0 | 2026-12-19 | Versi FINAL pertama: analisa repo, kualitas sync, komunitas lirik (akun, editor, posting, moderasi, API), integrasi klien, lirik lokal, Rust/Tauri, rilis & launch checklist |
| 1.1 | 2026-12-19 | Revisi aditif kompetitif: §7.11 `EDGE-01..14`, §19 analisis kompetitor (LRCLIB, Musixmatch, Apple Music Sing, Spotify, Lyricify, BetterLyrics, LyricsX, Genius) + rekomendasi & metrik; endpoint `recent-changes`, field kualitas aditif, aturan konflik `409`, task P4.8/P5.6, rute web baru; target rilis & MUST tidak berubah |
