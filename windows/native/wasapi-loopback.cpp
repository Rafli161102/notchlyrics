// Windows WASAPI shared-mode loopback capture -> raw float32 stereo PCM on stdout.
// JSON metadata is written to stderr, not mixed with PCM bytes.
// Build (MinGW): g++ -O2 -std=c++17 wasapi-loopback.cpp -o wasapi-loopback.exe -lole32 -luuid
// Build (MSVC): cl /O2 wasapi-loopback.cpp ole32.lib uuid.lib

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif

#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <ksmedia.h>
#include <io.h>
#include <fcntl.h>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <cmath>
#include <cstdlib>

static const GUID kClsidMMDeviceEnumerator = {0xBCDE0395,0xE52F,0x467C,{0x8E,0x3D,0xC4,0x57,0x92,0x91,0x69,0x2E}};
static const GUID kIidMMDeviceEnumerator = {0xA95664D2,0x9614,0x4F35,{0xA7,0x46,0xDE,0x8D,0xB6,0x36,0x17,0xE6}};
static const GUID kIidAudioClient = {0x1CB9AD4C,0xDBFA,0x4C32,{0xB1,0x78,0xC2,0xF5,0x68,0xA7,0x03,0xB2}};
static const GUID kIidAudioCaptureClient = {0xC8ADBD64,0xE71E,0x48A0,{0xA4,0xDE,0x18,0x5C,0x39,0x5C,0xD3,0x17}};
static const GUID kKsDataFormatSubtypeIeeeFloat = {0x00000003,0x0000,0x0010,{0x80,0x00,0x00,0xAA,0x00,0x38,0x9B,0x71}};
static const GUID kKsDataFormatSubtypePcm = {0x00000001,0x0000,0x0010,{0x80,0x00,0x00,0xAA,0x00,0x38,0x9B,0x71}};

static void logErr(const char *msg, HRESULT hr = S_OK) {
  std::fprintf(stderr, "{\"error\":\"%s\",\"hresult\":\"0x%08lx\"}\n", msg, (unsigned long)hr);
  std::fflush(stderr);
}

static void logInfo(DWORD sampleRate, WORD channelsIn, WORD bitsPerSample, WORD formatTag) {
  std::fprintf(stderr,
      "{\"sampleRate\":%lu,\"outputChannels\":2,\"sourceChannels\":%u,\"bitsPerSample\":%u,\"formatTag\":%u,\"format\":\"float32le-stereo\"}\n",
      (unsigned long)sampleRate, channelsIn, bitsPerSample, formatTag);
  std::fflush(stderr);
}

static bool isFloatFormat(const WAVEFORMATEX *wfx) {
  if (!wfx) return false;
  if (wfx->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) return true;
  if (wfx->wFormatTag == WAVE_FORMAT_EXTENSIBLE && wfx->cbSize >= sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX)) {
    const WAVEFORMATEXTENSIBLE *ext = reinterpret_cast<const WAVEFORMATEXTENSIBLE *>(wfx);
    return IsEqualGUID(ext->SubFormat, kKsDataFormatSubtypeIeeeFloat);
  }
  return false;
}

static bool isPcmFormat(const WAVEFORMATEX *wfx) {
  if (!wfx) return false;
  if (wfx->wFormatTag == WAVE_FORMAT_PCM) return true;
  if (wfx->wFormatTag == WAVE_FORMAT_EXTENSIBLE && wfx->cbSize >= sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX)) {
    const WAVEFORMATEXTENSIBLE *ext = reinterpret_cast<const WAVEFORMATEXTENSIBLE *>(wfx);
    return IsEqualGUID(ext->SubFormat, kKsDataFormatSubtypePcm);
  }
  return false;
}

static float readSample(const BYTE *src, WORD bitsPerSample, bool isFloat, size_t byteOffset) {
  const BYTE *p = src + byteOffset;
  if (isFloat) {
    if (bitsPerSample == 32) { float v; std::memcpy(&v, p, sizeof(float)); return v; }
    if (bitsPerSample == 64) { double v; std::memcpy(&v, p, sizeof(double)); return (float)v; }
  }
  if (bitsPerSample == 16) { int16_t v; std::memcpy(&v, p, sizeof(v)); return (float)v / 32768.0f; }
  if (bitsPerSample == 24) {
    int32_t v = (int32_t)p[0] | ((int32_t)p[1] << 8) | ((int32_t)p[2] << 16);
    if (v & 0x800000) v |= ~0xFFFFFF;
    return (float)v / 8388608.0f;
  }
  if (bitsPerSample == 32) { int32_t v; std::memcpy(&v, p, sizeof(v)); return (float)v / 2147483648.0f; }
  if (bitsPerSample == 8) { return ((int)p[0] - 128) / 128.0f; }
  return 0.0f;
}

