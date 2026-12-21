# GitHub Workflows

Workflow CI/CD untuk NotchLyrics.

## Workflows

- `workflows/ci-build.yml` — build/check CI.
- `workflows/release.yml` — rilis otomatis saat tag `v*`.
- `workflows/android-build.yml` — build + unit test Android (`android/**`) (dasar, verifikasi runner mungkin diperlukan).

## Maintenance

- Saat mengubah struktur folder/build command, update workflow terkait.
- Jangan tambahkan secret ke workflow file; gunakan GitHub Secrets.
- Untuk Android, workflow saat ini memakai `gradle` (bukan wrapper) karena wrapper jar belum disertakan di repo.
