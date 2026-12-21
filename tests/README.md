# macOS Swift Tests

Test Swift standalone (tanpa Xcode project) untuk komponen macOS.

## Isi

- `NotchTests.swift` — geometri notch / display mode.
- `CoreEngineTests.swift` — parser/scoring/cache/romanizer/kontras/OLED/timing.
- `run.sh` — compile & run test suites.

## Menjalankan

Dari root repo (macOS):

```bash
./tests/run.sh
```

Catatan:
- `run.sh` meng-compile daftar file Swift eksplisit (root + `Localization/*.swift`). Jika menambah/memindah file Swift yang dipakai app/test, update `run.sh`.
- Pastikan Swift toolchain tersedia (`xcrun swiftc`).