int main() {
  _setmode(_fileno(stdout), _O_BINARY);
  _setmode(_fileno(stdin), _O_BINARY);

  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (FAILED(hr)) { logErr("CoInitializeEx failed", hr); return 1; }

  IMMDeviceEnumerator *enumerator = nullptr;
  IMMDevice *device = nullptr;
  IAudioClient *audioClient = nullptr;
  IAudioCaptureClient *captureClient = nullptr;
  WAVEFORMATEX *wfx = nullptr;
  bool started = false;

  auto cleanup = [&]() {
    if (started && audioClient) audioClient->Stop();
    if (captureClient) { captureClient->Release(); captureClient = nullptr; }
    if (audioClient) { audioClient->Release(); audioClient = nullptr; }
    if (device) { device->Release(); device = nullptr; }
    if (enumerator) { enumerator->Release(); enumerator = nullptr; }
    if (wfx) { CoTaskMemFree(wfx); wfx = nullptr; }
    CoUninitialize();
  };

  hr = CoCreateInstance(kClsidMMDeviceEnumerator, nullptr, CLSCTX_ALL, kIidMMDeviceEnumerator, reinterpret_cast<void **>(&enumerator));
  if (FAILED(hr)) { logErr("CoCreateInstance MMDeviceEnumerator failed", hr); cleanup(); return 1; }

  hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
  if (FAILED(hr)) { logErr("GetDefaultAudioEndpoint failed", hr); cleanup(); return 1; }

  hr = device->Activate(kIidAudioClient, CLSCTX_ALL, nullptr, reinterpret_cast<void **>(&audioClient));
  if (FAILED(hr)) { logErr("IAudioClient Activate failed", hr); cleanup(); return 1; }

  hr = audioClient->GetMixFormat(&wfx);
  if (FAILED(hr)) { logErr("GetMixFormat failed", hr); cleanup(); return 1; }

  DWORD streamFlags = AUDCLNT_STREAMFLAGS_LOOPBACK;
  hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, streamFlags, 0, 0, wfx, nullptr);
  if (FAILED(hr)) { logErr("IAudioClient Initialize LOOPBACK failed", hr); cleanup(); return 1; }

  hr = audioClient->GetService(kIidAudioCaptureClient, reinterpret_cast<void **>(&captureClient));
  if (FAILED(hr)) { logErr("GetService IAudioCaptureClient failed", hr); cleanup(); return 1; }

  logInfo(wfx->nSamplesPerSec, wfx->nChannels, wfx->wBitsPerSample, wfx->wFormatTag);

  hr = audioClient->Start();
  if (FAILED(hr)) { logErr("AudioClient Start failed", hr); cleanup(); return 1; }
  started = true;

  const WORD channelsIn = wfx->nChannels ? wfx->nChannels : 1;
  const WORD bitsPerSample = wfx->wBitsPerSample;
  const bool isFloat = isFloatFormat(wfx);
  const bool isPcm = isPcmFormat(wfx);
  const size_t bytesPerSample = (size_t)(bitsPerSample / 8);
  const size_t bytesPerFrame = (size_t)wfx->nBlockAlign ? wfx->nBlockAlign : bytesPerSample * channelsIn;

  while (true) {
    UINT32 packetFrames = 0;
    hr = captureClient->GetNextPacketSize(&packetFrames);
    if (FAILED(hr)) break;
    if (packetFrames == 0) { Sleep(8); continue; }

    BYTE *data = nullptr;
    UINT32 numFrames = 0;
    DWORD flags = 0;
    hr = captureClient->GetBuffer(&data, &numFrames, &flags, nullptr, nullptr);
    if (FAILED(hr)) break;

    if (numFrames > 0) {
      // Convert to interleaved float32 stereo. `AUDCLNT_BUFFERFLAGS_SILENT` emits zeros.
      size_t frames = numFrames;
      float *out = (float *)std::malloc(frames * 2 * sizeof(float));
      if (out) {
        for (size_t i = 0; i < frames; i++) {
          float l = 0.0f, r = 0.0f;
          if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT) && data && isFloat) {
            l = readSample(data, bitsPerSample, true, i * bytesPerFrame + 0 * bytesPerSample);
            r = channelsIn >= 2 ? readSample(data, bitsPerSample, true, i * bytesPerFrame + 1 * bytesPerSample) : l;
          } else if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT) && data && isPcm) {
            l = readSample(data, bitsPerSample, false, i * bytesPerFrame + 0 * bytesPerSample);
            r = channelsIn >= 2 ? readSample(data, bitsPerSample, false, i * bytesPerFrame + 1 * bytesPerSample) : l;
          }
          // sanitize
          if (!std::isfinite(l)) l = 0.0f;
          if (!std::isfinite(r)) r = 0.0f;
          if (l > 1.0f) l = 1.0f; if (l < -1.0f) l = -1.0f;
          if (r > 1.0f) r = 1.0f; if (r < -1.0f) r = -1.0f;
          out[i * 2 + 0] = l;
          out[i * 2 + 1] = r;
        }
        size_t written = std::fwrite(out, sizeof(float), frames * 2, stdout);
        std::fflush(stdout);
        std::free(out);
        if (written == 0) break;
      }
    }

    captureClient->ReleaseBuffer(numFrames);
  }

  cleanup();
  return 0;
}
