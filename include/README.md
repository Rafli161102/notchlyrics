# C ABI Header

`notchlyrics_core.h` adalah kontrak C ABI untuk `core/` (`notchlyrics-core` cdylib).

## Aturan

- Jaga sinkron dengan export di `../core/src/ffi.rs` dan tipe di `../core/src/types.rs`.
- Saat mengubah fungsi/struct ABI: update header ini, `../RustBridge.swift`, dan tes/consumer terkait.
- Jangan ubah layout struct secara diam-diam; anggap ABI sebagai kontrak publik internal antar-komponen.
