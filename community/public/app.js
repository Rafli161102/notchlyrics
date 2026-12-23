(() => {
  'use strict';

  const RELEASES_LATEST_URL = 'https://github.com/Rafli161102/notchlyrics/releases/latest';
  const RELEASES_API_URL = 'https://api.github.com/repos/Rafli161102/notchlyrics/releases/latest';

  const PLATFORM_INFO = {
    macos: {
      tabId: 'tab-macos',
      displayName: 'macOS',
      cta: 'Download for macOS (Universal .zip)',
      summary: 'macOS 14.2+ Universal (Apple Silicon + Intel) · TouchBarLyrics-2.4.2-macOS.zip',
      matchAsset: (name) => name.endsWith('.zip') && name.toLowerCase().includes('macos')
    },
    windows: {
      tabId: 'tab-windows',
      displayName: 'Windows',
      cta: 'Download for Windows (x64 / ARM64)',
      summary: 'Windows 10/11 Installer & Portable (.exe) · NotchLyrics Setup 2.4.2.exe',
      matchAsset: (name) => name.endsWith('.exe') && name.toLowerCase().includes('setup')
    },
    linux: {
      tabId: 'tab-linux',
      displayName: 'Linux',
      cta: 'Download for Linux (.AppImage / .deb)',
      summary: 'Linux x64 (X11 / Wayland MPRIS2) · .AppImage & .deb packages',
      matchAsset: (name) => name.endsWith('.AppImage') || name.endsWith('.deb')
    },
    android: {
      tabId: 'tab-android',
      displayName: 'Android',
      cta: 'Download Android preview APK',
      summary: 'Android 10+ · Debug-signed preview APK',
      matchAsset: (name) => name.toLowerCase().endsWith('.apk') && name.toLowerCase().includes('android')
    }
  };

  function detectClientOS() {
    const uaDataPlatform = (navigator.userAgentData && navigator.userAgentData.platform) || '';
    const raw = `${uaDataPlatform} ${navigator.platform || ''} ${navigator.userAgent || ''}`.toLowerCase();
    if (raw.includes('android')) return 'android';
    if (raw.includes('mac')) return 'macos';
    if (raw.includes('win')) return 'windows';
    if (raw.includes('linux') && !raw.includes('android')) return 'linux';
    return 'macos';
  }

  const osChips = Array.from(document.querySelectorAll('.os-chip'));
  const primaryBtn = document.getElementById('primary-download-btn');
  const primaryLabel = document.getElementById('primary-download-label');
  const downloadMeta = document.getElementById('download-meta');
  const releaseStatusText = document.getElementById('release-status-text');

  let selectedOS = detectClientOS();
  let resolvedAssets = [];
  let releaseTag = 'v2.4.2';

  function setPrimaryLabel(text, iconId) {
    if (primaryLabel) primaryLabel.textContent = text;
    if (iconId && primaryBtn) {
      const use = primaryBtn.querySelector('use');
      if (use) use.setAttribute('href', `#i-${iconId}`);
    }
  }

  function updateDownloadPanel(osKey) {
    selectedOS = PLATFORM_INFO[osKey] ? osKey : 'macos';
    const info = PLATFORM_INFO[selectedOS];

    osChips.forEach((chip) => {
      chip.setAttribute('aria-pressed', chip.dataset.os === selectedOS ? 'true' : 'false');
    });

    const matched = resolvedAssets.find((asset) => info.matchAsset(asset.name));
    if (matched) {
      primaryBtn.href = matched.browser_download_url;
      primaryBtn.removeAttribute('aria-disabled');
      primaryBtn.removeAttribute('tabindex');
      setPrimaryLabel(info.cta, 'download');
      downloadMeta.textContent = `${info.summary.split('·')[0].trim()} · ${matched.name} (${releaseTag})`;
    } else {
      primaryBtn.removeAttribute('href');
      primaryBtn.setAttribute('aria-disabled', 'true');
      primaryBtn.setAttribute('tabindex', '-1');
      setPrimaryLabel('Not available yet', 'download');
      downloadMeta.textContent = `No ${selectedOS} package is available in ${releaseTag} yet.`;
    }
    if (resolvedAssets.length > 0 && releaseStatusText) {
      releaseStatusText.textContent = matched
        ? `Latest GitHub release ${releaseTag} includes downloadable assets for ${info.displayName}.`
        : `Latest release ${releaseTag} has no downloadable assets for ${info.displayName} yet.`;
    }
  }

  osChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      updateDownloadPanel(chip.dataset.os);
      activateTab(PLATFORM_INFO[chip.dataset.os].tabId, false);
    });
  });

  async function hydrateLatestRelease() {
    if (!releaseStatusText) return;
    try {
      const res = await fetch(RELEASES_API_URL, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && Array.isArray(data.assets) && data.assets.length > 0) {
        resolvedAssets = data.assets;
        releaseTag = data.tag_name || releaseTag;
        updateDownloadPanel(selectedOS);
        const hasSelectedAsset = resolvedAssets.some((asset) => PLATFORM_INFO[selectedOS].matchAsset(asset.name));
        releaseStatusText.textContent = hasSelectedAsset
          ? `Latest GitHub release ${releaseTag} resolved (${resolvedAssets.length} downloadable assets for ${PLATFORM_INFO[selectedOS].displayName}).`
          : `Latest release ${releaseTag} has no downloadable assets for ${PLATFORM_INFO[selectedOS].displayName} yet.`;
      } else {
        releaseStatusText.textContent = 'No downloadable assets are available in the latest GitHub release yet.';
      }
    } catch (_) {
      primaryBtn.href = RELEASES_LATEST_URL;
      primaryBtn.removeAttribute('aria-disabled');
      primaryBtn.removeAttribute('tabindex');
      setPrimaryLabel('Browse GitHub Releases', 'github');
      downloadMeta.textContent = 'Could not verify platform-specific assets. Browse the latest release to check available downloads.';
      releaseStatusText.textContent = 'GitHub Releases could not be checked right now.';
    }
  }

  // Mobile navigation toggle
  const navToggle = document.getElementById('nav-toggle');
  const siteNav = document.getElementById('site-nav');
  if (navToggle && siteNav) {
    navToggle.addEventListener('click', () => {
      const open = siteNav.classList.toggle('is-open');
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    siteNav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        if (siteNav.classList.contains('is-open')) {
          siteNav.classList.remove('is-open');
          navToggle.setAttribute('aria-expanded', 'false');
        }
      });
    });
  }

  // Accessible ARIA Tabs
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

  function activateTab(tabId, moveFocus = true) {
    tabs.forEach((tab) => {
      const isTarget = tab.id === tabId;
      tab.setAttribute('aria-selected', isTarget ? 'true' : 'false');
      tab.setAttribute('tabindex', isTarget ? '0' : '-1');
      if (isTarget && moveFocus) tab.focus();
    });
    panels.forEach((panel) => {
      const active = panel.getAttribute('aria-labelledby') === tabId;
      panel.hidden = !active;
    });
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => activateTab(tab.id, false));
    tab.addEventListener('keydown', (event) => {
      let nextIdx = null;
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx !== null) {
        event.preventDefault();
        activateTab(tabs[nextIdx].id, true);
      }
    });
  });

  // Copy buttons
  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy || '';
      const label = btn.querySelector('.copy-label') || btn;
      const original = label.textContent;
      try {
        await navigator.clipboard.writeText(text);
        label.textContent = 'Copied';
      } catch (_) {
        label.textContent = 'Copy manually';
      }
      setTimeout(() => {
        label.textContent = original;
      }, 1800);
    });
  });

  // Reveal-on-scroll, staggered per group
  const revealItems = Array.from(document.querySelectorAll('.reveal'));
  if (revealItems.length > 0) {
    const groups = new Map();
    revealItems.forEach((item) => {
      const parent = item.parentElement;
      const list = groups.get(parent) || [];
      list.push(item);
      groups.set(parent, list);
    });
    groups.forEach((items) => {
      items.forEach((item, index) => {
        item.style.setProperty('--reveal-delay', `${Math.min(index, 5) * 70}ms`);
      });
    });

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              observer.unobserve(entry.target);
            }
          });
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
      );
      revealItems.forEach((item) => observer.observe(item));
    } else {
      revealItems.forEach((item) => item.classList.add('is-visible'));
    }
  }

  // Interactive Live Notch Simulator
  const DEMO_TRACKS = [
    {
      badge: 'YN',
      title: 'Yoru ni Kakeru (Racing Into the Night)',
      artist: 'YOASOBI · THE BOOK',
      duration: 260,
      lines: [
        { time: 0, text: 'Shizumu you ni tokete yuku you ni', backing: '' },
        { time: 4.2, text: 'Futaridake no sora ga hirogaru yoru ni', backing: '(yoru ni)' },
        { time: 8.6, text: 'Sayonara dake datta sono hitokoto de', backing: '' }
      ]
    },
    {
      badge: 'TL',
      title: 'Hati-Hati di Jalan',
      artist: 'Tulus · Manusia',
      duration: 242,
      lines: [
        { time: 0, text: 'Kukira kita akan bersama', backing: '' },
        { time: 4.0, text: 'Begitu banyak yang sama antara kita', backing: '(antara kita)' },
        { time: 8.2, text: 'Namun ternyata tak sejalan', backing: '' }
      ]
    },
    {
      badge: 'NL',
      title: 'Starlight Resonance',
      artist: 'Demo Duet · Golden Ratio Sync',
      duration: 198,
      lines: [
        { time: 0, text: 'Hold the cadence steady through the chorus', backing: '(steady through the chorus)' },
        { time: 4.5, text: 'Every syllable lands cleanly on the beat', backing: '' },
        { time: 8.8, text: 'Pure OLED contrast against the bezel', backing: '(against the bezel)' }
      ]
    }
  ];

  const demoNotch = document.getElementById('demo-notch');
  const demoArt = document.getElementById('demo-art');
  const demoMainLyric = document.getElementById('demo-main-lyric');
  const demoBackingLyric = document.getElementById('demo-backing-lyric');
  const demoTrackTitle = document.getElementById('demo-track-title');
  const demoArtistAlbum = document.getElementById('demo-artist-album');
  const demoTimer = document.getElementById('demo-timer');
  const demoProgressFill = document.getElementById('demo-progress-fill');
  const demoProgressBead = document.getElementById('demo-progress-bead');
  const styleButtons = Array.from(document.querySelectorAll('[data-style]'));
  const expandBtn = document.getElementById('sim-expand');
  const togglePlayBtn = document.getElementById('sim-toggle-play');
  const simPlayBtn = document.getElementById('sim-play');
  const simPrevBtn = document.getElementById('sim-prev');
  const simNextBtn = document.getElementById('sim-next');

  let trackIdx = 0;
  let simElapsed = 2.6;
  let simPlaying = false;
  let lastTickMs = performance.now();
  let rafHandle = null;

  function formatMMSS(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  // Per-letter karaoke spans, mirroring the app renderer (stable DOM,
  // classes updated per frame — never rebuilt while a line is playing).
  let demoMainText = '';
  let demoMainSpans = null;
  let demoBackingText = '';
  let demoBackingSpans = null;
  let lastDemoLineKey = '';
  let lastDemoLineText = '';

  function buildDemoKaraoke(container, text) {
    const letters = [];
    const spaces = [];
    const frag = document.createDocumentFragment();
    let word = null;
    let letterCount = 0;
    for (const ch of Array.from(text)) {
      const span = document.createElement('span');
      if (/\s/.test(ch)) {
        word = null;
        span.className = 'kch upcoming space';
        span.textContent = '\u00A0';
        frag.appendChild(span);
        spaces.push({ span, before: letterCount });
      } else {
        if (!word) {
          word = document.createElement('span');
          word.className = 'kword';
          frag.appendChild(word);
        }
        span.className = 'kch upcoming';
        span.textContent = ch;
        word.appendChild(span);
        letters.push(span);
        letterCount += 1;
      }
    }
    container.replaceChildren(frag);
    return { letters, spaces };
  }

  function updateDemoKaraoke(spans, progress) {
    if (!spans) return;
    const { letters, spaces } = spans;
    const len = letters.length;
    if (!len) return;
    const clamped = Math.min(1, Math.max(0, Number(progress) || 0));
    const progressFloat = clamped * len;
    const floor = Math.floor(progressFloat);
    const frac = progressFloat - floor;
    for (let i = 0; i < len; i++) {
      const span = letters[i];
      const sung = i < floor;
      const active = i === floor && floor < len;
      let cls = 'kch';
      if (sung) cls += ' sung';
      else if (active) cls += ' active';
      else cls += ' upcoming';
      if (i === floor + 1 && frac > 0.45) cls += ' preglow';
      if (span.className !== cls) span.className = cls;
      span.style.setProperty(
        '--letter-progress',
        active ? `${Math.round(frac * 100)}%` : sung ? '100%' : '0%'
      );
    }
    for (const entry of spaces) {
      const cls = `kch space ${entry.before <= floor && entry.before < len ? 'sung' : 'upcoming'}`;
      if (entry.span.className !== cls) entry.span.className = cls;
    }
  }

  function restartDemoEnter(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    window.setTimeout(() => el.classList.remove(cls), 300);
  }

  function spawnDemoOutgoing(text) {
    if (!text || !demoMainLyric || !demoMainLyric.parentElement) return;
    const out = document.createElement('p');
    out.className = 'lyric-outgoing';
    out.setAttribute('aria-hidden', 'true');
    out.textContent = text;
    demoMainLyric.parentElement.appendChild(out);
    window.setTimeout(() => out.remove(), 280);
  }

  // Shrink-to-fit like the app's auto-fit: long lines scale down instead
  // of being clipped, so the active syllable always stays visible.
  function fitDemoLyric() {
    if (!demoMainLyric) return;
    demoMainLyric.style.fontSize = '';
    let size = parseFloat(getComputedStyle(demoMainLyric).fontSize);
    let guard = 0;
    while (demoMainLyric.scrollWidth > demoMainLyric.clientWidth + 1 && size > 11 && guard < 14) {
      size -= 1;
      demoMainLyric.style.fontSize = `${size}px`;
      guard += 1;
    }
  }

  function renderDemoFrame() {
    const track = DEMO_TRACKS[trackIdx];
    const loopDur = 13.0;
    const tLoop = simElapsed % loopDur;

    let activeIdx = 0;
    for (let i = track.lines.length - 1; i >= 0; i--) {
      if (tLoop >= track.lines[i].time) {
        activeIdx = i;
        break;
      }
    }
    const line = track.lines[activeIdx];
    const nextTime = activeIdx + 1 < track.lines.length ? track.lines[activeIdx + 1].time : loopDur;
    const lineSpan = Math.max(0.5, nextTime - line.time);
    const lineProgress = Math.min(1, Math.max(0, (tLoop - line.time) / lineSpan));

    const lineKey = `${trackIdx}:${activeIdx}`;
    if (line.text !== demoMainText) {
      demoMainText = line.text;
      demoMainSpans = buildDemoKaraoke(demoMainLyric, line.text);
      fitDemoLyric();
    }
    updateDemoKaraoke(demoMainSpans, lineProgress);

    if (line.backing !== demoBackingText) {
      demoBackingText = line.backing;
      demoBackingLyric.hidden = !line.backing;
      demoBackingSpans = line.backing ? buildDemoKaraoke(demoBackingLyric, line.backing) : null;
      if (line.backing) restartDemoEnter(demoBackingLyric, 'backing-enter');
    }
    updateDemoKaraoke(demoBackingSpans, lineProgress);

    if (lastDemoLineKey && lastDemoLineKey !== lineKey) {
      spawnDemoOutgoing(lastDemoLineText);
      restartDemoEnter(demoMainLyric, 'line-enter');
    }
    lastDemoLineKey = lineKey;
    lastDemoLineText = line.text;

    if (demoArt.dataset.badge !== track.badge) {
      demoArt.dataset.badge = track.badge;
      demoArt.replaceChildren();
      const artLabel = document.createElement('span');
      artLabel.className = 'demo-art-label';
      artLabel.textContent = track.badge;
      demoArt.appendChild(artLabel);
    }
    demoTrackTitle.textContent = track.title;
    demoArtistAlbum.textContent = track.artist;

    const displayElapsed = 40 + tLoop;
    demoTimer.textContent = `${formatMMSS(displayElapsed)} / ${formatMMSS(track.duration)}`;

    const pct = `${((displayElapsed / track.duration) * 100).toFixed(2)}%`;
    demoProgressFill.style.width = pct;
    demoProgressBead.style.left = pct;
  }

  function syncPlayButtons() {
    if (togglePlayBtn) {
      togglePlayBtn.setAttribute('aria-pressed', simPlaying ? 'true' : 'false');
      togglePlayBtn.textContent = simPlaying ? 'Pause Sweep' : 'Play Sweep';
    }
    if (simPlayBtn) {
      const use = simPlayBtn.querySelector('use');
      if (use) use.setAttribute('href', simPlaying ? '#i-pause' : '#i-play');
      simPlayBtn.setAttribute('aria-label', simPlaying ? 'Pause demo lyrics' : 'Play demo lyrics');
    }
  }

  function stepDemo(now) {
    rafHandle = null;
    if (!simPlaying) return;
    const dt = Math.max(0, (now - lastTickMs) / 1000);
    lastTickMs = now;
    simElapsed += dt;
    renderDemoFrame();
    rafHandle = requestAnimationFrame(stepDemo);
  }

  function setSimPlaying(next) {
    simPlaying = Boolean(next);
    syncPlayButtons();
    if (demoNotch) demoNotch.classList.toggle('is-playing', simPlaying);
    if (simPlaying) {
      lastTickMs = performance.now();
      if (rafHandle === null) rafHandle = requestAnimationFrame(stepDemo);
    } else if (rafHandle !== null) {
      cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
  }

  function setNotchExpanded(expanded) {
    const next = Boolean(expanded);
    demoNotch.classList.toggle('expanded', next);
    if (expandBtn) {
      expandBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
      expandBtn.textContent = next ? 'Collapse Card' : 'Expand Card';
    }
    window.setTimeout(fitDemoLyric, 330);
  }

  styleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const style = btn.dataset.style;
      demoNotch.classList.remove('style-attached', 'style-floating', 'style-strip');
      if (style === 'floatingIsland') demoNotch.classList.add('style-floating');
      else if (style === 'edgeDockStrip') demoNotch.classList.add('style-strip');
      else demoNotch.classList.add('style-attached');

      styleButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
  });

  if (expandBtn) {
    expandBtn.addEventListener('click', () => {
      setNotchExpanded(!demoNotch.classList.contains('expanded'));
    });
  }

  if (togglePlayBtn) {
    togglePlayBtn.addEventListener('click', () => setSimPlaying(!simPlaying));
  }

  if (simPlayBtn) {
    simPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSimPlaying(!simPlaying);
    });
  }

  if (simPrevBtn) {
    simPrevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      trackIdx = (trackIdx - 1 + DEMO_TRACKS.length) % DEMO_TRACKS.length;
      simElapsed = 2.6;
      renderDemoFrame();
    });
  }

  if (simNextBtn) {
    simNextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      trackIdx = (trackIdx + 1) % DEMO_TRACKS.length;
      simElapsed = 2.6;
      renderDemoFrame();
    });
  }

  if (demoNotch) {
    demoNotch.addEventListener('mouseenter', () => setNotchExpanded(true));
    demoNotch.addEventListener('mouseleave', () => setNotchExpanded(false));
    demoNotch.addEventListener('keydown', (event) => {
      if (event.target !== demoNotch) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setNotchExpanded(!demoNotch.classList.contains('expanded'));
      }
    });
  }

  // --- Luxury motion layer: progress, parallax, tilt, spotlight, waveform ---
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(pointer: fine)').matches;

  const progressBar = document.getElementById('scroll-progress');
  const parallaxEls = Array.from(document.querySelectorAll('[data-parallax]'));
  let scrollTicking = false;

  function onScrollFrame() {
    scrollTicking = false;
    const doc = document.documentElement;
    const max = doc.scrollHeight - window.innerHeight;
    if (progressBar) {
      const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      progressBar.style.transform = `scaleX(${ratio})`;
    }
    if (!prefersReduced && parallaxEls.length > 0) {
      const mid = window.innerHeight / 2;
      parallaxEls.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const factor = parseFloat(el.dataset.parallax || '0.05');
        const offset = (rect.top + rect.height / 2 - mid) * -factor;
        el.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
      });
    }
  }

  function requestScrollFrame() {
    if (!scrollTicking) {
      scrollTicking = true;
      requestAnimationFrame(onScrollFrame);
    }
  }

  window.addEventListener('scroll', requestScrollFrame, { passive: true });
  window.addEventListener('resize', requestScrollFrame);
  onScrollFrame();

  if (finePointer && !prefersReduced) {
    // Lyric-field pointer parallax (depth-weighted in CSS via --field-x/y)
    window.addEventListener(
      'pointermove',
      (event) => {
        const x = (event.clientX / window.innerWidth - 0.5) * 26;
        const y = (event.clientY / window.innerHeight - 0.5) * 16;
        document.documentElement.style.setProperty('--field-x', `${x.toFixed(1)}px`);
        document.documentElement.style.setProperty('--field-y', `${y.toFixed(1)}px`);
      },
      { passive: true }
    );

    // The simulator intentionally does not follow the pointer — only the
    // background (lyric field above) reacts to it. Cards keep their tilt.

    document.querySelectorAll('.feature-card, .platform-card, .closing-inner').forEach((card) => {
      card.addEventListener('pointermove', (event) => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${event.clientX - rect.left}px`);
        card.style.setProperty('--my', `${event.clientY - rect.top}px`);
        const px = (event.clientX - rect.left) / rect.width;
        const py = (event.clientY - rect.top) / rect.height;
        const rotateY = ((px - 0.5) * 5).toFixed(2);
        const rotateX = ((0.5 - py) * 5).toFixed(2);
        card.style.transform = `rotateY(${rotateY}deg) rotateX(${rotateX}deg) translateY(-3px)`;
      });
      card.addEventListener('pointerleave', () => {
        card.style.transform = '';
      });
    });

    if (primaryBtn) {
      primaryBtn.addEventListener('pointermove', (event) => {
        const rect = primaryBtn.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width - 0.5) * 6;
        const y = ((event.clientY - rect.top) / rect.height - 0.5) * 4;
        primaryBtn.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      });
      primaryBtn.addEventListener('pointerleave', () => {
        primaryBtn.style.transform = '';
      });
    }
  }

  // Stat count-up when they enter the viewport
  const counters = document.querySelectorAll('[data-count]');
  if (counters.length > 0 && !prefersReduced && 'IntersectionObserver' in window) {
    const counterObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          counterObserver.unobserve(entry.target);
          const el = entry.target;
          const target = parseInt(el.dataset.count, 10) || 0;
          const started = performance.now();
          const tick = (now) => {
            const p = Math.min(1, (now - started) / 1100);
            const eased = 1 - Math.pow(1 - p, 3);
            el.textContent = String(Math.round(target * eased));
            if (p < 1) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      },
      { threshold: 0.4 }
    );
    counters.forEach((el) => counterObserver.observe(el));
  }

  // Romaji card: cycle real examples from the formatter's repertoire
  const romajiDemo = document.querySelector('.romaji-demo');
  const romajiSrc = document.querySelector('.romaji-src');
  const romajiOut = document.querySelector('.romaji-out');
  if (romajiDemo && romajiSrc && romajiOut && !prefersReduced) {
    const romajiPairs = [
      ['\u6301\u3063\u3066\u304d\u305f', 'mottekita'],
      ['\u591c\u306b\u99c6\u3051\u308b', 'yoru ni kakeru'],
      ['\u8d70\u3063\u3066\u304d\u305f', 'hashitte kita'],
      ['\u4f1a\u3044\u305f\u3044', 'aitai']
    ];
    let romajiIdx = 0;
    window.setInterval(() => {
      romajiIdx = (romajiIdx + 1) % romajiPairs.length;
      romajiDemo.classList.add('is-swapping');
      window.setTimeout(() => {
        romajiSrc.textContent = romajiPairs[romajiIdx][0];
        romajiOut.textContent = romajiPairs[romajiIdx][1];
        romajiDemo.classList.remove('is-swapping');
      }, 260);
    }, 2800);
  }

  // Lyric field: words pop in and keep changing per language, so the
  // background never sits still. Each slot cycles its own script pool.
  if (!prefersReduced) {
    const lyricPools = {
      'lw-jp': ['\u591c\u306b\u99c6\u3051\u308b', '\u611b\u3057\u3066\u308b', '\u685c\u306e\u82b1', '\u661f\u7a7a', '\u541b\u306e\u58f0', '\u3042\u308a\u304c\u3068\u3046', '\u5fc3\u306e\u307e\u307e', '\u685c\u821e\u3046', '\u672a\u6765\u3078', '\u6708\u306e\u5149', '\u521d\u604b'],
      'lw-kr': ['\uc0ac\ub791\ud574\uc694', '\ubcc4\ube5b \uc544\ub798', '\ub9c8\uc74c\uc18d\uc5d0', '\ud568\uaed8\ud574\uc694', '\uadf8\ub9ac\uc6c0', '\ub178\ub798\ud574', '\ubc18\uc9dd\uc774\ub294 \ubc24'],
      'lw-zh': ['\u661f\u5149', '\u5fc3\u8df3', '\u6c38\u6052', '\u660e\u6708', '\u60f3\u5ff5', '\u5e78\u798f'],
      'lw-ar': ['\u062d\u0628\u064a', '\u0642\u0644\u0628\u064a', '\u0646\u0648\u0631', '\u0644\u064a\u0627\u0644\u064a'],
      'lw-deva': ['\u092e\u094b\u0939\u092c\u094d\u092c\u0924', '\u092a\u094d\u092f\u093e\u0930', '\u091a\u093e\u0901\u0926\u0928\u0940'],
      'lw-serif': ['saudade', 'coraz\u00f3n', 'siempre t\u00fa', 'luna llena', 'pour toujours', 'amour', 'f\u00fcr immer', 'amore mio', 'coeur', 'forever', 'starlight'],
      latin: ['melody', 'heartbeat', 'home', 'everglow', 'rindu', 'hatiku', 'selamanya', 'bersamamu', 'cahaya', 'cinta', 'mohabbat', 'northern lights']
    };
    const lyricLangClasses = ['lw-jp', 'lw-kr', 'lw-zh', 'lw-ar', 'lw-deva', 'lw-serif'];
    document.querySelectorAll('.lyric-word-inner').forEach((inner, idx) => {
      const langKey = lyricLangClasses.find((c) => inner.classList.contains(c)) || 'latin';
      const pool = lyricPools[langKey];
      const pop = document.createElement('span');
      pop.className = 'lyric-word-pop';
      pop.textContent = inner.textContent;
      inner.replaceChildren(pop);

      const swapWord = () => {
        let next = pop.textContent;
        for (let tries = 0; tries < 6 && next === pop.textContent; tries++) {
          next = pool[Math.floor(Math.random() * pool.length)];
        }
        pop.textContent = next;
      };
      const cycleWord = () => {
        pop.classList.remove('is-popping');
        pop.classList.add('is-leaving');
        window.setTimeout(() => {
          swapWord();
          pop.classList.remove('is-leaving');
          void pop.offsetWidth;
          pop.classList.add('is-popping');
        }, 300);
      };
      const scheduleWord = () => {
        window.setTimeout(() => {
          cycleWord();
          scheduleWord();
        }, 3800 + Math.random() * 4600);
      };
      pop.addEventListener('animationend', (event) => {
        if (event.animationName === 'word-pop') pop.classList.remove('is-popping');
      });
      window.setTimeout(() => pop.classList.add('is-popping'), 250 + idx * 90);
      scheduleWord();
    });
  }

  // Live accent RGB used by the waveform canvas (kept in sync by the theme picker)
  let accentRgb = [244, 208, 111];
  let accentStrongRgb = [217, 155, 38];

  // Live spectrum strip (canvas bars, paused off-screen)
  const waveCanvas = document.getElementById('wave-canvas');
  if (waveCanvas) {
    const ctx = waveCanvas.getContext('2d');
    const capDpr = Math.min(window.devicePixelRatio || 1, 1.75);
    let waveW = 0;
    let waveH = 0;
    let waveVisible = false;
    let waveRaf = null;
    let liveFreq = null;

    function drawWave(t) {
      if (!waveW || !waveH) return;
      ctx.clearRect(0, 0, waveW, waveH);
      const step = 5;
      const count = Math.floor(waveW / step);
      const base = waveH * 0.66;
      let ampTotal = 0;
      for (let i = 0; i < count; i++) {
        const x = i * step;
        let amp;
        if (liveFreq) {
          const p = count > 1 ? i / (count - 1) : 0;
          const bin = Math.min(liveFreq.length - 1, Math.floor(Math.pow(p, 1.6) * liveFreq.length * 0.72));
          amp = (0.05 + 0.95 * (liveFreq[bin] / 255)) * waveH * 0.52;
        } else {
          const n1 = 0.5 + 0.5 * Math.sin(i * 0.32 + t * 0.0016) * Math.sin(i * 0.071 - t * 0.0007);
          const n2 = 0.5 + 0.5 * Math.sin(i * 0.9 - t * 0.0023);
          amp = (0.16 + 0.66 * Math.abs(n1 * 0.72 + n2 * 0.28)) * waveH * 0.44;
        }
        ampTotal += amp;
        const y = base - amp;
        const grad = ctx.createLinearGradient(0, y, 0, base);
        grad.addColorStop(0, `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.85)`);
        grad.addColorStop(1, `rgba(${accentStrongRgb[0]}, ${accentStrongRgb[1]}, ${accentStrongRgb[2]}, 0.07)`);
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, 2, amp);
      }
      if (!liveFreq && count > 0) {
        const level = Math.min(1, ampTotal / count / (waveH * 0.44));
        document.documentElement.style.setProperty('--audio-level', level.toFixed(3));
      }
    }

    function waveLoop(t) {
      drawWave(t);
      waveRaf = waveVisible && !prefersReduced ? requestAnimationFrame(waveLoop) : null;
    }

    function startWave() {
      if (waveRaf === null && waveVisible && !prefersReduced) {
        waveRaf = requestAnimationFrame(waveLoop);
      }
    }

    function resizeWave() {
      const rect = waveCanvas.parentElement.getBoundingClientRect();
      waveW = rect.width;
      waveH = rect.height;
      waveCanvas.width = Math.max(1, Math.round(waveW * capDpr));
      waveCanvas.height = Math.max(1, Math.round(waveH * capDpr));
      ctx.setTransform(capDpr, 0, 0, capDpr, 0, 0);
      if (prefersReduced) drawWave(1200);
      else drawWave(performance.now());
    }

    resizeWave();
    window.addEventListener('resize', resizeWave);

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            waveVisible = entry.isIntersecting;
            if (waveVisible) startWave();
          });
        },
        { threshold: 0.05 }
      ).observe(waveCanvas);
    } else {
      waveVisible = true;
    }

    if (prefersReduced) drawWave(1200);
    else startWave();

    // --- Real-audio capture: the spectrum follows the audio the visitor
    // is actually hearing (browser tab or desktop app, shared by them).
    // Analysis is fully local via Web Audio API; nothing is uploaded.
    const captureBtn = document.getElementById('audio-capture-btn');
    const captureLabel = document.getElementById('audio-capture-label');
    const captureStatus = document.getElementById('audio-capture-status');
    const eqDemo = document.querySelector('.eq-demo');
    let captureStream = null;
    let audioCtx = null;
    let analyser = null;
    let captureRaf = null;
    let timeData = null;

    function setCaptureUi(active, message) {
      if (captureBtn) {
        captureBtn.classList.toggle('is-live', active);
        captureBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      if (captureLabel) captureLabel.textContent = active ? 'Stop capture' : 'Capture my audio';
      if (captureStatus) captureStatus.textContent = message || '';
    }

    function stopCapture() {
      if (captureRaf !== null) {
        cancelAnimationFrame(captureRaf);
        captureRaf = null;
      }
      if (captureStream) {
        captureStream.getTracks().forEach((track) => track.stop());
        captureStream = null;
      }
      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      analyser = null;
      liveFreq = null;
      if (eqDemo) {
        eqDemo.classList.remove('is-live');
        eqDemo.querySelectorAll('span').forEach((bar) => {
          bar.style.height = '';
        });
      }
      if (demoNotch) demoNotch.style.setProperty('--vocal-glow', '1');
      document.documentElement.style.setProperty('--audio-level', '0');
      setCaptureUi(false, 'Audio capture stopped.');
      startWave();
    }

    function captureLoop() {
      if (!analyser || !liveFreq) return;
      analyser.getByteFrequencyData(liveFreq);
      drawWave(performance.now());

      if (timeData) {
        analyser.getByteTimeDomainData(timeData);
        let sum = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.min(1, Math.sqrt(sum / timeData.length) * 2.4);
        document.documentElement.style.setProperty('--audio-level', rms.toFixed(3));
        if (demoNotch) demoNotch.style.setProperty('--vocal-glow', (1 + rms * 1.3).toFixed(3));
        if (eqDemo) {
          const bars = eqDemo.querySelectorAll('span');
          bars.forEach((bar, i) => {
            const p = (i + 1) / bars.length;
            const bin = Math.min(liveFreq.length - 1, Math.floor(Math.pow(p, 1.4) * liveFreq.length * 0.6));
            bar.style.height = `${8 + Math.round((liveFreq[bin] / 255) * 92)}%`;
          });
        }
      }
      captureRaf = requestAnimationFrame(captureLoop);
    }

    async function startCapture() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        setCaptureUi(false, 'Audio capture is not supported in this browser. Try a recent Chromium browser.');
        return;
      }
      setCaptureUi(false, 'Choose a tab or screen playing music, with audio sharing enabled.');
      let stream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      } catch (_) {
        setCaptureUi(false, 'Audio capture was cancelled.');
        return;
      }
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((track) => track.stop());
        setCaptureUi(false, 'No audio track was shared. Pick a tab or screen playing music.');
        return;
      }
      captureStream = stream;
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioCtor();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);
      liveFreq = new Uint8Array(analyser.frequencyBinCount);
      timeData = new Uint8Array(analyser.fftSize);
      if (eqDemo) eqDemo.classList.add('is-live');
      setCaptureUi(true, 'Capturing your audio locally for the spectrum. Nothing is uploaded or recorded.');
      stream.getAudioTracks().forEach((track) => {
        track.addEventListener('ended', () => stopCapture(), { once: true });
      });
      captureLoop();
    }

    if (captureBtn) {
      captureBtn.addEventListener('click', () => {
        if (analyser) stopCapture();
        else startCapture();
      });
    }
  }

  // --- Accent color picker (Figma-style SV square + hue slider + hex) ---
  const themeSv = document.getElementById('theme-sv');
  const themeSvThumb = document.getElementById('theme-sv-thumb');
  const themeHue = document.getElementById('theme-hue');
  const themeHex = document.getElementById('theme-hex');
  const themeSwatches = Array.from(document.querySelectorAll('.theme-swatch'));

  function hslToRgb(h, s, l) {
    const sn = s / 100;
    const ln = l / 100;
    const c = (1 - Math.abs(2 * ln - 1)) * sn;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = ln - c / 2;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function rgbToHex(rgb) {
    return rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function hexToHsl(hex) {
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    let h = 0;
    let s = 0;
    if (d > 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
  }

  const themeState = { h: 45, s: 85, l: 69 };
  try {
    const saved = JSON.parse(window.localStorage.getItem('notchlyrics-accent') || 'null');
    if (saved && Number.isFinite(saved.h) && Number.isFinite(saved.s) && Number.isFinite(saved.l)) {
      themeState.h = ((Math.round(saved.h) % 360) + 360) % 360;
      themeState.s = Math.min(100, Math.max(0, Math.round(saved.s)));
      themeState.l = Math.min(95, Math.max(8, Math.round(saved.l)));
    }
  } catch (_) {}

  function applyTheme(save = true) {
    const { h, s, l } = themeState;
    const rgb = hslToRgb(h, s, l);
    const softL = Math.min(94, l + 9);
    const strongL = Math.max(30, l - 17);
    const strongRgb = hslToRgb(h, Math.min(100, s + 4), strongL);
    accentRgb = rgb;
    accentStrongRgb = strongRgb;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--accent-gold', `hsl(${h} ${s}% ${l}%)`);
    rootStyle.setProperty('--accent-gold-soft', `hsl(${h} ${s}% ${softL}%)`);
    rootStyle.setProperty('--accent-gold-strong', `hsl(${h} ${Math.min(100, s + 4)}% ${strongL}%)`);
    rootStyle.setProperty('--accent-rgb', `${rgb[0]} ${rgb[1]} ${rgb[2]}`);
    rootStyle.setProperty('--accent-soft-rgb', hslToRgb(h, s, softL).join(' '));
    rootStyle.setProperty('--accent-strong-rgb', `${strongRgb[0]} ${strongRgb[1]} ${strongRgb[2]}`);
    rootStyle.setProperty('--accent-backing', `hsl(${(h + 10) % 360} ${s}% ${Math.max(35, l - 6)}%)`);
    rootStyle.setProperty('--ink-on-gold', l >= 52 ? '#09090b' : '#f6f6f8');
    rootStyle.setProperty('--sv-hue', `hsl(${h} 100% 50%)`);
    if (themeHue) themeHue.value = String(h);
    if (themeHex && document.activeElement !== themeHex) themeHex.value = rgbToHex(rgb);
    if (themeSvThumb) {
      themeSvThumb.style.left = `${s}%`;
      themeSvThumb.style.top = `${100 - l}%`;
      themeSvThumb.style.background = `hsl(${h} ${s}% ${l}%)`;
    }
    if (themeSv) themeSv.setAttribute('aria-valuetext', `Hue ${h}, saturation ${s}%, brightness ${l}%`);
    themeSwatches.forEach((btn) => {
      const active = Number(btn.dataset.h) === h && Number(btn.dataset.s) === s && Number(btn.dataset.l) === l;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (save) {
      try {
        window.localStorage.setItem('notchlyrics-accent', JSON.stringify(themeState));
      } catch (_) {}
    }
  }

  if (themeSv) {
    let svDragging = false;
    const setFromSvEvent = (event) => {
      const rect = themeSv.getBoundingClientRect();
      themeState.s = Math.min(100, Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * 100)));
      themeState.l = Math.min(100, Math.max(0, Math.round((1 - (event.clientY - rect.top) / rect.height) * 100)));
      applyTheme();
    };
    themeSv.addEventListener('pointerdown', (event) => {
      svDragging = true;
      themeSv.setPointerCapture(event.pointerId);
      setFromSvEvent(event);
    });
    themeSv.addEventListener('pointermove', (event) => {
      if (svDragging) setFromSvEvent(event);
    });
    themeSv.addEventListener('pointerup', () => {
      svDragging = false;
    });
    themeSv.addEventListener('pointercancel', () => {
      svDragging = false;
    });
    themeSv.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 10 : 2;
      let handled = true;
      if (event.key === 'ArrowLeft') themeState.s = Math.max(0, themeState.s - step);
      else if (event.key === 'ArrowRight') themeState.s = Math.min(100, themeState.s + step);
      else if (event.key === 'ArrowUp') themeState.l = Math.min(100, themeState.l + step);
      else if (event.key === 'ArrowDown') themeState.l = Math.max(0, themeState.l - step);
      else handled = false;
      if (handled) {
        event.preventDefault();
        applyTheme();
      }
    });
  }

  if (themeHue) {
    themeHue.addEventListener('input', () => {
      themeState.h = Number(themeHue.value) % 360;
      applyTheme();
    });
  }

  if (themeHex) {
    themeHex.addEventListener('change', () => {
      const clean = themeHex.value.trim().replace(/^#/, '');
      if (/^[0-9a-fA-F]{6}$/.test(clean)) {
        Object.assign(themeState, hexToHsl(clean));
        applyTheme();
      } else {
        themeHex.value = rgbToHex(hslToRgb(themeState.h, themeState.s, themeState.l));
      }
    });
  }

  themeSwatches.forEach((btn) => {
    btn.addEventListener('click', () => {
      themeState.h = Number(btn.dataset.h) % 360;
      themeState.s = Number(btn.dataset.s);
      themeState.l = Number(btn.dataset.l);
      applyTheme();
    });
  });

  applyTheme(false);

  // Initialize state cleanly
  updateDownloadPanel(selectedOS);
  activateTab(PLATFORM_INFO[selectedOS].tabId, false);
  renderDemoFrame();
  syncPlayButtons();
  hydrateLatestRelease();
})();
