(() => {
  const state = {
    route: 'home',
    user: null,
    users: [],
    posts: [],
    stories: [],
    rooms: [],
    circles: [],
    notifications: [],
    mood: 'All',
    search: '',
    searchResults: { users: [], posts: [], circles: [] },
    searchLoading: false,
    viewingProfile: null,
    viewingProfilePosts: [],
    viewingProfileFollowerUsers: [],
    viewingProfileFollowingUsers: [],
    viewingProfileFollowing: false,
    viewingProfileRequested: false,
    viewingProfileCanView: true,
    viewingProfileLoading: false,
    followModal: null,
    activeRoomId: null,
    activeRoomAccess: { isHost: false, canControlMusic: true, isJoined: false },
    activeCircleId: null,
    savedPosts: [],
    savedLoading: false,
    deletingRoomId: null,
    deletingPostId: null,
    deletingStoryId: null,
    accountActionError: '',
    activePeerId: null,
    dmThreads: [],
    dmMessages: [],
    dmSearch: '',
    mutedDmPeers: (() => { try { return JSON.parse(localStorage.getItem('baithak_muted_dms') || '[]') || []; } catch (_) { return []; } })(),
    dmLastSeenIds: (() => { try { return JSON.parse(localStorage.getItem('baithak_dm_seen') || '{}') || {}; } catch (_) { return {}; } })(),
    forwardingMessage: null,
    activeMsgMenuId: null,
    lang: localStorage.getItem('baithak_lang') || 'en',
    theme: localStorage.getItem('baithak_theme') || 'light',
    nowPlaying: null,
    nowPlayingRoomTitle: '',
    nowPlayingPostId: null,
    postAudioMuted: false,
    isPlaying: false,
    autoplayBlocked: false,
    loopAudio: true,
    modal: null,
    viewingStoryId: null,
    showStoryViewers: false,
    selectedTrack: null,
    selectedPhotoName: '',
    selectedPhotoPreviewUrl: '',
    postCrop: null,
    avatarCrop: null,
    spotifyResults: [],
    spotifyQuery: '',
    spotifyLoading: false,
    spotifyError: '',
    loggedOut: false,
    authTab: 'login',
    authError: '',
    authSuccess: '',
    pendingEmail: '',
    pendingDelivery: '',
    forgotEmail: '',
    forgotDelivery: '',
    emailChangePending: '',
    emailChangeDelivery: '',
    emailChangeError: '',
    csrfToken: '',
    spotifyAuth: { connected: false, isPremium: false, product: '', displayName: '', redirectUri: '' },
    expandedComments: new Set()
  };

  let spotifyAbort = null;
  let pendingDeepLink = null;
  const VERIFIED_HANDLES = new Set(['ijtaba', 'humaira', 'x1hzz', 'arhm']);

  function isVerifiedEntity(obj) {
    if (!obj || obj.anonymous) return false;
    if (obj.verified) return true;
    const h = String(obj.handle || obj.authorHandle || '').trim().replace(/^@+/, '').toLowerCase();
    return VERIFIED_HANDLES.has(h);
  }

  function blueTickHtml(size = 15) {
    return `<svg class="verified-blue-tick" viewBox="0 0 24 24" width="${size}" height="${size}" aria-label="Verified" title="Verified account" style="display:inline-block;vertical-align:-2px;flex:0 0 auto"><circle cx="12" cy="12" r="10" fill="#1D9BF0"/><path d="M8.5 12.3l2.3 2.3 4.8-5" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  async function copyShareLink(url, label = 'Link') {
    const shareUrl = String(url || window.location.origin);
    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch (_) {}
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, shareUrl.length);
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {}
    }
    if (copied) {
      toast(`${label} copied! Send it to anyone.`);
    } else {
      window.prompt('Copy this link:', shareUrl);
    }
  }
  let spotifyDebounce = null;
  let currentPlayerTrackKey = '';
  let roomPollTimer = null;
  let roomCountdownTimer = null;
  let dmPollTimer = null;
  let feedPollTimer = null;
  let isPollingFeed = false;
  let lastFeedSig = '';
  const inFlightActions = new Set();
  let isSyncingRoomAudio = false;
  let shellBuilt = false;
  let shellLang = '';
  let shellTheme = '';
  let shellLoggedOut = null;
  let lastRenderedRoute = '';
  let lastRoomSignature = '';
  let lastRoomMessagesSig = '';
  let lastDmSignature = '';
  let lastNotifSig = '';
  let lastRoomCount = -1;
  let lastDmBadgeSig = '';
  let dmBannerTimer = null;
  const lastBannerMsgIds = new Map();

  // Player engine state ('spotify_sdk' | 'youtube' | 'audio' | '')
  let activeEngine = '';
  let ytPlayer = null;
  let ytReady = false;
  let ytPendingConfig = null;
  let ytCandidateIndex = 0;
  let ytKnownDuration = 0;
  let spotifyPlayer = null;
  let spotifyDeviceId = '';
  let spotifySdkReady = false;
  let spotifySdkInitPromise = null;
  let sdkLastError = '';
  let sdkLastPosMs = 0;
  let sdkLastUpdateTs = 0;
  let sdkDurationMs = 0;
  let progressTickTimer = null;
  let clipBoundaryCooldownUntil = 0;
  let playerMinimized = false;
  let postMusicObserver = null;
  let isSubmittingAction = false;

  const spotifyCache = new Map();
  const trackMediaCache = new Map();

  function applyTheme(theme) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    localStorage.setItem('baithak_theme', state.theme);
    const fav = document.getElementById('themeFavicon');
    if (fav) {
      fav.setAttribute('href', state.theme === 'dark' ? '/assets/img/logo-dark.svg' : '/assets/img/logo-light.svg');
    }
  }

  applyTheme(state.theme);

  async function api(url, opts = {}) {
    const isForm = opts.body instanceof FormData;
    const headers = isForm ? {} : { 'Content-Type': 'application/json' };
    if (state.csrfToken) {
      headers['X-CSRF-Token'] = state.csrfToken;
    }
    const res = await fetch(url, {
      ...opts,
      headers: { ...headers, ...(opts.headers || {}) },
      body: isForm ? opts.body : (opts.body ? JSON.stringify(opts.body) : undefined)
    });
    const data = await res.json();
    if (data && data.csrfToken) {
      state.csrfToken = data.csrfToken;
    }
    if (res.status === 401 && data && data.loggedOut) {
      state.loggedOut = true;
      state.user = null;
      stopAllPollers();
      render();
    }
    return data;
  }

  function toast(msg) {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    const u = String(url ?? '').trim();
    if (!u) return '';
    if (u.startsWith('/uploads/')) return u;
    if (/^https?:\/\//i.test(u)) return u;
    return '';
  }

  const I18N = {
    ur: {
      brand_sub: 'ایک بیٹھک، ایک محفل',
      nav_home: 'ہوم فیڈ',
      nav_rooms: 'لائیو بیٹھک رومز',
      nav_messages: 'پیغامات',
      nav_circles: 'سرکلز',
      nav_bookmarks: 'محفوظ پوسٹس',
      nav_notifications: 'اطلاعات',
      nav_profile: 'پروفائل اور سیٹنگز',
      mob_feed: 'فیڈ',
      mob_rooms: 'رومز',
      mob_dms: 'پیغامات',
      mob_circles: 'سرکلز',
      mob_settings: 'سیٹنگز',
      search_placeholder: 'لوگ، پوسٹس، #ٹیگز تلاش کریں…',
      welcome_back: 'خوش آمدید،',
      welcome_copy: 'خیالات بانٹیں، گانے لگائیں، یا لائیو بیٹھک روم میں شامل ہوں۔',
      new_post: 'نئی پوسٹ',
      add_story: 'اسٹوری لگائیں',
      qc_prompt: 'آج دل میں کیا ہے؟ کوئی شعر، موڈ یا گانا شیئر کریں…',
      attach_music: 'گانا لگائیں',
      upload_photo: 'تصویر لگائیں',
      post_btn: 'پوسٹ کریں',
      live_rooms: 'لائیو بیٹھک رومز',
      your_circles: 'آپ کے سرکلز',
      all: 'سب',
      explore: 'مزید',
      join: 'شامل ہوں',
      open: 'کھولیں',
      joined: 'شامل ہیں',
      start_room: '+ نیا بیٹھک روم شروع کریں',
      reply_placeholder: 'اپنی رائے لکھیں…',
      send: 'بھیجیں',
      messages: 'پیغامات',
      your_messages: 'آپ کے پیغامات',
      new_message: 'نیا پیغام',
      search_dms: 'چیٹ یا لوگوں کو تلاش کریں…',
      circles_title: 'بیٹھک سرکلز',
      new_circle: '+ نیا سرکل',
      bookmarks_title: 'محفوظ پوسٹس (بک مارکس)',
      bookmarks_empty: 'ابھی کوئی پوسٹ محفوظ نہیں ہے۔ کسی بھی پوسٹ پر 🔖 دبائیں۔',
      notifications: 'اطلاعات',
      mark_read: 'سب پڑھا ہوا نشان لگائیں',
      profile_settings: 'پروفائل اور سیٹنگز',
      save_profile: 'پروفائل محفوظ کریں',
      preferences: 'ترجیحات',
      your_posts: 'آپ کی پوسٹس',
      log_out: 'لاگ آؤٹ',
      baithak_rooms: 'بیٹھک رومز',
      new_room: '+ نیا روم',
      leave_room: 'روم چھوڑیں',
      join_room: 'روم جوائن کریں',
      requested: 'درخواست بھیجی گئی ⏳',
      delete_room: 'روم ختم کریں',
      mood_All: 'سب',
      mood_Chill: 'پرسکون',
      mood_Curious: 'متجسس',
      mood_Focus: 'توجہ',
      mood_NeedAdvice: 'مشورہ چاہیے'
    }
  };

  function t(key, fallback) {
    if (state.lang === 'ur' && I18N.ur[key]) return I18N.ur[key];
    return fallback;
  }

  function maskEmail(email) {
    const s = String(email || '').trim();
    const parts = s.split('@');
    if (parts.length !== 2) return 'Hidden';
    const local = parts[0];
    const shown = local.length <= 2 ? local[0] || '*' : local.slice(0, 2);
    return `${shown}***@${parts[1]}`;
  }

  function formatCountdown(expiresAtMs) {
    if (!expiresAtMs || Number(expiresAtMs) <= 0) return '';
    const diffSec = Math.max(0, Math.floor((Number(expiresAtMs) - Date.now()) / 1000));
    if (diffSec <= 0) return '0:00';
    const h = Math.floor(diffSec / 3600);
    const m = Math.floor((diffSec % 3600) / 60);
    const s = diffSec % 60;
    if (h > 0) return `${h}h ${m}m left`;
    return `${m}:${s < 10 ? '0' : ''}${s} left`;
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  function formatLocalTime(iso, fallback = '') {
    if (!iso) return fallback || '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return fallback || '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function formatLocalThreadTime(iso, fallback = '') {
    if (!iso) return fallback || '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return fallback || '';
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear()
      && d.getMonth() === now.getMonth()
      && d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function formatMessageDateTime(iso, fallback = '') {
    if (!iso) return fallback || '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return fallback || '';
    const timePart = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((startToday - startMsg) / 86400000);
    if (diffDays === 0) return timePart;
    if (diffDays === 1) return `Yesterday, ${timePart}`;
    const sameYear = d.getFullYear() === now.getFullYear();
    const datePart = d.toLocaleDateString([], sameYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' });
    return `${datePart}, ${timePart}`;
  }

  function formatMessageDayLabel(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((startToday - startMsg) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString([], sameYear
      ? { weekday: 'short', month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function extractSpotifyTrackId(track) {
    if (!track) return '';
    if (track.id && !String(track.id).startsWith('demo_')) {
      return String(track.id);
    }
    if (track.uri && String(track.uri).startsWith('spotify:track:')) {
      return String(track.uri).replace('spotify:track:', '');
    }
    if (track.spotifyUrl) {
      const m = String(track.spotifyUrl).match(/\/track\/([a-zA-Z0-9]+)/);
      if (m) return m[1];
    }
    return '';
  }

  function getTrackDurationSec(track) {
    if (!track) return 180;
    if (track.durationMs && Number(track.durationMs) > 0) {
      return Math.max(10, Math.round(Number(track.durationMs) / 1000));
    }
    if (track.youtubeDurationSec && Number(track.youtubeDurationSec) > 0) {
      return Math.max(10, Math.round(Number(track.youtubeDurationSec)));
    }
    return track.youtubeId ? 210 : 30;
  }

  async function resolveTrackMedia(track) {
    if (!track) return { previewUrl: '', youtubeId: '', youtubeCandidates: [], youtubeDurationSec: 0 };
    const key = ((track.title || '') + '|' + (track.artist || '')).toLowerCase().trim();
    if (!key) {
      return {
        previewUrl: safeUrl(track.previewUrl),
        youtubeId: track.youtubeId || '',
        youtubeCandidates: Array.isArray(track.youtubeCandidates) ? track.youtubeCandidates : [],
        youtubeDurationSec: Number(track.youtubeDurationSec || 0)
      };
    }

    if (track.youtubeId && Array.isArray(track.youtubeCandidates) && track.youtubeCandidates.length) {
      const existing = {
        previewUrl: safeUrl(track.previewUrl),
        youtubeId: track.youtubeId,
        youtubeCandidates: track.youtubeCandidates,
        youtubeDurationSec: Number(track.youtubeDurationSec || 0)
      };
      trackMediaCache.set(key, existing);
      return existing;
    }

    if (trackMediaCache.has(key)) {
      return trackMediaCache.get(key);
    }

    try {
      const params = new URLSearchParams({
        title: track.title || '',
        artist: track.artist || '',
        full: '1'
      });
      const res = await api('/api/music/preview.php?' + params.toString());
      const info = {
        previewUrl: (res.ok && res.previewUrl) ? safeUrl(res.previewUrl) : safeUrl(track.previewUrl),
        youtubeId: (res.ok && res.youtubeId) ? String(res.youtubeId) : (track.youtubeId || ''),
        youtubeCandidates: (res.ok && Array.isArray(res.youtubeCandidates)) ? res.youtubeCandidates : (track.youtubeCandidates || []),
        youtubeDurationSec: (res.ok && res.youtubeDurationSec) ? Number(res.youtubeDurationSec) : 0
      };
      if (info.previewUrl || info.youtubeId) {
        trackMediaCache.set(key, info);
      }
      return info;
    } catch (_) {
      return { previewUrl: safeUrl(track.previewUrl), youtubeId: track.youtubeId || '', youtubeCandidates: track.youtubeCandidates || [], youtubeDurationSec: 0 };
    }
  }

  // ==================== FULL-SONG + CLIP AUDIO ENGINE ====================

  function stopProgressTicker() {
    if (progressTickTimer) {
      clearInterval(progressTickTimer);
      progressTickTimer = null;
    }
  }

  function getActivePositionSec() {
    if (activeEngine === 'spotify_sdk') {
      if (state.isPlaying && sdkLastUpdateTs > 0) {
        return Math.max(0, (sdkLastPosMs + (Date.now() - sdkLastUpdateTs)) / 1000);
      }
      return Math.max(0, sdkLastPosMs / 1000);
    }
    if (activeEngine === 'youtube' && ytPlayer && ytReady && typeof ytPlayer.getCurrentTime === 'function') {
      try { return Number(ytPlayer.getCurrentTime() || 0); } catch (_) { return 0; }
    }
    const audio = document.getElementById('spotifyAudioPlayer');
    return audio ? Number(audio.currentTime || 0) : 0;
  }

  function getActiveDurationSec() {
    const t = state.nowPlaying;
    if (activeEngine === 'spotify_sdk') {
      if (sdkDurationMs > 0) return sdkDurationMs / 1000;
      return getTrackDurationSec(t);
    }
    if (activeEngine === 'youtube') {
      if (ytPlayer && ytReady && typeof ytPlayer.getDuration === 'function') {
        try {
          const d = Number(ytPlayer.getDuration() || 0);
          if (d > 0) { ytKnownDuration = d; return d; }
        } catch (_) {}
      }
      if (ytKnownDuration > 0) return ytKnownDuration;
      return getTrackDurationSec(t);
    }
    const audio = document.getElementById('spotifyAudioPlayer');
    if (audio && audio.duration > 0) return audio.duration;
    return 30;
  }

  function seekActivePlayer(sec) {
    const target = Math.max(0, Number(sec || 0));
    if (activeEngine === 'spotify_sdk' && spotifyPlayer && spotifySdkReady) {
      sdkLastPosMs = Math.floor(target * 1000);
      sdkLastUpdateTs = Date.now();
      spotifyPlayer.seek(sdkLastPosMs).catch(() => {});
      return;
    }
    if (activeEngine === 'youtube' && ytPlayer && ytReady && typeof ytPlayer.seekTo === 'function') {
      try { ytPlayer.seekTo(target, true); } catch (_) {}
      return;
    }
    const audio = document.getElementById('spotifyAudioPlayer');
    if (audio && audio.src) {
      try { audio.currentTime = target; } catch (_) {}
    }
  }

  function pauseActivePlayer() {
    if (activeEngine === 'spotify_sdk' && spotifyPlayer && spotifySdkReady) {
      spotifyPlayer.pause().catch(() => {});
    }
    if (activeEngine === 'youtube' && ytPlayer && ytReady && typeof ytPlayer.pauseVideo === 'function') {
      try { ytPlayer.pauseVideo(); } catch (_) {}
    }
    const audio = document.getElementById('spotifyAudioPlayer');
    if (audio && !audio.paused) {
      audio.pause();
    }
    state.isPlaying = false;
    updateGlobalPlayerButtons();
  }

  function resumeActivePlayer() {
    state.autoplayBlocked = false;
    if (activeEngine === 'spotify_sdk' && spotifyPlayer && spotifySdkReady) {
      if (typeof spotifyPlayer.activateElement === 'function') {
        try { spotifyPlayer.activateElement(); } catch (_) {}
      }
      const uri = state.nowPlaying ? ('spotify:track:' + extractSpotifyTrackId(state.nowPlaying)) : '';
      if (sdkDurationMs === 0 && uri) {
        playViaSpotifySdk(uri, sdkLastPosMs, true);
        return;
      }
      spotifyPlayer.resume().then(() => {
        state.isPlaying = true;
        sdkLastUpdateTs = Date.now();
        updateGlobalPlayerButtons();
      }).catch(() => {
        if (uri) playViaSpotifySdk(uri, sdkLastPosMs, true);
      });
      return;
    }
    if (activeEngine === 'youtube' && ytPlayer && ytReady && typeof ytPlayer.playVideo === 'function') {
      try {
        ytPlayer.unMute?.();
        ytPlayer.playVideo();
        state.isPlaying = true;
        updateGlobalPlayerButtons();
      } catch (_) {}
      return;
    }
    const audio = document.getElementById('spotifyAudioPlayer');
    if (audio && audio.src) {
      audio.play().then(() => {
        state.isPlaying = true;
        state.autoplayBlocked = false;
        updateGlobalPlayerButtons();
      }).catch(() => {
        state.autoplayBlocked = true;
        updateGlobalPlayerButtons();
      });
    }
  }

  function startProgressTicker() {
    stopProgressTicker();
    progressTickTimer = setInterval(() => {
      if (!state.nowPlaying) return;
      const t = state.nowPlaying;
      const isRoomTrack = !!state.nowPlayingRoomTitle;
      const clipStart = (!isRoomTrack && t.startSec != null) ? Number(t.startSec) : 0;
      const clipEnd = (!isRoomTrack && t.endSec != null && Number(t.endSec) > clipStart) ? Number(t.endSec) : 0;

      const curSec = getActivePositionSec();
      const totalDur = getActiveDurationSec();

      if (clipEnd > clipStart && curSec >= clipEnd && state.isPlaying && Date.now() >= clipBoundaryCooldownUntil) {
        clipBoundaryCooldownUntil = Date.now() + 850;
        if (state.loopAudio && !isRoomTrack) {
          seekActivePlayer(clipStart);
        } else {
          pauseActivePlayer();
          seekActivePlayer(clipStart);
        }
      }

      const fill = document.getElementById('playerProgressFill');
      const curEl = document.getElementById('playerCurTime');
      const durEl = document.getElementById('playerDurTime');

      if (clipEnd > clipStart) {
        const span = Math.max(1, clipEnd - clipStart);
        const rel = Math.max(0, Math.min(span, curSec - clipStart));
        if (fill) fill.style.width = Math.min(100, (rel / span) * 100) + '%';
        if (curEl) curEl.textContent = formatSec(curSec);
        if (durEl) durEl.textContent = formatSec(clipEnd);
      } else {
        if (fill && totalDur > 0) fill.style.width = Math.min(100, (curSec / totalDur) * 100) + '%';
        if (curEl) curEl.textContent = formatSec(curSec);
        if (durEl && totalDur > 0) durEl.textContent = formatSec(totalDur);
      }
    }, 250);
  }

  function destroyYtPlayer() {
    if (ytPlayer) {
      try { ytPlayer.destroy(); } catch (_) {}
      ytPlayer = null;
    }
    ytReady = false;
    ytKnownDuration = 0;
  }

  function handleYouTubeError() {
    const t = state.nowPlaying;
    if (!t) return;
    const candidates = Array.isArray(t.youtubeCandidates) ? t.youtubeCandidates : [];
    if (ytCandidateIndex + 1 < candidates.length) {
      ytCandidateIndex++;
      const nextId = candidates[ytCandidateIndex];
      t.youtubeId = nextId;
      if (ytPlayer && ytReady && typeof ytPlayer.loadVideoById === 'function') {
        ytPlayer.loadVideoById({ videoId: nextId, startSeconds: Math.floor(ytPendingConfig?.seekSec || 0) });
        return;
      }
    }
    // Fall back to audio preview if all YouTube embed candidates fail
    if (t.previewUrl) {
      destroyYtPlayer();
      activeEngine = 'audio';
      playAudioElement(t, ytPendingConfig || {});
    } else {
      toast('Could not play this track stream.');
      state.isPlaying = false;
      updateGlobalPlayerButtons();
    }
  }

  function mountOrUpdateYtPlayer(videoId, startSec, shouldPlay) {
    ytPendingConfig = { videoId, seekSec: startSec, shouldPlay };
    if (ytPlayer && ytReady && typeof ytPlayer.loadVideoById === 'function') {
      const curData = typeof ytPlayer.getVideoData === 'function' ? ytPlayer.getVideoData() : null;
      const curVid = curData && curData.video_id ? curData.video_id : '';
      if (curVid !== videoId) {
        ytKnownDuration = 0;
        if (shouldPlay) {
          ytPlayer.loadVideoById({ videoId, startSeconds: Math.floor(startSec) });
        } else {
          ytPlayer.cueVideoById({ videoId, startSeconds: Math.floor(startSec) });
        }
      } else {
        if (Math.abs(getActivePositionSec() - startSec) > 2.2) {
          ytPlayer.seekTo(startSec, true);
        }
        if (shouldPlay) ytPlayer.playVideo();
        else ytPlayer.pauseVideo();
      }
      state.isPlaying = shouldPlay;
      updateGlobalPlayerButtons();
      startProgressTicker();
      return;
    }

    const host = document.getElementById('ytPlayerMount');
    if (!host) return;

    const tryInit = () => {
      if (!document.getElementById('ytPlayerMount')) return;
      if (!window.YT || !window.YT.Player) {
        const prevReady = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
          if (typeof prevReady === 'function') prevReady();
          tryInit();
        };
        setTimeout(tryInit, 200);
        return;
      }
      destroyYtPlayer();
      ytPlayer = new window.YT.Player('ytPlayerMount', {
        height: '185',
        width: '100%',
        videoId: ytPendingConfig.videoId,
        playerVars: {
          autoplay: ytPendingConfig.shouldPlay ? 1 : 0,
          controls: 1,
          disablekb: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          start: Math.floor(ytPendingConfig.seekSec || 0),
          origin: window.location.origin
        },
        events: {
          onReady: (ev) => {
            ytReady = true;
            try {
              const d = Number(ev.target.getDuration() || 0);
              if (d > 0) ytKnownDuration = d;
              if (ytPendingConfig && ytPendingConfig.seekSec > 0) {
                ev.target.seekTo(ytPendingConfig.seekSec, true);
              }
              if (ytPendingConfig && ytPendingConfig.shouldPlay) {
                ev.target.playVideo();
                state.isPlaying = true;
              } else {
                ev.target.pauseVideo();
                state.isPlaying = false;
              }
              if (state.nowPlayingPostId && !state.nowPlayingRoomTitle) {
                if (state.postAudioMuted) ev.target.mute();
                else ev.target.unMute();
              } else {
                ev.target.unMute();
              }
            } catch (_) {}
            updateGlobalPlayerButtons();
            startProgressTicker();
          },
          onStateChange: (ev) => {
            const PS = window.YT ? window.YT.PlayerState : null;
            if (!PS) return;
            if (ev.data === PS.PLAYING) {
              state.isPlaying = true;
              state.autoplayBlocked = false;
              try {
                const d = Number(ev.target.getDuration() || 0);
                if (d > 0) ytKnownDuration = d;
              } catch (_) {}
              updateGlobalPlayerButtons();
            } else if (ev.data === PS.PAUSED) {
              state.isPlaying = false;
              updateGlobalPlayerButtons();
            } else if (ev.data === PS.ENDED) {
              const isRoom = !!state.nowPlayingRoomTitle;
              if (state.loopAudio && !isRoom) {
                ev.target.seekTo(0, true);
                ev.target.playVideo();
              } else {
                state.isPlaying = false;
                updateGlobalPlayerButtons();
              }
            } else if (ev.data === PS.UNSTARTED && ytPendingConfig && ytPendingConfig.shouldPlay) {
              setTimeout(() => {
                if (ytPlayer && typeof ytPlayer.getPlayerState === 'function') {
                  const s = ytPlayer.getPlayerState();
                  if (s === -1 || s === 5) {
                    state.autoplayBlocked = true;
                    updateGlobalPlayerButtons();
                  }
                }
              }, 1400);
            }
          },
          onError: () => {
            handleYouTubeError();
          }
        }
      });
    };
    tryInit();
  }

  function playAudioElement(target, opts = {}) {
    const audio = document.getElementById('spotifyAudioPlayer');
    if (!audio || !target.previewUrl) return false;
    const isRoom = !!opts.roomTitle;
    const clipStart = (!isRoom && target.startSec != null) ? Number(target.startSec) : 0;
    const seekSec = opts.seekSec != null ? Number(opts.seekSec) : clipStart;
    const shouldPlay = opts.shouldPlay !== false;

    const sameSrc = audio.src === target.previewUrl;
    if (!sameSrc) {
      audio.src = target.previewUrl;
    }
    audio.loop = state.loopAudio && !isRoom && target.endSec == null;
    audio.muted = !isRoom && !!state.nowPlayingPostId && !!state.postAudioMuted;
    if (Math.abs((audio.currentTime || 0) - seekSec) > 1.8) {
      try { audio.currentTime = seekSec; } catch (_) {}
    }
    startProgressTicker();
    if (shouldPlay) {
      audio.play().then(() => {
        state.isPlaying = true;
        state.autoplayBlocked = false;
        updateGlobalPlayerButtons();
        updatePostMuteButtons();
      }).catch(() => {
        if (!isRoom && state.nowPlayingPostId && !audio.muted) {
          audio.muted = true;
          state.postAudioMuted = true;
          audio.play().then(() => {
            state.isPlaying = true;
            state.autoplayBlocked = false;
            updateGlobalPlayerButtons();
            updatePostMuteButtons();
          }).catch(() => {
            state.isPlaying = false;
            state.autoplayBlocked = true;
            updateGlobalPlayerButtons();
            updatePostMuteButtons();
          });
          return;
        }
        state.isPlaying = false;
        state.autoplayBlocked = true;
        updateGlobalPlayerButtons();
        updatePostMuteButtons();
      });
    } else {
      audio.pause();
      state.isPlaying = false;
      updateGlobalPlayerButtons();
    }
    return true;
  }

  async function fetchSpotifyOAuthToken() {
    const res = await api('/api/spotify/token.php');
    if (res && res.ok) {
      state.spotifyAuth = {
        connected: !!res.connected,
        isPremium: !!res.isPremium,
        product: res.product || '',
        displayName: res.displayName || '',
        redirectUri: res.redirectUri || ''
      };
      return res.accessToken || '';
    }
    return '';
  }

  function ensureSpotifySdkReady() {
    if (spotifySdkReady && spotifyDeviceId && spotifyPlayer) {
      return Promise.resolve(true);
    }
    if (spotifySdkInitPromise) return spotifySdkInitPromise;

    sdkLastError = '';
    if (spotifyPlayer && (!spotifySdkReady || !spotifyDeviceId)) {
      try { spotifyPlayer.disconnect(); } catch (_) {}
      spotifyPlayer = null;
      spotifyDeviceId = '';
      spotifySdkReady = false;
    }

    spotifySdkInitPromise = new Promise((resolve) => {
      let settled = false;
      let created = false;
      let pollTimer = null;
      let timeoutTimer = null;

      const finish = (ok, errMsg = '') => {
        if (settled) return;
        settled = true;
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
        if (!ok && errMsg && !sdkLastError) sdkLastError = errMsg;
        resolve(ok);
      };

      const startSdk = () => {
        if (settled || created) return;
        if (!window.Spotify || !window.Spotify.Player) return;
        created = true;
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }

        try {
          spotifyPlayer = new window.Spotify.Player({
            name: 'Baithak Web Player',
            getOAuthToken: async (cb) => {
              const tok = await fetchSpotifyOAuthToken();
              cb(tok || '');
            },
            volume: 0.85,
            enableMediaSession: true
          });
        } catch (err) {
          finish(false, (err && err.message) ? err.message : 'Spotify SDK constructor failed');
          return;
        }

        spotifyPlayer.addListener('ready', ({ device_id }) => {
          spotifyDeviceId = device_id;
          spotifySdkReady = true;
          sdkLastError = '';
          finish(true);
        });
        spotifyPlayer.addListener('not_ready', () => {
          spotifySdkReady = false;
        });
        spotifyPlayer.addListener('initialization_error', ({ message }) => {
          spotifySdkReady = false;
          spotifyDeviceId = '';
          finish(false, message ? ('DRM/Browser init error: ' + message) : 'Browser DRM/EME unavailable');
        });
        spotifyPlayer.addListener('authentication_error', ({ message }) => {
          spotifySdkReady = false;
          spotifyDeviceId = '';
          finish(false, message ? ('Auth error: ' + message) : 'Spotify OAuth error');
        });
        spotifyPlayer.addListener('account_error', ({ message }) => {
          state.spotifyAuth.isPremium = false;
          state.spotifyAuth.product = 'free';
          spotifySdkReady = false;
          spotifyDeviceId = '';
          api('/api/spotify/token.php?action=mark_free', { method: 'POST' }).catch(() => {});
          finish(false, message || 'Spotify Premium required for Web Playback SDK');
        });
        spotifyPlayer.addListener('playback_error', ({ message }) => {
          if (message) sdkLastError = message;
        });
        spotifyPlayer.addListener('player_state_changed', (st) => {
          if (!st || activeEngine !== 'spotify_sdk') return;
          state.isPlaying = !st.paused;
          sdkLastPosMs = Number(st.position || 0);
          sdkLastUpdateTs = Date.now();
          sdkDurationMs = Number(st.duration || 0);
          updateGlobalPlayerButtons();
        });
        spotifyPlayer.connect().then((ok) => {
          if (!ok && !spotifySdkReady) {
            finish(false, 'Could not connect Baithak Web Player');
          }
        }).catch((err) => {
          finish(false, (err && err.message) ? err.message : 'SDK connect failed');
        });
      };

      const prevSdkCb = window.onSpotifyWebPlaybackSDKReady;
      window.onSpotifyWebPlaybackSDKReady = () => {
        window.__spotifySdkReady = true;
        if (typeof prevSdkCb === 'function' && prevSdkCb !== window.onSpotifyWebPlaybackSDKReady) {
          try { prevSdkCb(); } catch (_) {}
        }
        startSdk();
      };

      if (!window.Spotify || !window.Spotify.Player) {
        const hasTag = !!document.querySelector('script[src*="sdk.scdn.co/spotify-player.js"]');
        if (!hasTag) {
          const s = document.createElement('script');
          s.src = 'https://sdk.scdn.co/spotify-player.js';
          s.async = true;
          s.onerror = () => finish(false, 'Spotify SDK blocked or unreachable');
          document.head.appendChild(s);
        }
        pollTimer = setInterval(startSdk, 200);
      } else {
        startSdk();
      }

      timeoutTimer = setTimeout(() => {
        if (!spotifySdkReady) {
          const reason = (!window.Spotify || !window.Spotify.Player)
            ? 'Spotify SDK script blocked or failed to load (check Tracking Prevention)'
            : 'Spotify player timed out registering device';
          finish(false, reason);
        }
      }, 10000);
    });

    return spotifySdkInitPromise.finally(() => {
      if (!spotifySdkReady) spotifySdkInitPromise = null;
    });
  }

  async function playViaSpotifySdk(uri, positionMs, shouldPlay) {
    const ready = await ensureSpotifySdkReady();
    if (!ready || !spotifyDeviceId) return false;
    const token = await fetchSpotifyOAuthToken();
    if (!token) {
      sdkLastError = 'Spotify session token missing — reconnect Spotify';
      return false;
    }

    if (typeof spotifyPlayer?.activateElement === 'function') {
      try { spotifyPlayer.activateElement(); } catch (_) {}
    }

    if (!shouldPlay) {
      sdkLastPosMs = positionMs;
      sdkLastUpdateTs = Date.now();
      await fetch('https://api.spotify.com/v1/me/player/pause?device_id=' + encodeURIComponent(spotifyDeviceId), {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + token }
      }).catch(() => {});
      state.isPlaying = false;
      updateGlobalPlayerButtons();
      startProgressTicker();
      return true;
    }

    const attemptPlay = async () => fetch('https://api.spotify.com/v1/me/player/play?device_id=' + encodeURIComponent(spotifyDeviceId), {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        uris: [uri],
        position_ms: Math.max(0, Math.floor(positionMs || 0))
      })
    });

    let res = await attemptPlay();
    const retryWaits = [750, 1100, 1400];
    for (let i = 0; i < retryWaits.length && (res.status === 404 || res.status === 502 || res.status === 503); i++) {
      if (res.status === 404) {
        await fetch('https://api.spotify.com/v1/me/player', {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ device_ids: [spotifyDeviceId], play: false })
        }).catch(() => {});
      }
      await new Promise(r => setTimeout(r, retryWaits[i]));
      res = await attemptPlay();
    }

    if (!res.ok && res.status !== 204) {
      let errData = null;
      try { errData = await res.json(); } catch (_) {}
      const reason = (errData && errData.error && errData.error.reason) ? String(errData.error.reason) : '';
      const msg = (errData && errData.error && errData.error.message) ? String(errData.error.message) : '';
      if (res.status === 403 && (reason === 'PREMIUM_REQUIRED' || msg.toLowerCase().includes('premium'))) {
        state.spotifyAuth.isPremium = false;
        state.spotifyAuth.product = 'free';
        api('/api/spotify/token.php?action=mark_free', { method: 'POST' }).catch(() => {});
        sdkLastError = 'Spotify returned PREMIUM_REQUIRED for this account';
        return false;
      }
      if (res.status === 403 && !msg.toLowerCase().includes('restricted')) {
        state.autoplayBlocked = true;
        updateGlobalPlayerButtons();
        return true;
      }
      sdkLastError = msg ? `Spotify ${res.status}: ${msg}` : `Spotify HTTP ${res.status}`;
      return false;
    }

    sdkLastPosMs = Math.max(0, Math.floor(positionMs || 0));
    sdkLastUpdateTs = Date.now();
    state.isPlaying = true;
    state.autoplayBlocked = false;
    sdkLastError = '';
    updateGlobalPlayerButtons();
    startProgressTicker();
    return true;
  }

  async function playTrack(track, opts = {}) {
    if (!track) return;
    const routeAtStart = state.route;
    if (spotifyPlayer && typeof spotifyPlayer.activateElement === 'function') {
      try { spotifyPlayer.activateElement(); } catch (_) {}
    }
    let target = { ...track };
    const roomTitle = opts.roomTitle || '';
    const isRoom = !!roomTitle;
    const inlinePostId = isRoom ? null : (opts.inlinePostId || null);
    if (isRoom) {
      target.startSec = null;
      target.endSec = null;
    }

    const shouldPlay = opts.shouldPlay !== false;
    const trackId = extractSpotifyTrackId(target);
    const prefSource = target.source || (state.spotifyAuth.isPremium ? 'spotify' : 'youtube');
    const clipStart = (!isRoom && target.startSec != null) ? Number(target.startSec) : 0;
    const seekSec = opts.seekSec !== undefined ? Number(opts.seekSec) : clipStart;

    const audio = document.getElementById('spotifyAudioPlayer');
    const canSpotifySdk = state.spotifyAuth.isPremium && !!trackId && (isRoom ? prefSource !== 'youtube' : prefSource === 'spotify');

    if (canSpotifySdk) {
      destroyYtPlayer();
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      state.nowPlaying = { ...target, source: 'spotify' };
      state.nowPlayingRoomTitle = roomTitle;
      state.nowPlayingPostId = inlinePostId;
      state.autoplayBlocked = false;
      activeEngine = 'spotify_sdk';
      sdkLastPosMs = Math.round(seekSec * 1000);
      sdkLastUpdateTs = Date.now();
      sdkDurationMs = Number(target.durationMs || 0);
      renderGlobalPlayer(true);

      const sdkOk = await playViaSpotifySdk('spotify:track:' + trackId, seekSec * 1000, shouldPlay);
      if (isRoom ? state.route !== 'rooms' : (routeAtStart === 'home' && state.route !== 'home')) {
        stopGlobalPlayer();
        return;
      }
      if (sdkOk) {
        applyAudioMuteState();
        return;
      }

      // If inline post playback is active, fall through to resolve playable audio/YouTube stream instead of opening a pop-up embed
      if (!inlinePostId && target.source === 'spotify') {
        activeEngine = '';
        state.isPlaying = shouldPlay;
        renderGlobalPlayer(true);
        toast(sdkLastError
          ? `Spotify SDK fallback (${sdkLastError}) — using Spotify Embed.`
          : 'Spotify SDK device unavailable — using Spotify Embed.');
        return;
      }
    }

    // For a feed post explicitly shared via Spotify when viewer has no Premium SDK,
    // only use Spotify Embed pop-up if NOT playing inline behind a post
    if (!isRoom && !inlinePostId && prefSource === 'spotify' && trackId && !state.spotifyAuth.isPremium) {
      destroyYtPlayer();
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      state.nowPlaying = { ...target, source: 'spotify' };
      state.nowPlayingRoomTitle = '';
      state.nowPlayingPostId = null;
      activeEngine = '';
      state.isPlaying = shouldPlay;
      renderGlobalPlayer(true);
      return;
    }

    const media = await resolveTrackMedia(target);
    if (isRoom ? state.route !== 'rooms' : (routeAtStart === 'home' && state.route !== 'home')) {
      stopGlobalPlayer();
      return;
    }
    if (media.previewUrl) target.previewUrl = media.previewUrl;
    if (media.youtubeId && !target.youtubeId) target.youtubeId = media.youtubeId;
    if (media.youtubeCandidates && media.youtubeCandidates.length && (!target.youtubeCandidates || !target.youtubeCandidates.length)) {
      target.youtubeCandidates = media.youtubeCandidates;
    }
    if (media.youtubeDurationSec && !target.durationMs) {
      target.durationMs = media.youtubeDurationSec * 1000;
    }

    state.nowPlaying = target;
    state.nowPlayingRoomTitle = roomTitle;
    state.nowPlayingPostId = inlinePostId;
    state.autoplayBlocked = false;
    ytCandidateIndex = 0;

    const useYoutube = !!target.youtubeId;

    if (useYoutube) {
      if (spotifyPlayer && spotifySdkReady) {
        spotifyPlayer.pause().catch(() => {});
      }
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      activeEngine = 'youtube';
      renderGlobalPlayer(true);
      mountOrUpdateYtPlayer(target.youtubeId, seekSec, shouldPlay);
      applyAudioMuteState();
      return;
    }

    destroyYtPlayer();
    if (target.previewUrl) {
      activeEngine = 'audio';
      renderGlobalPlayer(true);
      playAudioElement(target, { roomTitle, seekSec, shouldPlay });
      applyAudioMuteState();
      return;
    }

    activeEngine = '';
    state.isPlaying = !!trackId && shouldPlay;
    renderGlobalPlayer(true);
    updatePostMuteButtons();
    if (!trackId && !inlinePostId) {
      toast('Audio stream unavailable for this track.');
    }
  }

  function toggleAudio() {
    if (activeEngine === 'spotify_sdk' && spotifyPlayer && spotifySdkReady) {
      if (state.isPlaying) pauseActivePlayer();
      else resumeActivePlayer();
      return;
    }
    if (activeEngine === 'youtube' && ytPlayer && ytReady) {
      try {
        const PS = window.YT ? window.YT.PlayerState : null;
        const st = ytPlayer.getPlayerState ? ytPlayer.getPlayerState() : -1;
        if (PS && (st === PS.PLAYING || st === PS.BUFFERING)) {
          pauseActivePlayer();
        } else {
          resumeActivePlayer();
        }
      } catch (_) {}
      return;
    }
    const audio = document.getElementById('spotifyAudioPlayer');
    if (!audio || !audio.src) return;
    if (audio.paused) resumeActivePlayer();
    else pauseActivePlayer();
  }

  // ==================== ROOM & DM POLLERS (NO BLINK) ====================

  function stopRoomPolling() {
    if (roomPollTimer) {
      clearInterval(roomPollTimer);
      roomPollTimer = null;
    }
    if (roomCountdownTimer) {
      clearInterval(roomCountdownTimer);
      roomCountdownTimer = null;
    }
  }

  function stopDmPolling() {
    if (dmPollTimer) {
      clearInterval(dmPollTimer);
      dmPollTimer = null;
    }
  }

  function stopFeedPolling() {
    if (feedPollTimer) {
      clearInterval(feedPollTimer);
      feedPollTimer = null;
    }
  }

  function stopAllPollers() {
    stopRoomPolling();
    stopDmPolling();
    stopFeedPolling();
  }

  function buildFeedSig(posts, stories, notifications) {
    const pSig = (posts || []).map(p => `${p.id}:${(p.likes || []).length}:${(p.comments || []).length}`).join('|');
    const sSig = (stories || []).map(s => `${s.id}:${(s.likes || []).length}:${(s.seenBy || []).length}:${(s.replies || []).length}`).join('|');
    const nSig = `${(notifications || []).length}:${(notifications || []).filter(n => n.unread).length}`;
    return `${pSig}##${sSig}##${nSig}`;
  }

  function isDmMuted(peerId) {
    return Array.isArray(state.mutedDmPeers) && state.mutedDmPeers.includes(peerId);
  }

  function toggleMuteDm(peerId) {
    if (!peerId) return false;
    const list = Array.isArray(state.mutedDmPeers) ? [...state.mutedDmPeers] : [];
    const idx = list.indexOf(peerId);
    const nowMuted = idx < 0;
    if (nowMuted) list.push(peerId);
    else list.splice(idx, 1);
    state.mutedDmPeers = list;
    try { localStorage.setItem('baithak_muted_dms', JSON.stringify(list)); } catch (_) {}
    updateShellChromeInPlace();
    return nowMuted;
  }

  function markDmThreadSeen(peerId, msgId) {
    if (!peerId || !msgId) return;
    if (state.dmLastSeenIds[peerId] === msgId) return;
    state.dmLastSeenIds[peerId] = msgId;
    try { localStorage.setItem('baithak_dm_seen', JSON.stringify(state.dmLastSeenIds)); } catch (_) {}
    updateShellChromeInPlace();
  }

  function isDmThreadUnread(th) {
    if (!th || !th.peerId || !th.lastMsgId || !state.user) return false;
    if (th.lastFromId === state.user.id) return false;
    if (state.route === 'messages' && state.activePeerId === th.peerId) return false;
    return state.dmLastSeenIds[th.peerId] !== th.lastMsgId;
  }

  function getUnreadDmCount() {
    return (state.dmThreads || []).filter(th => !isDmMuted(th.peerId) && isDmThreadUnread(th)).length;
  }

  function dismissDmBanner() {
    if (dmBannerTimer) {
      clearTimeout(dmBannerTimer);
      dmBannerTimer = null;
    }
    const existing = document.querySelector('.dm-banner');
    if (existing) existing.remove();
  }

  function showDmBanner(th) {
    if (!th || !th.peerId) return;
    const peer = state.users.find(u => u.id === th.peerId) || { id: th.peerId, name: 'Baithak Member', color: '#0E8A8C' };
    dismissDmBanner();
    const el = document.createElement('div');
    el.className = 'dm-banner';
    el.setAttribute('data-open-dm-banner', th.peerId);
    el.innerHTML = `
      ${avatarHtml(peer.name, peer.color, 38, resolveAvatar(peer.id, peer.avatar), resolveAvatarRatio(peer.id, peer.avatarRatio))}
      <div class="dm-banner-body">
        <strong>${esc(peer.name)}</strong>
        <span>${esc(th.lastText || 'New message')}</span>
      </div>
      <div class="dm-banner-actions">
        <button type="button" class="btn btn-sm btn-outline" id="muteDmBannerBtn" data-peer-id="${esc(peer.id)}" title="Mute this chat">Mute</button>
        <button type="button" class="icon-btn" id="dismissDmBannerBtn" title="Dismiss">✕</button>
      </div>
    `;
    document.body.appendChild(el);
    dmBannerTimer = setTimeout(() => {
      dismissDmBanner();
    }, 5500);
  }

  function handleIncomingDmThreads(threads) {
    if (!Array.isArray(threads) || !state.user) return;
    const myId = state.user.id;
    threads.forEach(th => {
      const peerId = th.peerId;
      const msgId = th.lastMsgId;
      if (!peerId || !msgId) return;
      const prevBannerId = lastBannerMsgIds.get(peerId);
      if (prevBannerId === undefined) {
        lastBannerMsgIds.set(peerId, msgId);
        return;
      }
      if (msgId !== prevBannerId) {
        lastBannerMsgIds.set(peerId, msgId);
        const isFromOther = th.lastFromId && th.lastFromId !== myId;
        const inSameChat = state.route === 'messages' && state.activePeerId === peerId;
        if (inSameChat) {
          markDmThreadSeen(peerId, msgId);
        } else if (isFromOther && !isDmMuted(peerId)) {
          showDmBanner(th);
        }
      }
    });
    state.dmThreads = threads;
    updateShellChromeInPlace();
  }

  async function pollFeedAndStories() {
    if (isPollingFeed || state.loggedOut) return;
    if (document.visibilityState === 'hidden') return;
    if (state.modal !== null) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && !active.closest('#globalSearchInput')) {
      return;
    }
    isPollingFeed = true;
    try {
      const params = new URLSearchParams();
      params.set('action', 'feed_poll');
      if (state.mood && state.mood !== 'All') params.set('mood', state.mood);
      const data = await api('/api/social.php?' + params.toString());
      if (!data || !data.ok) return;
      const nextPosts = Array.isArray(data.posts) ? data.posts : state.posts;
      const nextStories = Array.isArray(data.stories) ? data.stories : state.stories;
      const nextNotifs = Array.isArray(data.notifications) ? data.notifications : state.notifications;

      if (Array.isArray(data.dmThreads)) {
        handleIncomingDmThreads(data.dmThreads);
      }

      const sig = buildFeedSig(nextPosts, nextStories, nextNotifs);
      if (sig !== lastFeedSig) {
        lastFeedSig = sig;
        if (state.route === 'home') {
          state.posts = nextPosts;
          state.stories = nextStories;
        }
        state.notifications = nextNotifs;
        if (state.route === 'home' && !state.search.trim()) {
          render();
        } else {
          updateShellChromeInPlace();
          if (state.route === 'notifications') render();
        }
      }
    } catch (_) {
      // Ignore transient poll errors
    } finally {
      isPollingFeed = false;
    }
  }

  function startFeedPolling() {
    stopFeedPolling();
    if (state.loggedOut) return;
    lastFeedSig = buildFeedSig(state.posts, state.stories, state.notifications);
    feedPollTimer = setInterval(pollFeedAndStories, 6000);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !state.loggedOut && state.route === 'home') {
      pollFeedAndStories();
    }
  });

  function startRoomPolling() {
    stopRoomPolling();
    if (state.route !== 'rooms' || !state.activeRoomId || state.loggedOut) return;
    roomPollTimer = setInterval(() => {
      if (state.route === 'rooms' && state.activeRoomId && !state.loggedOut) {
        syncRoomState(state.activeRoomId, false);
      } else {
        stopRoomPolling();
      }
    }, 2800);
    roomCountdownTimer = setInterval(() => {
      const badge = document.getElementById('roomCountdownBadge');
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (!badge || !room || !room.expiresAtMs) return;
      const rem = formatCountdown(room.expiresAtMs);
      badge.textContent = '⏱ ' + rem;
      if (Number(room.expiresAtMs) <= Date.now()) {
        syncRoomState(room.id, false);
      }
    }, 1000);
  }

  function startDmPolling() {
    stopDmPolling();
    if (state.route !== 'messages' || state.loggedOut) return;
    dmPollTimer = setInterval(() => {
      if (state.route === 'messages' && !state.loggedOut) {
        if (state.activePeerId) {
          loadMessages(state.activePeerId, { silent: true });
        } else {
          loadDmThreads({ silent: true });
        }
      } else {
        stopDmPolling();
      }
    }, 3000);
  }

  function getRoomSignature(room, access) {
    if (!room) return '';
    const uid = state.user ? state.user.id : '';
    return JSON.stringify({
      id: room.id,
      title: room.title,
      perm: room.musicPermission,
      reqApp: !!room.requireApproval,
      exp: room.expiresAtMs || null,
      mods: room.moderators || [],
      parts: room.participants || [],
      reqs: room.joinRequests || [],
      joined: (room.participants || []).includes(uid),
      trackId: room.nowPlaying ? (room.nowPlaying.id || room.nowPlaying.title) : '',
      playing: room.playback ? !!room.playback.isPlaying : false,
      msgs: (room.messages || []).map(m => m.id),
      host: !!access.isHost,
      ctrl: !!access.canControlMusic,
      sp: `${state.spotifyAuth.connected}:${state.spotifyAuth.isPremium}`,
      rooms: state.rooms.map(r => `${r.id}:${(r.participants || []).length}:${(r.participants || []).includes(uid) ? 1 : 0}`)
    });
  }

  function speakerIconSvg(muted) {
    return muted
      ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
      : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  }

  function updatePostMuteButtons() {
    document.querySelectorAll('[data-toggle-post-mute]').forEach(btn => {
      const pid = btn.getAttribute('data-toggle-post-mute');
      const isActive = state.nowPlayingPostId === pid;
      const muted = isActive ? !!state.postAudioMuted : true;
      btn.innerHTML = speakerIconSvg(muted);
      btn.setAttribute('aria-label', muted ? 'Unmute post music' : 'Mute post music');
      btn.title = muted ? 'Unmute music' : 'Mute music';
    });
  }

  function applyAudioMuteState() {
    const muted = !!(state.nowPlayingPostId && !state.nowPlayingRoomTitle && state.postAudioMuted);
    const audio = document.getElementById('spotifyAudioPlayer');
    if (audio) audio.muted = muted;
    if (ytPlayer && ytReady) {
      try {
        if (muted && typeof ytPlayer.mute === 'function') ytPlayer.mute();
        else if (!muted && typeof ytPlayer.unMute === 'function') ytPlayer.unMute();
      } catch (_) {}
    }
    if (spotifyPlayer && spotifySdkReady && typeof spotifyPlayer.setVolume === 'function') {
      spotifyPlayer.setVolume(muted ? 0 : 1).catch(() => {});
    }
    updatePostMuteButtons();
  }

  function setupPostMusicObserver() {
    if (postMusicObserver) {
      postMusicObserver.disconnect();
      postMusicObserver = null;
    }
    if (state.route !== 'home' || state.loggedOut || state.nowPlayingRoomTitle || state.modal !== null) return;
    const cards = document.querySelectorAll('.post-card[data-has-track="1"]');
    if (!cards.length || typeof IntersectionObserver === 'undefined') return;

    const findPostById = (pid) => state.posts.find(p => p.id === pid)
      || state.searchResults.posts.find(p => p.id === pid)
      || state.viewingProfilePosts.find(p => p.id === pid)
      || state.savedPosts.find(p => p.id === pid);

    const visibilityMap = new Map();
    postMusicObserver = new IntersectionObserver((entries) => {
      if (state.route !== 'home' || state.nowPlayingRoomTitle || state.modal !== null || state.loggedOut) return;
      entries.forEach(entry => {
        const pid = entry.target.getAttribute('data-post-id');
        if (pid) visibilityMap.set(pid, entry.isIntersecting ? entry.intersectionRatio : 0);
      });
      let bestPid = '';
      let bestRatio = 0;
      visibilityMap.forEach((ratio, pid) => {
        if (ratio >= 0.55 && ratio > bestRatio) {
          bestRatio = ratio;
          bestPid = pid;
        }
      });
      if (bestPid) {
        if (state.nowPlayingPostId !== bestPid) {
          const post = findPostById(bestPid);
          if (post && post.track) {
            playTrack(post.track, { inlinePostId: bestPid });
          }
        }
      } else if (state.nowPlayingPostId && !state.nowPlayingRoomTitle) {
        stopGlobalPlayer();
      }
    }, { threshold: [0, 0.55, 0.85] });

    cards.forEach(c => postMusicObserver.observe(c));
  }

  function stopAudioOnRouteChange(prevRoute, nextRoute) {
    if (!prevRoute || prevRoute === nextRoute) return;
    if (prevRoute === 'rooms' && nextRoute !== 'rooms') {
      // Stop local room playback when user moves out of Baithak Rooms without leaving
      if (state.nowPlaying && state.nowPlayingRoomTitle) {
        stopGlobalPlayer();
      }
    } else if (nextRoute !== 'home') {
      // Stop feed/post playback immediately when moving to DM or any other feature
      if (state.nowPlaying && !state.nowPlayingRoomTitle) {
        stopGlobalPlayer();
      }
    }
  }

  function stopGlobalPlayer() {
    const audio = document.getElementById('spotifyAudioPlayer');
    if (audio) audio.pause();
    if (spotifyPlayer && spotifySdkReady) {
      spotifyPlayer.pause().catch(() => {});
    }
    destroyYtPlayer();
    stopProgressTicker();
    state.nowPlaying = null;
    state.nowPlayingRoomTitle = '';
    state.nowPlayingPostId = null;
    state.isPlaying = false;
    state.autoplayBlocked = false;
    renderGlobalPlayer();
    updatePostMuteButtons();
  }

  async function syncRoomState(roomId, autoPlayOnJoin = true) {
    if (!roomId) return;
    const prevJoined = !!state.activeRoomAccess.isJoined;
    const data = await api('/api/social.php?action=room_state&roomId=' + encodeURIComponent(roomId));
    if (!data.ok || !data.room) {
      if (data.expired || data.error) {
        state.rooms = state.rooms.filter(r => r.id !== roomId);
        if (state.activeRoomId === roomId) {
          state.activeRoomId = null;
          state.activeRoomAccess = { isHost: false, canControlMusic: false, isJoined: false };
          stopRoomPolling();
          stopGlobalPlayer();
          toast(data.error || 'Room session ended');
          if (state.route === 'rooms') render();
        }
      }
      return;
    }
    // Abort UI/audio updates if user already navigated away from this room
    if (state.route !== 'rooms' || state.activeRoomId !== roomId) return;

    const idx = state.rooms.findIndex(r => r.id === roomId);
    if (idx >= 0) state.rooms[idx] = data.room;
    else state.rooms.unshift(data.room);

    const isJoined = !!data.isJoined;
    state.activeRoomAccess = {
      isHost: !!data.isHost,
      canControlMusic: !!data.canControlMusic,
      isJoined
    };
    if (prevJoined && !isJoined) {
      state.activeRoomId = null;
      stopRoomPolling();
      stopGlobalPlayer();
      toast('You are no longer in this room');
      render();
      return;
    }

    const pb = data.room.playback;
    if (isJoined && pb && pb.track) {
      const serverNow = Number(data.serverTimeMs || Date.now());
      const elapsedSec = pb.isPlaying ? Math.max(0, (serverNow - Number(pb.updatedAtMs || serverNow)) / 1000) : 0;
      const fullDurSec = getTrackDurationSec(pb.track);
      const rawTarget = Math.max(0, Number(pb.positionSec || 0) + elapsedSec);
      const targetSec = fullDurSec > 0 ? Math.min(fullDurSec - 1, rawTarget) : rawTarget;

      const currentTrackKey = state.nowPlaying ? (state.nowPlaying.id || state.nowPlaying.title) : '';
      const roomTrackKey = pb.track.id || pb.track.title;
      const needsTrackChange = currentTrackKey !== roomTrackKey || state.nowPlayingRoomTitle !== data.room.title;

      if (needsTrackChange) {
        if (!isSyncingRoomAudio && (pb.isPlaying || autoPlayOnJoin)) {
          isSyncingRoomAudio = true;
          await playTrack(pb.track, {
            roomTitle: data.room.title,
            seekSec: targetSec,
            shouldPlay: !!pb.isPlaying
          });
          isSyncingRoomAudio = false;
        }
      } else if (!isSyncingRoomAudio && state.nowPlaying) {
        const curPos = getActivePositionSec();
        const drift = Math.abs(curPos - targetSec);
        if (pb.isPlaying && !state.isPlaying && !state.autoplayBlocked) {
          seekActivePlayer(targetSec);
          resumeActivePlayer();
        } else if (!pb.isPlaying && state.isPlaying) {
          pauseActivePlayer();
          seekActivePlayer(targetSec);
        } else if (!pb.isPlaying && !state.isPlaying && drift > 1.5 && activeEngine) {
          seekActivePlayer(targetSec);
        } else if (pb.isPlaying && drift > 3.8 && activeEngine) {
          seekActivePlayer(targetSec);
        }
      }
    }

    if (state.route === 'rooms') {
      updateRoomViewInPlace();
    }
  }

  async function loadBootstrap() {
    const qp = new URLSearchParams(window.location.search);
    const spStatusParam = qp.get('spotify');
    const spTierParam = qp.get('tier');
    const spErrorParam = qp.get('spotify_error');
    const roomParam = qp.get('room');
    const postParam = qp.get('post');
    if (roomParam || postParam) {
      pendingDeepLink = {
        roomId: roomParam || (pendingDeepLink ? pendingDeepLink.roomId : ''),
        postId: postParam || (pendingDeepLink ? pendingDeepLink.postId : '')
      };
    }
    if (spStatusParam || spErrorParam || roomParam || postParam) {
      try { window.history.replaceState({}, '', '/'); } catch (_) {}
    }

    const data = await api('/api/social.php?action=bootstrap&withPosts=1');
    if (data.csrfToken) state.csrfToken = data.csrfToken;
    if (data.loggedOut || !data.user) {
      state.loggedOut = true;
      state.user = null;
      stopAllPollers();
      render();
      return;
    }
    if (data.ok) {
      state.loggedOut = false;
      state.user = data.user;
      if (data.spotify) state.spotifyAuth = data.spotify;
      state.users = data.users || [];
      state.stories = data.stories || [];
      state.rooms = data.rooms || [];
      state.circles = data.circles || [];
      state.notifications = data.notifications || [];
      state.dmThreads = data.dmThreads || [];
      let seenChanged = false;
      (state.dmThreads || []).forEach(th => {
        if (th.peerId && th.lastMsgId) {
          lastBannerMsgIds.set(th.peerId, th.lastMsgId);
          if (!(th.peerId in state.dmLastSeenIds)) {
            state.dmLastSeenIds[th.peerId] = th.lastMsgId;
            seenChanged = true;
          }
        }
      });
      if (seenChanged) {
        try { localStorage.setItem('baithak_dm_seen', JSON.stringify(state.dmLastSeenIds)); } catch (_) {}
      }
      if (Array.isArray(data.posts)) {
        state.posts = data.posts;
      }
      if (state.activeRoomId) {
        const joinedRoom = state.rooms.find(r => r.id === state.activeRoomId && (r.participants || []).includes(state.user.id));
        if (!joinedRoom) state.activeRoomId = null;
      }
    } else if (data.error) {
      toast(data.error);
    }

    if (spErrorParam) {
      toast(spErrorParam);
    } else if (spStatusParam === 'connected') {
      toast((spTierParam && spTierParam !== 'free' && spTierParam !== 'open')
        ? 'Spotify Premium linked! Full Spotify playback unlocked.'
        : 'Spotify linked (Free tier — YouTube playback active).');
    }

    if (data.ok && pendingDeepLink) {
      const linkRoomId = pendingDeepLink.roomId;
      const linkPostId = pendingDeepLink.postId;
      pendingDeepLink = null;
      if (linkRoomId) {
        const targetRoom = state.rooms.find(r => r.id === linkRoomId);
        if (targetRoom) {
          if ((targetRoom.participants || []).includes(state.user.id)) {
            state.activeRoomId = targetRoom.id;
            state.route = 'rooms';
          } else {
            const jRes = await api('/api/social.php?action=join_room', {
              method: 'POST',
              body: { roomId: targetRoom.id }
            });
            if (jRes.ok && jRes.room) {
              const rIdx = state.rooms.findIndex(r => r.id === targetRoom.id);
              if (rIdx >= 0) state.rooms[rIdx] = jRes.room;
              if (jRes.pendingApproval) {
                state.route = 'rooms';
                toast('Join request sent — waiting for host approval');
              } else {
                state.activeRoomId = targetRoom.id;
                state.route = 'rooms';
              }
            } else {
              state.route = 'rooms';
            }
          }
        } else {
          toast('That Baithak room has ended or was not found.');
        }
      } else if (linkPostId) {
        state.route = 'home';
        setTimeout(() => {
          const card = document.querySelector(`.post-card[data-post-id="${CSS.escape(linkPostId)}"]`);
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.style.outline = '2px solid var(--teal)';
            setTimeout(() => { card.style.outline = ''; }, 2400);
          }
        }, 120);
      }
    }

    if (!Array.isArray(data?.posts)) {
      await loadPosts();
    } else {
      render();
    }
    if (state.route === 'rooms' && state.activeRoomId) {
      await syncRoomState(state.activeRoomId, true);
      startRoomPolling();
    } else {
      startFeedPolling();
    }
    if (state.spotifyAuth && state.spotifyAuth.isPremium) {
      ensureSpotifySdkReady().catch(() => {});
    }
  }

  async function loadSavedPosts() {
    state.savedLoading = true;
    render();
    const data = await api('/api/posts.php?action=saved');
    state.savedLoading = false;
    if (data.ok) {
      state.savedPosts = data.posts || [];
    }
    if (state.route === 'bookmarks') render();
  }

  async function loadPosts() {
    const params = new URLSearchParams({
      action: 'list',
      mood: state.mood,
      q: state.search
    });
    const data = await api('/api/posts.php?' + params.toString());
    if (data.ok) {
      state.posts = data.posts;
    }
    render();
  }

  async function runGlobalSearch(query) {
    const q = (query || '').trim();
    state.search = query;
    if (!q) {
      state.searchResults = { users: [], posts: [], circles: [] };
      if (state.route === 'search') {
        state.route = 'home';
      }
      await loadPosts();
      return;
    }
    state.route = 'search';
    stopAllPollers();
    state.searchLoading = true;
    render();
    const data = await api('/api/social.php?action=search&q=' + encodeURIComponent(q));
    state.searchLoading = false;
    if (data.ok) {
      state.searchResults = {
        users: data.users || [],
        posts: data.posts || [],
        circles: data.circles || []
      };
    }
    render();
  }

  async function openUserProfile(userId) {
    if (!userId) return;
    if (state.user && userId === state.user.id) {
      state.route = 'profile';
      stopAllPollers();
      render();
      return;
    }
    stopAllPollers();
    state.route = 'user';
    state.viewingProfileLoading = true;
    state.viewingProfile = null;
    state.viewingProfilePosts = [];
    render();

    const data = await api('/api/social.php?action=user_profile&userId=' + encodeURIComponent(userId));
    state.viewingProfileLoading = false;
    if (data.ok) {
      state.viewingProfile = data.profile;
      state.viewingProfilePosts = data.posts || [];
      state.viewingProfileFollowerUsers = data.followerUsers || [];
      state.viewingProfileFollowingUsers = data.followingUsers || [];
      state.viewingProfileFollowing = !!data.isFollowing;
      state.viewingProfileRequested = !!data.hasPendingRequest;
      state.viewingProfileCanView = data.canViewContent !== false;
    } else {
      toast(data.error || 'Could not load profile');
      state.route = 'home';
    }
    render();
  }

  async function loadDmThreads(opts = {}) {
    const data = await api('/api/social.php?action=dm_threads');
    if (!data.ok || state.route !== 'messages') return;
    const prevSig = JSON.stringify(state.dmThreads || []);
    state.dmThreads = data.threads || [];
    const nextSig = JSON.stringify(state.dmThreads);
    if (opts.silent && prevSig === nextSig) return;
    const itemsEl = document.getElementById('dmThreadItems');
    if (itemsEl) {
      itemsEl.innerHTML = renderDmThreadItemsHtml();
    } else {
      render();
    }
  }

  async function loadMessages(peerId, opts = {}) {
    if (!peerId) return;
    const peerChanged = state.activePeerId !== peerId;
    state.activePeerId = peerId;
    const data = await api('/api/social.php?action=messages&peerId=' + encodeURIComponent(peerId));
    if (state.route !== 'messages' || state.activePeerId !== peerId) return;
    if (data.ok) {
      state.dmMessages = data.messages || [];
      const lastM = state.dmMessages[state.dmMessages.length - 1];
      if (lastM && lastM.id) {
        markDmThreadSeen(peerId, lastM.id);
      }
      const newSig = peerId + '|' + state.dmMessages.map(m => `${m.id}:${(m.likes || []).length}`).join(',');
      if (opts.silent && newSig === lastDmSignature && !peerChanged) {
        return;
      }
      if (document.getElementById('dmChatLog')) {
        updateMessagesViewInPlace();
      } else {
        render();
      }
      lastDmSignature = newSig;
    }
  }

  async function searchSpotify(query) {
    const q = (query || '').trim() || 'Taimour Baig';
    const cacheKey = q.toLowerCase();
    state.spotifyQuery = query ?? '';
    state.spotifyError = '';

    if (spotifyCache.has(cacheKey)) {
      state.spotifyResults = spotifyCache.get(cacheKey);
      state.spotifyLoading = false;
      renderSpotifyModalParts();
      if (!isRoomQueue) renderComposerPhotoPreview();
      return;
    }

    state.spotifyLoading = true;
    renderSpotifyModalParts();

    if (spotifyAbort) spotifyAbort.abort();
    spotifyAbort = new AbortController();

    try {
      const res = await fetch('/api/spotify/search.php?q=' + encodeURIComponent(q), {
        signal: spotifyAbort.signal
      });
      const data = await res.json();
      if (data.ok) {
        state.spotifyResults = data.tracks || [];
        spotifyCache.set(cacheKey, state.spotifyResults);
        state.spotifyError = state.spotifyResults.length ? '' : 'No matching songs found.';
      } else {
        state.spotifyError = data.error || 'Music search failed';
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      state.spotifyError = 'Music search failed. Please try again.';
    } finally {
      state.spotifyLoading = false;
      renderSpotifyModalParts();
      if (!isRoomQueue) renderComposerPhotoPreview();
    }
  }

  // ==================== HTML TEMPLATES ====================

  function resolveAvatar(userId, fallback = '') {
    if (userId && state.user && state.user.id === userId) return safeUrl(state.user.avatar || '');
    if (userId) {
      const u = (state.users || []).find(x => x.id === userId);
      if (u && Object.prototype.hasOwnProperty.call(u, 'avatar')) return safeUrl(u.avatar || '');
    }
    return safeUrl(fallback);
  }

  function resolveAvatarRatio(userId, fallbackRatio = 'circle') {
    return 'circle';
  }

  function syncLocalUser(updatedUser) {
    if (!updatedUser) return;
    state.user = updatedUser;
    const idx = (state.users || []).findIndex(x => x.id === updatedUser.id);
    if (idx >= 0) state.users[idx] = { ...state.users[idx], ...updatedUser };
    (state.posts || []).forEach(p => {
      if (!p.anonymous && p.authorId === updatedUser.id) {
        p.authorName = updatedUser.name;
        p.authorColor = updatedUser.color;
        p.authorAvatar = updatedUser.avatar || '';
      }
    });
    (state.stories || []).forEach(s => {
      if (s.userId === updatedUser.id) {
        s.userName = updatedUser.name;
        s.userColor = updatedUser.color;
        s.userAvatar = updatedUser.avatar || '';
      }
    });
  }

  function avatarHtml(name, color = '#0E8A8C', size = 40, avatar = '') {
    const init = (name || 'B').trim().charAt(0).toUpperCase();
    const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(color || '') ? color : '#0E8A8C';
    const url = safeUrl(avatar);
    const style = `width:${size}px;height:${size}px;border-radius:50%;font-size:${Math.round(size * 0.35)}px;background:${safeColor}`;
    if (url) {
      return `<div class="avatar avatar-${size}" style="${style}"><img src="${esc(url)}" alt="${esc(name || 'Avatar')}"></div>`;
    }
    return `<div class="avatar avatar-${size}" style="${style}">${esc(init)}</div>`;
  }

  function clearComposerPhotoState() {
    if (state.postCrop && state.postCrop.objectUrl) {
      try { URL.revokeObjectURL(state.postCrop.objectUrl); } catch (_) {}
    }
    state.postCrop = null;
    state.selectedPhotoPreviewUrl = '';
    state.selectedPhotoName = '';
  }

  function formatPostCropSummary(pc) {
    if (!pc || !pc.crop) return '';
    const c = pc.crop;
    const isFull = c.x <= 0.004 && c.y <= 0.004 && c.w >= 0.996 && c.h >= 0.996;
    const pw = Math.max(1, Math.round(c.w * pc.naturalW));
    const ph = Math.max(1, Math.round(c.h * pc.naturalH));
    return isFull ? `Original (${pw} × ${ph})` : `Crop: ${pw} × ${ph} px`;
  }

  function updateFreeCropBoxDom() {
    const pc = state.postCrop;
    const box = document.getElementById('freeCropBox');
    if (!pc || !box) return;
    const c = pc.crop;
    box.style.left = `${(c.x * 100).toFixed(3)}%`;
    box.style.top = `${(c.y * 100).toFixed(3)}%`;
    box.style.width = `${(c.w * 100).toFixed(3)}%`;
    box.style.height = `${(c.h * 100).toFixed(3)}%`;
    const badge = document.getElementById('postCropSizeBadge');
    if (badge) badge.textContent = formatPostCropSummary(pc);
    const resetBtn = document.getElementById('resetPostCropBtn');
    if (resetBtn) {
      const isFull = c.x <= 0.004 && c.y <= 0.004 && c.w >= 0.996 && c.h >= 0.996;
      resetBtn.classList.toggle('hidden', isFull);
    }
  }

  function renderComposerPhotoPreview() {
    const wrap = document.getElementById('selectedPhotoWrap');
    if (!wrap) return;
    const pc = state.postCrop;
    if (!pc || !pc.objectUrl) {
      wrap.innerHTML = '';
      return;
    }
    const c = pc.crop || { x: 0, y: 0, w: 1, h: 1 };
    const isFull = c.x <= 0.004 && c.y <= 0.004 && c.w >= 0.996 && c.h >= 0.996;
    wrap.innerHTML = `
      <div class="post-preview-box">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="selected-photo-chip" style="margin-bottom:0">📷 ${esc(state.selectedPhotoName || 'Selected photo')}</div>
            <span id="postCropSizeBadge" style="font-size:11.5px;font-weight:700;color:var(--muted)">${esc(formatPostCropSummary(pc))}</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <button type="button" class="btn btn-sm btn-outline ${isFull ? 'hidden' : ''}" id="resetPostCropBtn">Reset</button>
            <button type="button" class="btn btn-sm btn-outline" id="clearPostPhotoBtn">Remove</button>
          </div>
        </div>
        <div style="font-size:11px;color:var(--muted);margin-top:6px">Drag any corner or edge freely to crop what you want to post</div>
        <div class="free-crop-wrap">
          <div class="free-crop-stage" id="freeCropStage">
            <img id="freeCropImg" src="${esc(pc.objectUrl)}" alt="Post preview" draggable="false">
            <div class="free-crop-box" id="freeCropBox" data-crop-handle="move" style="left:${(c.x * 100).toFixed(3)}%;top:${(c.y * 100).toFixed(3)}%;width:${(c.w * 100).toFixed(3)}%;height:${(c.h * 100).toFixed(3)}%;">
              <div class="free-crop-grid"></div>
              <span class="free-crop-handle nw" data-crop-handle="nw"></span>
              <span class="free-crop-handle ne" data-crop-handle="ne"></span>
              <span class="free-crop-handle sw" data-crop-handle="sw"></span>
              <span class="free-crop-handle se" data-crop-handle="se"></span>
              <span class="free-crop-handle n" data-crop-handle="n"></span>
              <span class="free-crop-handle s" data-crop-handle="s"></span>
              <span class="free-crop-handle w" data-crop-handle="w"></span>
              <span class="free-crop-handle e" data-crop-handle="e"></span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function getAvatarCropGeometry(c, stageSize = 600, circleDiam = 480) {
    const img = c.imgEl;
    const iw = img.naturalWidth || img.width || stageSize;
    const ih = img.naturalHeight || img.height || stageSize;
    const r = circleDiam / 2;
    const coverScale = Math.max(circleDiam / iw, circleDiam / ih);
    const scale = coverScale * Math.max(1, Number(c.zoom || 1));
    const dw = iw * scale;
    const dh = ih * scale;
    const maxPanX = Math.max(0, dw / 2 - r);
    const maxPanY = Math.max(0, dh / 2 - r);
    c.panX = Math.max(-maxPanX, Math.min(maxPanX, Number(c.panX || 0)));
    c.panY = Math.max(-maxPanY, Math.min(maxPanY, Number(c.panY || 0)));
    const cx = stageSize / 2;
    const cy = stageSize / 2;
    const dx = cx - dw / 2 + c.panX;
    const dy = cy - dh / 2 + c.panY;
    return { img, cx, cy, r, dw, dh, dx, dy, stageSize, circleDiam };
  }

  function drawAvatarCropCanvas() {
    const c = state.avatarCrop;
    const canvas = document.getElementById('avatarCropCanvas');
    if (!c || !canvas || !c.imgEl) return;
    const size = 600;
    const diam = 480;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const g = getAvatarCropGeometry(c, size, diam);
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0b1112';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(g.img, g.dx, g.dy, g.dw, g.dh);

    // Facebook / WhatsApp style dark overlay outside bright circular crop window
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
    ctx.beginPath();
    ctx.rect(0, 0, size, size);
    ctx.arc(g.cx, g.cy, g.r, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, g.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  async function renderCroppedPostBlob(pc) {
    const c = pc.crop || { x: 0, y: 0, w: 1, h: 1 };
    const sx = Math.max(0, Math.round(c.x * pc.naturalW));
    const sy = Math.max(0, Math.round(c.y * pc.naturalH));
    const sw = Math.max(1, Math.min(pc.naturalW - sx, Math.round(c.w * pc.naturalW)));
    const sh = Math.max(1, Math.min(pc.naturalH - sy, Math.round(c.h * pc.naturalH)));
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(pc.imgEl, sx, sy, sw, sh, 0, 0, outW, outH);
    return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  }

  function renderCroppedAvatarBlob(c) {
    const g = getAvatarCropGeometry(c, 600, 480);
    const outS = 512;
    const factor = outS / g.circleDiam;
    const canvas = document.createElement('canvas');
    canvas.width = outS;
    canvas.height = outS;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(
      g.img,
      (g.dx - (g.cx - g.r)) * factor,
      (g.dy - (g.cy - g.r)) * factor,
      g.dw * factor,
      g.dh * factor
    );
    return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  }

  function closeActiveModal() {
    if (state.avatarCrop && state.avatarCrop.objectUrl) {
      try { URL.revokeObjectURL(state.avatarCrop.objectUrl); } catch (_) {}
    }
    state.avatarCrop = null;
    clearComposerPhotoState();
    state.modal = null;
    renderModal();
  }

  function renderLogoSvg(variant) {
    const isDark = variant === 'dark';
    const bg = isDark ? '#111A1B' : '#FAF6EE';
    const teal = isDark ? '#2EC4C6' : '#0E8A8C';
    const saffron = '#F2A93B';
    const textInk = isDark ? '#FAF6EE' : '#111A1B';
    const cls = isDark ? 'brand-logo logo-dark' : 'brand-logo logo-light';
    const angles = [0, 45, 90, 135, 180, 225, 270, 315];

    return `
      <svg class="${cls}" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Baithak Logo">
        <rect width="200" height="200" rx="44" fill="${bg}"/>
        <circle cx="100" cy="100" r="38" fill="${bg}" stroke="${teal}" stroke-width="3.5"/>
        <text x="100" y="109" text-anchor="middle" font-family="'Noto Naskh Arabic','Amiri','Traditional Arabic','Segoe UI',serif" font-size="31" font-weight="700" fill="${textInk}" direction="rtl">بیٹھک</text>
        ${angles.map((deg, idx) => {
          const c = idx % 2 === 0 ? teal : saffron;
          return `
            <g transform="rotate(${deg} 100 100)" fill="${c}" stroke="${c}">
              <circle cx="100" cy="44" r="9.5" stroke="none"/>
              <path d="M 83.6 22.7 A 79 79 0 0 1 116.4 22.7" fill="none" stroke-width="17" stroke-linecap="round"/>
            </g>
          `;
        }).join('')}
      </svg>
    `;
  }

  function renderBrandLogoBox() {
    return `
      <div class="brand-logo-wrap">
        ${renderLogoSvg('light')}
        ${renderLogoSvg('dark')}
      </div>
    `;
  }

  function renderTrackCard(track, isRoomCard = false, postId = '') {
    if (!track) return '';
    const encoded = esc(JSON.stringify(track));
    const art = safeUrl(track.albumArt);
    const hasClip = !isRoomCard && track.startSec != null && track.endSec != null && Number(track.endSec) > Number(track.startSec);
    const durSec = getTrackDurationSec(track);
    const srcLabel = track.source === 'spotify' ? 'Spotify' : (track.source === 'youtube' ? 'YouTube' : 'In-App Audio');
    const sub = isRoomCard
      ? `${track.artist} • Full Song (${formatSec(durSec)})`
      : (hasClip
          ? `${track.artist} • ${srcLabel} • Clip ${formatSec(track.startSec)} – ${formatSec(track.endSec)}`
          : `${track.artist} • ${srcLabel}`);
    const isInlinePost = !isRoomCard && !!postId;
    const isMuted = state.nowPlayingPostId === postId ? !!state.postAudioMuted : true;
    return `
      <div class="spotify-track-card">
        ${art ? `<img class="art" src="${esc(art)}" alt="">` : `<div class="art-fallback">🎵</div>`}
        <div class="grow">
          <strong>${esc(track.title)}</strong>
          <span>${esc(sub)}</span>
        </div>
        ${isInlinePost
          ? `<button type="button" class="spotify-play-btn" data-toggle-post-mute="${esc(postId)}" title="${isMuted ? 'Unmute music' : 'Mute music'}" aria-label="${isMuted ? 'Unmute post music' : 'Mute post music'}">${speakerIconSvg(isMuted)}</button>`
          : `<button type="button" class="spotify-play-btn" data-play-track='${encoded}' title="Play in Baithak">▶</button>`}
      </div>
    `;
  }

  function renderPostCard(p, u) {
    const liked = (p.likes || []).includes(u.id);
    const saved = (p.savedBy || []).includes(u.id);
    const canDelete = p.isMine || p.authorId === u.id || u.role === 'admin';
    const canViewAuthor = !p.anonymous && !!p.authorId;
    const hasImages = Array.isArray(p.images) && p.images.length > 0;
    const isMuted = state.nowPlayingPostId === p.id ? !!state.postAudioMuted : true;
    return `
      <article class="post-card" data-post-id="${esc(p.id)}" data-has-track="${p.track ? '1' : '0'}">
        <div class="post-header">
          ${canViewAuthor ? `
            <button type="button" class="author-link" data-view-user="${esc(p.authorId)}" title="View ${esc(p.authorName)}'s profile">
              ${avatarHtml(p.authorName, p.authorColor, 40, resolveAvatar(p.authorId, p.authorAvatar), resolveAvatarRatio(p.authorId, p.authorAvatarRatio))}
            </button>
          ` : avatarHtml(p.authorName, p.authorColor, 40, '', 'circle')}
          <div class="post-author">
            <div class="name-row">
              ${canViewAuthor ? `
                <button type="button" class="author-link" data-view-user="${esc(p.authorId)}">
                  <strong>${esc(p.authorName)}</strong>
                </button>
              ` : `<strong>${esc(p.authorName)}</strong>`}
              ${p.anonymous ? `<span class="privacy-pill" style="font-size:10.5px;padding:2px 8px">🕶️ Anonymous${p.isMine ? ' • You' : ''}</span>` : ''}
              ${isVerifiedEntity(p) ? blueTickHtml(15) : ''}
              <span class="mood-chip">${esc(p.mood || 'Chill')}</span>
            </div>
            <span class="meta">${esc(p.authorHandle)} • ${esc(p.circle || 'General')}${p.createdAt ? ' • ' + esc(formatLocalThreadTime(p.createdAt)) : ''}</span>
          </div>
        </div>
        <div class="post-copy">${esc(p.text)}</div>
        ${hasImages ? `
          <div class="post-media-stage">
            <div class="post-images">${p.images.map(img => safeUrl(img) ? `<img src="${esc(safeUrl(img))}" alt="">` : '').join('')}</div>
            ${p.track ? `<button type="button" class="post-audio-mute-btn" data-toggle-post-mute="${esc(p.id)}" title="${isMuted ? 'Unmute music' : 'Mute music'}" aria-label="${isMuted ? 'Unmute post music' : 'Mute post music'}">${speakerIconSvg(isMuted)}</button>` : ''}
          </div>
        ` : ''}
        ${(p.tags && p.tags.length) ? `<div class="post-tags">${p.tags.map(t => `<span data-tag="${esc(t)}">#${esc(t)}</span>`).join('')}</div>` : ''}
        <div class="post-actions">
          <button type="button" class="${liked ? 'action-liked' : ''}" data-like-post="${esc(p.id)}" aria-label="Like">
            <svg class="action-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
            <span>${(p.likes || []).length}</span>
          </button>
          <button type="button" data-focus-comment="${esc(p.id)}" aria-label="Comment">
            <svg class="action-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>
            <span>${(p.comments || []).length}</span>
          </button>
          ${(p.track && !hasImages) ? `<button type="button" data-toggle-post-mute="${esc(p.id)}" title="${isMuted ? 'Unmute music' : 'Mute music'}" aria-label="${isMuted ? 'Unmute post music' : 'Mute post music'}">${speakerIconSvg(isMuted)}</button>` : ''}
          ${canDelete ? `<button type="button" class="delete-action" data-delete-post="${esc(p.id)}" title="Delete post" aria-label="Delete post"><svg class="action-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg></button>` : ''}
          <button type="button" data-share-post="${esc(p.id)}" title="Copy post link" aria-label="Share post">
            <svg class="action-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          </button>
          <button type="button" class="save-action ${saved ? 'saved' : ''}" data-save-post="${esc(p.id)}" title="${t('nav_bookmarks', 'Bookmark')}" aria-label="Save">
            <svg class="action-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>
          </button>
        </div>
        <div class="comment-list ${(p.comments || []).length === 0 ? 'empty' : ''} ${state.expandedComments.has(p.id) ? '' : 'hidden'}">
          ${(() => {
            const allComments = Array.isArray(p.comments) ? p.comments : [];
            const topLevel = allComments.filter(c => !c.parentId);
            const repliesByParent = new Map();
            allComments.filter(c => !!c.parentId).forEach(r => {
              if (!repliesByParent.has(r.parentId)) repliesByParent.set(r.parentId, []);
              repliesByParent.get(r.parentId).push(r);
            });
            const renderCommentRow = (c, isReply = false) => {
              const cLikes = Array.isArray(c.likes) ? c.likes : [];
              const cLiked = cLikes.includes(u.id);
              const canDelComment = (c.userId && c.userId === u.id) || u.role === 'admin';
              return `
                <div class="comment-row ${isReply ? 'comment-reply-row' : ''}" data-comment-id="${esc(c.id)}" ${c.parentId ? `data-parent-id="${esc(c.parentId)}"` : ''}>
                  <div class="bubble">
                    ${c.userId ? `<button type="button" class="author-link" data-view-user="${esc(c.userId)}"><strong>${esc(c.userName)}</strong></button>` : `<strong>${esc(c.userName)}</strong>`}
                    <span style="color:var(--muted);font-size:11px"> ${esc(formatLocalTime(c.createdAt, c.time))}</span>
                    <p style="margin:3px 0 0">${esc(c.text)}</p>
                    <div class="comment-actions-row">
                      <button type="button" class="comment-like-btn ${cLiked ? 'liked' : ''}" data-like-comment="${esc(c.id)}" data-post-id="${esc(p.id)}">${cLiked ? '♥' : '♡'} <span>${cLikes.length}</span></button>
                      <button type="button" class="comment-reply-btn" data-reply-comment="${esc(c.id)}" data-post-id="${esc(p.id)}" data-comment-author="${esc(c.userName || 'Member')}">Reply</button>
                      ${canDelComment ? `<button type="button" class="comment-delete-btn" data-delete-comment="${esc(c.id)}" data-post-id="${esc(p.id)}">Delete</button>` : ''}
                    </div>
                  </div>
                </div>
              `;
            };
            return topLevel.map(c => {
              const kids = repliesByParent.get(c.id) || [];
              return renderCommentRow(c, false) + kids.map(r => renderCommentRow(r, true)).join('');
            }).join('');
          })()}
          <div class="comment-replying-bar hidden" data-replying-bar="${esc(p.id)}">
            <span></span>
            <button type="button" class="icon-btn" style="width:22px;height:22px;font-size:12px" data-cancel-reply="${esc(p.id)}" title="Cancel reply">✕</button>
          </div>
          <form class="comment-input-row" data-comment-form="${esc(p.id)}">
            <input type="text" placeholder="${esc(t('reply_placeholder', 'Write a thoughtful reply…'))}" required>
            <button class="btn btn-sm btn-primary" type="submit">${esc(t('send', 'Send'))}</button>
          </form>
        </div>
      </article>
    `;
  }

  function getNotificationBadgeCount() {
    const reqIds = new Set((state.user && state.user.followRequests) || []);
    const unreadNotifs = state.notifications.filter(
      n => n.unread && !(n.type === 'follow_request' && reqIds.has(n.fromUserId))
    ).length;
    return unreadNotifs + reqIds.size;
  }

  function renderSidebar() {
    const u = state.user || { name: 'Member', handle: '@member', color: '#0E8A8C' };
    const unreadCount = getNotificationBadgeCount();
    const unreadDmCount = getUnreadDmCount();
    const navItems = [
      { id: 'home', label: t('nav_home', 'Home Feed'), icon: 'home' },
      { id: 'rooms', label: t('nav_rooms', 'Baithak Rooms'), icon: 'radio', live: true },
      { id: 'messages', label: t('nav_messages', 'Messages'), icon: 'send' },
      { id: 'circles', label: t('nav_circles', 'Circles'), icon: 'compass' },
      { id: 'bookmarks', label: t('nav_bookmarks', 'Bookmarks'), icon: 'bookmark' },
      { id: 'notifications', label: t('nav_notifications', 'Notifications'), icon: 'bell', badge: unreadCount },
      { id: 'profile', label: t('nav_profile', 'Profile & Settings'), icon: 'settings' }
    ];

    return `
      <aside class="sidebar">
        <div class="brand-mark" data-route="home">
          ${renderBrandLogoBox()}
          <div>
            <strong>baithak</strong>
            <span class="brand-sub">${esc(t('brand_sub', 'a gathering place'))}</span>
          </div>
        </div>
        <button type="button" class="profile-mini" data-route="profile" id="sidebarProfileMini">
          ${avatarHtml(u.name, u.color, 40, u.avatar, u.avatarRatio)}
          <div class="grow">
            <strong style="display:flex;align-items:center;gap:5px">${esc(u.name)} ${isVerifiedEntity(u) ? blueTickHtml(14) : ''}</strong>
            <span>${esc(u.handle)}</span>
          </div>
        </button>
        <nav class="main-nav">
          ${navItems.map(item => `
            <button type="button" class="nav-item ${state.route === item.id ? 'active' : ''}" data-route="${item.id}">
              <span class="nav-icon-box"><i data-lucide="${item.icon}"></i></span>
              <span>${esc(item.label)}</span>
              ${item.live ? '<span class="nav-live"></span>' : ''}
              ${item.id === 'messages' ? `<b id="navDmBadge" class="${unreadDmCount ? '' : 'hidden'}">${unreadDmCount || ''}</b>` : ''}
              ${item.id === 'notifications' ? `<b id="navNotifBadge" class="${unreadCount ? '' : 'hidden'}">${unreadCount || ''}</b>` : ''}
            </button>
          `).join('')}
        </nav>
        <div class="sidebar-bottom">
          <button type="button" class="language-toggle" id="toggleLangBtn">
            <i data-lucide="globe"></i>
            <span>${state.lang === 'en' ? 'اردو / EN' : 'EN / اردو'}</span>
          </button>
          <div style="display:flex;gap:6px">
            <button type="button" class="icon-btn" id="shareAppBtn" title="Share Baithak">
              <i data-lucide="share-2"></i>
            </button>
            <button type="button" class="icon-btn" id="toggleThemeBtn" title="Switch Theme">
              <i data-lucide="${state.theme === 'dark' ? 'sun' : 'moon'}"></i>
            </button>
            <button type="button" class="icon-btn" id="logoutBtn" title="Log out">
              <i data-lucide="log-out"></i>
            </button>
          </div>
        </div>
      </aside>
    `;
  }

  function renderTopbar() {
    const unreadCount = getNotificationBadgeCount();
    return `
      <header class="topbar">
        <button type="button" class="topbar-brand" data-route="home" aria-label="Baithak Home">
          ${renderBrandLogoBox()}
          <strong>baithak</strong>
        </button>
        <div class="search-wrap">
          <i data-lucide="search"></i>
          <input type="text" id="globalSearchInput" placeholder="${esc(t('search_placeholder', 'Search people, posts, #tags…'))}" value="${esc(state.search)}">
          <button type="button" class="search-clear-btn ${state.search ? '' : 'hidden'}" id="clearGlobalSearchBtn" title="Clear search">✕</button>
        </div>
        <div class="topbar-mobile-actions">
          <button type="button" class="icon-btn topbar-theme-btn" id="shareAppTopBtn" title="Share Baithak" aria-label="Share Baithak">
            <i data-lucide="share-2"></i>
          </button>
          <button type="button" class="icon-btn topbar-notif-btn ${state.route === 'bookmarks' ? 'active' : ''}" data-route="bookmarks" title="${esc(t('nav_bookmarks', 'Bookmarks'))}" aria-label="Bookmarks">
            <i data-lucide="bookmark"></i>
          </button>
          <button type="button" class="icon-btn topbar-notif-btn ${state.route === 'notifications' ? 'active' : ''}" data-route="notifications" title="${esc(t('notifications', 'Notifications'))}" aria-label="Notifications">
            <i data-lucide="bell"></i>
            <b id="mobileNotifBadge" class="topbar-badge ${unreadCount ? '' : 'hidden'}">${unreadCount || ''}</b>
          </button>
          <button type="button" class="icon-btn topbar-theme-btn" id="toggleThemeTopBtn" title="Switch Theme" aria-label="Switch Theme">
            <i data-lucide="${state.theme === 'dark' ? 'sun' : 'moon'}"></i>
          </button>
        </div>
      </header>
    `;
  }

  function getActiveStories() {
    const now = Date.now();
    return (state.stories || []).filter(s => !s.expiresAtMs || Number(s.expiresAtMs) > now);
  }

  function getGroupedStories() {
    const active = getActiveStories();
    const uId = state.user ? state.user.id : '';
    const map = new Map();
    active.forEach(s => {
      const uidKey = s.userId || s.id;
      if (!map.has(uidKey)) {
        map.set(uidKey, {
          userId: uidKey,
          userName: s.userName || 'Member',
          userColor: s.userColor || '#0E8A8C',
          userAvatar: s.userAvatar || '',
          userAvatarRatio: s.userAvatarRatio || 'circle',
          stories: []
        });
      }
      map.get(uidKey).stories.push(s);
    });
    const groups = Array.from(map.values()).map(g => {
      // Order each user's stories chronologically (oldest -> newest) like Instagram
      g.stories.sort((a, b) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return ta - tb;
      });
      g.allSeen = uId ? g.stories.every(st => (st.seenBy || []).includes(uId)) : false;
      g.firstUnseen = g.stories.find(st => !uId || !(st.seenBy || []).includes(uId)) || g.stories[0];
      return g;
    });
    return groups;
  }

  function getOrderedStoriesForNavigation() {
    return getGroupedStories().flatMap(g => g.stories);
  }

  async function markStoryViewed(storyId) {
    if (!storyId || !state.user) return;
    const uId = state.user.id;
    const s = state.stories.find(x => x.id === storyId);
    if (s) {
      s.seenBy = Array.isArray(s.seenBy) ? s.seenBy : [];
      if (!s.seenBy.includes(uId)) {
        s.seenBy.push(uId);
        const userStories = getActiveStories().filter(x => x.userId === s.userId);
        const allUserStoriesSeen = userStories.every(x => (x.seenBy || []).includes(uId));
        if (allUserStoriesSeen) {
          const itemEl = document.querySelector(`.story-item[data-view-story-user="${CSS.escape(s.userId)}"]`);
          if (itemEl) {
            itemEl.classList.add('seen');
            const ring = itemEl.querySelector('.story-ring');
            if (ring) ring.classList.add('seen');
          }
        }
      }
    }
    const res = await api('/api/social.php?action=view_story', {
      method: 'POST',
      body: { storyId }
    });
    if (res.ok && res.story) {
      const idx = state.stories.findIndex(x => x.id === storyId);
      if (idx >= 0) state.stories[idx] = res.story;
      if (state.modal === 'view_story' && state.viewingStoryId === storyId) {
        const viewersBtn = document.querySelector('#toggleStoryViewersBtn span');
        if (viewersBtn && Array.isArray(res.story.seenBy)) {
          const cnt = res.story.seenBy.length;
          viewersBtn.textContent = `${cnt} ${cnt === 1 ? 'view' : 'views'}`;
        }
      }
    } else if (res.expired) {
      state.stories = state.stories.filter(x => x.id !== storyId);
      if (state.modal === 'view_story' && state.viewingStoryId === storyId) {
        state.modal = null;
        renderModal();
      }
      render();
    }
  }

  function renderHome() {
    const u = state.user || { name: 'Friend', color: '#0E8A8C' };
    const moods = ['All', 'Chill', 'Curious', 'Focus', 'Need Advice'];
    const moodLabel = (m) => t('mood_' + m.replace(/\s+/g, ''), m);
    const storyGroups = getGroupedStories();
    return `
      <div class="content-grid">
        <div>
          <div class="welcome-row">
            <div>
              <h1>${esc(t('welcome_back', 'Welcome back,'))} <span>${esc(u.name.split(' ')[0])}</span></h1>
              <p class="welcome-copy">${esc(t('welcome_copy', 'Share thoughts, attach tracks, or join a synced Baithak listening room.'))}</p>
            </div>
            <button type="button" class="btn btn-new-post" id="openComposerBtn"><i data-lucide="square-pen"></i><span>${esc(t('new_post', 'New Post'))}</span></button>
          </div>

          <div class="stories-section">
            <div class="stories-row">
              <div class="story-item" id="addStoryTrigger">
                <div class="story-ring story-add"><span class="init">+</span></div>
                <span>${esc(t('add_story', 'Add Story'))}</span>
              </div>
              ${storyGroups.map(g => {
                const isSeen = g.allSeen;
                const sAvatar = resolveAvatar(g.userId, g.userAvatar);
                const count = g.stories.length;
                return `
                  <div class="story-item ${isSeen ? 'seen' : ''}" data-view-story-user="${esc(g.userId)}">
                    <div class="story-ring ${isSeen ? 'seen' : ''}">
                      <span class="init" style="background:${esc(g.userColor || '#0E8A8C')}">${sAvatar ? `<img src="${esc(sAvatar)}" alt="${esc(g.userName || 'Story')}">` : esc((g.userName || 'S')[0])}</span>
                      ${count > 1 ? `<span class="story-count-badge">${count}</span>` : ''}
                    </div>
                    <span>${esc(g.userName)}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <div class="quick-composer-card">
            <div class="qc-top">
              ${avatarHtml(u.name, u.color, 40, u.avatar, u.avatarRatio)}
              <button type="button" class="qc-input-trigger" id="qcTriggerBtn">${esc(t('qc_prompt', "What's on your mind? Share a verse, mood, or song…"))}</button>
            </div>
            <div class="qc-bar">
              <button type="button" class="qc-action" id="qcSpotifyBtn"><i data-lucide="music"></i><span>${esc(t('attach_music', 'Attach Music'))}</span></button>
              <button type="button" class="qc-action" id="qcPhotoBtn"><i data-lucide="image"></i><span>${esc(t('upload_photo', 'Upload Photo'))}</span></button>
              <button type="button" class="qc-action qc-post" id="qcPostBtn"><i data-lucide="send"></i><span>${esc(t('post_btn', 'Post'))}</span></button>
            </div>
          </div>

          <div class="mood-tabs">
            ${moods.map(m => `
              <button type="button" class="${state.mood === m ? 'selected' : ''}" data-mood="${esc(m)}">${esc(moodLabel(m))}</button>
            `).join('')}
          </div>

          ${state.posts.length === 0 ? `<div class="rail-card"><p>No posts match this filter yet. Be the first to post!</p></div>` : ''}
          ${state.posts.map(p => renderPostCard(p, u)).join('')}
        </div>

        <aside class="right-rail">
          <div class="rail-card">
            <div class="rail-card-head">
              <div><p class="eyebrow">HAPPENING NOW</p><h2>${esc(t('live_rooms', 'Live Baithak Rooms'))}</h2></div>
              <button type="button" class="small-link" data-route="rooms">${esc(t('all', 'All'))}</button>
            </div>
            ${state.rooms.map(r => {
              const joined = (r.participants || []).includes(u.id);
              const requested = (r.joinRequests || []).includes(u.id);
              return `
                <div class="live-room">
                  <div class="room-icon">🎙️</div>
                  <div class="room-info">
                    <strong>${esc(r.title)}</strong>
                    <span><i class="live-dot"></i>${(r.participants || []).length} listening • ${esc(r.hostName)}</span>
                  </div>
                  ${joined
                    ? `<button type="button" class="join-button joined" data-open-room="${esc(r.id)}">${esc(t('open', 'Open'))}</button>`
                    : `<button type="button" class="join-button" data-join-room="${esc(r.id)}">${requested ? esc(t('requested', 'Requested ⏳')) : esc(t('join', 'Join'))}</button>`
                  }
                </div>
              `;
            }).join('')}
            <button type="button" class="start-room" id="openCreateRoomBtn">${esc(t('start_room', '+ Start a Baithak Room'))}</button>
          </div>

          <div class="rail-card">
            <div class="rail-card-head">
              <div><p class="eyebrow">COMMUNITIES</p><h2>${esc(t('your_circles', 'Your Circles'))}</h2></div>
              <button type="button" class="small-link" data-route="circles">${esc(t('explore', 'Explore'))}</button>
            </div>
            ${state.circles.map(c => {
              const joined = (c.members || []).includes(u.id);
              return `
                <div class="circle-row">
                  <div class="circle-icon">${esc(c.icon || '✨')}</div>
                  <div class="grow" style="cursor:pointer" data-open-circle="${esc(c.id)}">
                    <strong>${esc(c.name)}</strong>
                    <span>${(c.members || []).length} members</span>
                  </div>
                  <button type="button" class="join-button" data-toggle-circle="${esc(c.id)}">${joined ? esc(t('joined', 'Joined')) : esc(t('join', 'Join'))}</button>
                </div>
              `;
            }).join('')}
          </div>
        </aside>
      </div>
    `;
  }

  function renderSearch() {
    const u = state.user || {};
    const { users, posts, circles } = state.searchResults;
    return `
      <div class="content-grid single">
        <div class="welcome-row">
          <div>
            <h1>Search: <span>${esc(state.search)}</span></h1>
          </div>
        </div>

        ${state.searchLoading ? `<div class="rail-card"><p style="margin:0;color:var(--muted)">Searching people, posts, and circles…</p></div>` : `
          <div class="rail-card">
            <h2 style="margin-bottom:12px">People (${users.length})</h2>
            ${users.length === 0 ? `<p style="margin:0;color:var(--muted);font-size:13px">No matching people found.</p>` : `
              <div style="display:flex;flex-direction:column;gap:10px">
                ${users.map(person => `
                  <button type="button" class="user-result-card" data-view-user="${esc(person.id)}" style="width:100%;text-align:left">
                    ${avatarHtml(person.name, person.color, 40, resolveAvatar(person.id, person.avatar), resolveAvatarRatio(person.id, person.avatarRatio))}
                    <div style="flex:1;min-width:0">
                      <strong style="display:flex;align-items:center;gap:6px;font-size:14px">${esc(person.name)} ${isVerifiedEntity(person) ? blueTickHtml(15) : ''} ${person.isPrivate ? '<span class="privacy-pill">🔒 Private</span>' : ''}</strong>
                      <span style="display:block;font-size:12px;color:var(--muted)">${esc(person.handle)}${person.bio ? ' • ' + esc(person.bio) : ''}</span>
                    </div>
                    <span class="small-link">View Profile</span>
                  </button>
                `).join('')}
              </div>
            `}
          </div>

          ${circles.length ? `
            <div class="rail-card">
              <h2 style="margin-bottom:10px">Circles (${circles.length})</h2>
              ${circles.map(c => {
                const joined = (c.members || []).includes(u.id);
                return `
                  <div class="circle-row">
                    <div class="circle-icon">${esc(c.icon || '✨')}</div>
                    <div class="grow">
                      <strong>${esc(c.name)}</strong>
                      <span>${(c.members || []).length} members • ${esc(c.description)}</span>
                    </div>
                    <button type="button" class="join-button" data-toggle-circle="${esc(c.id)}">${joined ? 'Joined' : 'Join'}</button>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}

          <div>
            <h2 style="margin:0 0 12px;font-family:'Playfair Display',serif">Posts (${posts.length})</h2>
            ${posts.length === 0 ? `<div class="rail-card"><p style="margin:0;color:var(--muted);font-size:13px">No matching posts found.</p></div>` : posts.map(p => renderPostCard(p, u)).join('')}
          </div>
        `}
      </div>
    `;
  }

  function renderUserProfile() {
    const u = state.user || {};
    if (state.viewingProfileLoading || !state.viewingProfile) {
      return `
        <div class="content-grid single">
          <div class="rail-card"><p style="margin:0;color:var(--muted)">Loading profile…</p></div>
        </div>
      `;
    }
    const pUser = state.viewingProfile;
    const posts = state.viewingProfilePosts || [];
    const followersCount = typeof pUser.followersCount === 'number' ? pUser.followersCount : (pUser.followers || []).length;
    const followingCount = typeof pUser.followingCount === 'number' ? pUser.followingCount : (pUser.following || []).length;
    const followBtnClass = (state.viewingProfileFollowing || state.viewingProfileRequested) ? 'btn-outline' : 'btn-teal';
    const followBtnLabel = state.viewingProfileFollowing
      ? 'Following ✓'
      : (state.viewingProfileRequested ? 'Requested ⏳' : (pUser.isPrivate ? 'Request Follow' : 'Follow'));
    return `
      <div class="content-grid single">
        <div class="rail-card">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:16px;min-width:0">
              ${avatarHtml(pUser.name, pUser.color, 72, resolveAvatar(pUser.id, pUser.avatar), resolveAvatarRatio(pUser.id, pUser.avatarRatio))}
              <div style="min-width:0">
                <h2 style="margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap">${esc(pUser.name)} ${isVerifiedEntity(pUser) ? blueTickHtml(18) : ''} ${pUser.isPrivate ? '<span class="privacy-pill">🔒 Private</span>' : '<span class="privacy-pill public">🌐 Public</span>'}</h2>
                <div style="color:var(--muted);font-size:13px">${esc(pUser.handle)}</div>
                <div class="profile-stats">
                  <span><b>${posts.length}</b> Posts</span>
                  <button type="button" class="stat-btn" data-open-follow-list="followers" data-follow-scope="user"><b>${followersCount}</b> Followers</button>
                  <button type="button" class="stat-btn" data-open-follow-list="following" data-follow-scope="user"><b>${followingCount}</b> Following</button>
                </div>
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button type="button" class="btn btn-sm ${followBtnClass}" data-toggle-follow="${esc(pUser.id)}">
                ${followBtnLabel}
              </button>
              <button type="button" class="btn btn-sm btn-outline" data-message-user="${esc(pUser.id)}">
                <i data-lucide="send"></i><span>Message</span>
              </button>
            </div>
          </div>
          ${pUser.bio ? `<p style="margin:16px 0 0;font-size:14px;line-height:1.55">${esc(pUser.bio)}</p>` : ''}
        </div>

        <div>
          <h2 style="margin:0 0 12px;font-family:'Playfair Display',serif">Posts by ${esc(pUser.name.split(' ')[0])}</h2>
          ${pUser.isPrivate && !state.viewingProfileCanView ? `
            <div class="rail-card private-lock-card">
              <strong style="display:block;font-size:15px;margin-bottom:4px">🔒 This account is private</strong>
              <p style="margin:0;color:var(--muted);font-size:13px">Follow ${esc(pUser.name.split(' ')[0])} to see their posts and stories once your request is accepted.</p>
            </div>
          ` : (posts.length === 0 ? `<div class="rail-card"><p style="margin:0;color:var(--muted)">No public posts yet.</p></div>` : posts.map(p => renderPostCard(p, u)).join(''))}
        </div>
      </div>
    `;
  }

  function renderRoomHeaderHtml(room, canControl, roomPlaying) {
    const u = state.user || {};
    const isHost = room.hostId === u.id;
    const isJoined = (room.participants || []).includes(u.id);
    const perm = room ? (room.musicPermission || 'everyone') : 'everyone';
    const permLabels = { host_only: 'Only Admin', moderators: 'Moderators', everyone: 'Everyone' };
    const remStr = room.expiresAtMs ? formatCountdown(room.expiresAtMs) : '';
    return `
      <div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-sm btn-outline" id="backToRoomsBtn">← Back to Rooms</button>
          <span style="color:var(--teal);font-weight:800;font-size:11px">● SYNCED PARTY • ${esc(permLabels[perm] || 'Everyone')} • ${(room.participants || []).length} joined ${room.requireApproval ? '• 🔒 Approval' : ''}</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px">
          <h2 style="margin:0;font-family:'Playfair Display',serif">${esc(room.title)}</h2>
          ${remStr ? `<span class="privacy-pill" id="roomCountdownBadge">⏱ ${esc(remStr)}</span>` : ''}
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" class="btn btn-sm btn-outline" data-share-room="${esc(room.id)}" title="Copy room invite link">Share Room</button>
        ${isJoined
          ? `<button type="button" class="btn btn-sm btn-danger-outline" data-leave-room="${esc(room.id)}">${esc(t('leave_room', 'Leave Room'))}</button>`
          : `<button type="button" class="btn btn-sm btn-teal" data-join-room="${esc(room.id)}">${esc(t('join_room', 'Join Room'))}</button>`
        }
        ${isHost ? `<button type="button" class="btn btn-sm btn-danger-outline" data-delete-room="${esc(room.id)}">${esc(t('delete_room', 'Delete Room'))}</button>` : ''}
        ${state.spotifyAuth.connected
          ? `<span class="tier-badge ${state.spotifyAuth.isPremium ? 'premium' : 'free'}">${state.spotifyAuth.isPremium ? 'Spotify Premium ✓' : 'Spotify Free (YouTube)'}</span>`
          : `<button type="button" class="spotify-connect-btn" id="connectSpotifyBtn">Connect Spotify</button>`
        }
        ${isJoined && state.autoplayBlocked && roomPlaying ? `
          <button type="button" class="sync-tap-btn" id="tapToSyncAudioBtn">🔊 Tap to Sync & Listen</button>
        ` : ''}
        ${isJoined && canControl ? `
          ${room.nowPlaying ? `
            <button type="button" class="btn btn-sm btn-outline" id="roomSyncToggleBtn">
              ${roomPlaying ? '⏸ Pause for All' : '▶ Play for All'}
            </button>
          ` : ''}
          <button type="button" class="btn btn-sm btn-teal" id="roomQueueSpotifyBtn">+ Queue Song</button>
        ` : (isJoined ? `
          <span class="mood-chip">Admin controls music — request songs in chat</span>
        ` : '')}
      </div>
    `;
  }

  function renderRoomPartyBarHtml(room, isHost) {
    if (!isHost) return '';
    const u = state.user || {};
    const perm = room.musicPermission || 'everyone';
    const mods = room.moderators || [];
    const participants = room.participants || [];
    const joinReqs = room.joinRequests || [];
    const otherUsers = state.users.filter(x => x.id !== u.id);
    const nonParticipants = otherUsers.filter(x => !participants.includes(x.id));
    return `
      <div class="room-party-bar">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <div style="font-size:12px;font-weight:800;color:var(--ink)">Host Controls</div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="button" class="perm-pill ${room.requireApproval ? 'active' : ''}" id="toggleRoomApprovalBtn">
              ${room.requireApproval ? '🔒 Approval Required' : '🌐 Open Join'}
            </button>
            <select id="roomDurationSelect" style="font-size:11.5px;font-weight:700;padding:5px 10px;border-radius:999px;border:1px solid var(--line-strong);background:var(--paper)">
              <option value="0" ${!room.durationMinutes ? 'selected' : ''}>⏱ No Time Limit</option>
              <option value="15" ${room.durationMinutes === 15 ? 'selected' : ''}>⏱ 15 min session</option>
              <option value="30" ${room.durationMinutes === 30 ? 'selected' : ''}>⏱ 30 min session</option>
              <option value="60" ${room.durationMinutes === 60 ? 'selected' : ''}>⏱ 60 min session</option>
              <option value="120" ${room.durationMinutes === 120 ? 'selected' : ''}>⏱ 2 hr session</option>
            </select>
          </div>
        </div>

        ${joinReqs.length ? `
          <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
            <div style="font-size:11.5px;font-weight:800;color:var(--saffron-ink);margin-bottom:6px">Join Requests (${joinReqs.length})</div>
            <div style="display:flex;flex-direction:column;gap:6px">
              ${joinReqs.map(reqId => {
                const ru = state.users.find(x => x.id === reqId) || { id: reqId, name: 'Member', handle: '' };
                return `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:var(--paper);border-radius:10px;border:1px solid var(--line)">
                    <span style="font-size:12px;font-weight:700">${esc(ru.name)} <small style="color:var(--muted)">${esc(ru.handle || '')}</small></span>
                    <div style="display:flex;gap:6px">
                      <button type="button" class="btn btn-sm btn-teal" data-room-decision="approve" data-target-user="${esc(reqId)}">Approve</button>
                      <button type="button" class="btn btn-sm btn-outline" data-room-decision="decline" data-target-user="${esc(reqId)}">Decline</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
          <div style="font-size:11px;font-weight:700;color:var(--muted);margin-bottom:6px">Members in Room (${participants.length})</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            ${participants.map(pid => {
              const member = state.users.find(x => x.id === pid) || (pid === u.id ? u : { id: pid, name: 'Member' });
              const isSelfHost = pid === u.id;
              return `
                <span class="mod-chip ${isSelfHost ? 'active' : ''}">
                  ${esc(member.name)}${isSelfHost ? ' (Host)' : ''}
                  ${!isSelfHost ? `<button type="button" data-kick-member="${esc(pid)}" title="Kick member" style="margin-left:4px;color:var(--danger);font-weight:800">✕</button>` : ''}
                </span>
              `;
            }).join('')}
          </div>
          ${nonParticipants.length ? `
            <div style="display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap">
              <select id="addRoomMemberSelect" style="font-size:12px;padding:6px 10px;border-radius:10px;border:1px solid var(--line-strong);background:var(--paper);min-width:160px">
                <option value="">+ Add member to room…</option>
                ${nonParticipants.map(m => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.handle)})</option>`).join('')}
              </select>
              <button type="button" class="btn btn-sm btn-teal" id="addRoomMemberBtn">Add</button>
            </div>
          ` : ''}
        </div>

        <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
          <div style="font-size:11px;font-weight:700;color:var(--muted)">Music Permissions</div>
          <div class="perm-pills">
            <button type="button" class="perm-pill ${perm === 'host_only' ? 'active' : ''}" data-room-perm="host_only">Only Me (Admin)</button>
            <button type="button" class="perm-pill ${perm === 'moderators' ? 'active' : ''}" data-room-perm="moderators">Selected Moderators</button>
            <button type="button" class="perm-pill ${perm === 'everyone' ? 'active' : ''}" data-room-perm="everyone">Everyone (Public)</button>
          </div>
          ${perm === 'moderators' ? `
            <div style="margin-top:8px">
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${otherUsers.filter(m => participants.includes(m.id)).map(member => {
                  const isMod = mods.includes(member.id);
                  return `<button type="button" class="mod-chip ${isMod ? 'active' : ''}" data-toggle-room-mod="${esc(member.id)}">${esc(member.name)} ${isMod ? '✓' : '+'}</button>`;
                }).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function renderRoomChatHtml(room) {
    return (room.messages || []).map(m => `
      <div class="room-msg">
        <div class="bubble">
          ${m.userId ? `<button type="button" class="author-link" data-view-user="${esc(m.userId)}"><strong>${esc(m.userName)}</strong></button>` : `<strong>${esc(m.userName)}</strong>`}
          <span style="font-size:10px;color:var(--muted)">${esc(formatLocalTime(m.createdAt, m.time))}</span>
          <div>${esc(m.text)}</div>
        </div>
      </div>
    `).join('');
  }

  function renderRoomParticipantsHtml(activeRoomId) {
    const u = state.user || {};
    return `
      <h3 style="margin-top:0;font-size:14px">All Live Rooms</h3>
      ${state.rooms.map(r => {
        const joined = (r.participants || []).includes(u.id);
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid var(--line);${r.id === activeRoomId ? 'color:var(--teal)' : ''}">
            <div style="min-width:0;flex:1;cursor:pointer" data-open-room="${esc(r.id)}">
              <strong style="display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.title)}</strong>
              <div style="font-size:11px;color:var(--muted)">Host: ${esc(r.hostName)} • ${(r.participants || []).length} here</div>
            </div>
            ${joined
              ? `<button type="button" class="join-button joined" data-leave-room="${esc(r.id)}">Leave</button>`
              : `<button type="button" class="join-button" data-join-room="${esc(r.id)}">Join</button>`
            }
          </div>
        `;
      }).join('')}
    `;
  }

  function renderRooms() {
    const u = state.user || {};
    const activeCandidate = state.activeRoomId ? state.rooms.find(r => r.id === state.activeRoomId) : null;
    const isJoined = !!(activeCandidate && (activeCandidate.participants || []).includes(u.id));
    const room = isJoined ? activeCandidate : null;

    if (room) {
      const isHost = room.hostId === u.id;
      const perm = room.musicPermission || 'everyone';
      const mods = room.moderators || [];
      const canControl = isHost || perm === 'everyone' || (perm === 'moderators' && mods.includes(u.id));
      const pb = room.playback || null;
      const roomPlaying = pb ? !!pb.isPlaying : false;

      lastRoomSignature = getRoomSignature(room, { isHost, canControlMusic: canControl });
      lastRoomMessagesSig = (room.messages || []).map(m => m.id).join(',');

      return `
        <div class="content-grid single">
          <div class="room-view full-room">
            <div class="room-stage">
              <div id="roomHeaderWrap" style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding-bottom:12px;margin-bottom:12px;gap:10px;flex-wrap:wrap">
                ${renderRoomHeaderHtml(room, canControl, roomPlaying)}
              </div>

              <div id="roomNowPlayingWrap">
                ${room.nowPlaying ? renderTrackCard(room.nowPlaying, true) : `<div style="padding:10px 14px;border-radius:12px;background:var(--cream);font-size:12.5px;color:var(--muted);margin-bottom:12px">No track playing yet.${canControl ? ' Queue a song above to start the synced party!' : ''}</div>`}
              </div>

              <div id="roomPartyBarWrap">${renderRoomPartyBarHtml(room, isHost)}</div>

              <div class="room-chat-log" id="roomChatLog">
                ${renderRoomChatHtml(room)}
              </div>
              <form class="comment-input-row" id="roomChatForm">
                <input type="text" id="roomChatInput" placeholder="${canControl ? 'Say something in the room…' : 'Chat or request a song from the admin…'}" required>
                <button class="btn btn-sm btn-teal" type="submit">${esc(t('send', 'Send'))}</button>
              </form>
            </div>
          </div>
        </div>
      `;
    }

    lastRoomSignature = '';
    lastRoomMessagesSig = '';
    return `
      <div class="content-grid single">
        <div class="welcome-row">
          <div>
            <button type="button" class="btn btn-sm btn-outline" data-route="home" style="margin-bottom:8px">← Back</button>
            <h1>${esc(t('baithak_rooms', 'Baithak Rooms'))}</h1>
            <p class="welcome-copy">Join a live listening room to see its chat and synced music.</p>
          </div>
          <button type="button" class="btn btn-teal" id="openCreateRoomBtn">${esc(t('new_room', '+ New Room'))}</button>
        </div>
        ${state.rooms.length === 0 ? `
          <div class="rail-card"><p style="margin:0;color:var(--muted)">No live rooms right now. Start the first Baithak room!</p></div>
        ` : `
          <div class="circles-grid">
            ${state.rooms.map(r => {
              const joined = (r.participants || []).includes(u.id);
              const requested = (r.joinRequests || []).includes(u.id);
              const isHost = r.hostId === u.id;
              const remStr = r.expiresAtMs ? formatCountdown(r.expiresAtMs) : '';
              return `
                <div class="rail-card circle-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
                    <span class="privacy-pill ${r.requireApproval ? '' : 'public'}">${r.requireApproval ? '🔒 Approval' : '🌐 Open'}</span>
                    ${remStr ? `<span class="mood-chip">⏱ ${esc(remStr)}</span>` : ''}
                  </div>
                  <h3 style="margin:0 0 6px">${esc(r.title)}</h3>
                  <p class="circle-card-desc">${esc(r.topic || 'Late Night Chill')} • Host: ${esc(r.hostName)} • ${(r.participants || []).length} joined</p>
                  <div class="circle-card-actions" style="gap:8px;flex-wrap:wrap">
                    ${joined ? `
                      <button type="button" class="btn btn-sm btn-teal" data-open-room="${esc(r.id)}">Enter Room</button>
                    ` : `
                      <button type="button" class="btn btn-sm ${requested ? 'btn-outline' : 'btn-teal'}" data-join-room="${esc(r.id)}">
                        ${requested ? esc(t('requested', 'Requested ⏳')) : esc(t('join_room', 'Join Room'))}
                      </button>
                    `}
                    ${isHost ? `<button type="button" class="btn btn-sm btn-danger-outline" data-delete-room="${esc(r.id)}">Delete</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;
  }

  function updateRoomViewInPlace() {
    const u = state.user || {};
    const room = state.activeRoomId ? state.rooms.find(r => r.id === state.activeRoomId) : null;
    if (!room || !(room.participants || []).includes(u.id)) {
      render();
      return;
    }
    const isHost = room.hostId === u.id;
    const perm = room.musicPermission || 'everyone';
    const mods = room.moderators || [];
    const canControl = isHost || perm === 'everyone' || (perm === 'moderators' && mods.includes(u.id));
    const pb = room.playback || null;
    const roomPlaying = pb ? !!pb.isPlaying : false;

    const newSig = getRoomSignature(room, { isHost, canControlMusic: canControl });
    const newMsgSig = (room.messages || []).map(m => m.id).join(',');

    if (newSig === lastRoomSignature) {
      return;
    }

    const headerEl = document.getElementById('roomHeaderWrap');
    const npEl = document.getElementById('roomNowPlayingWrap');
    const partyEl = document.getElementById('roomPartyBarWrap');
    const chatEl = document.getElementById('roomChatLog');

    if (!headerEl || !chatEl) {
      render();
      return;
    }

    // Check if ONLY messages changed so we don't needlessly touch header/player buttons
    const prevObj = lastRoomSignature ? JSON.parse(lastRoomSignature) : {};
    const curObj = JSON.parse(newSig);
    const metaChanged =
      prevObj.id !== curObj.id ||
      prevObj.title !== curObj.title ||
      prevObj.perm !== curObj.perm ||
      prevObj.reqApp !== curObj.reqApp ||
      prevObj.exp !== curObj.exp ||
      prevObj.joined !== curObj.joined ||
      JSON.stringify(prevObj.mods) !== JSON.stringify(curObj.mods) ||
      JSON.stringify(prevObj.parts) !== JSON.stringify(curObj.parts) ||
      JSON.stringify(prevObj.reqs) !== JSON.stringify(curObj.reqs) ||
      prevObj.trackId !== curObj.trackId ||
      prevObj.playing !== curObj.playing ||
      prevObj.host !== curObj.host ||
      prevObj.ctrl !== curObj.ctrl ||
      prevObj.sp !== curObj.sp;

    if (metaChanged) {
      headerEl.innerHTML = renderRoomHeaderHtml(room, canControl, roomPlaying);
      if (npEl) {
        npEl.innerHTML = room.nowPlaying
          ? renderTrackCard(room.nowPlaying, true)
          : `<div style="padding:10px 14px;border-radius:12px;background:var(--cream);font-size:12.5px;color:var(--muted);margin-bottom:12px">No track playing yet.${canControl ? ' Queue a song above to start the synced party!' : ''}</div>`;
      }
      if (partyEl) partyEl.innerHTML = renderRoomPartyBarHtml(room, isHost);
    }

    if (newMsgSig !== lastRoomMessagesSig) {
      chatEl.innerHTML = renderRoomChatHtml(room);
      chatEl.scrollTop = chatEl.scrollHeight;
      lastRoomMessagesSig = newMsgSig;
    }

    lastRoomSignature = newSig;
  }

  function renderDmHeaderHtml(activePeer) {
    const muted = activePeer ? isDmMuted(activePeer.id) : false;
    return `
      ${activePeer ? `
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <button type="button" class="icon-btn dm-back-btn" id="dmBackBtn" title="All messages" aria-label="Back to messages">
            <i data-lucide="arrow-left"></i>
          </button>
          <button type="button" class="author-link" data-view-user="${esc(activePeer.id)}" title="View profile" style="min-width:0">
            ${avatarHtml(activePeer.name, activePeer.color, 34, resolveAvatar(activePeer.id, activePeer.avatar), resolveAvatarRatio(activePeer.id, activePeer.avatarRatio))}
            <div style="min-width:0">
              <strong style="display:flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(activePeer.name)} ${isVerifiedEntity(activePeer) ? blueTickHtml(14) : ''}</strong>
              <span style="display:block;font-size:11px;color:var(--muted);font-weight:500">${esc(activePeer.handle || '')}</span>
            </div>
          </button>
        </div>
        <button type="button" class="btn btn-sm ${muted ? 'btn-teal' : 'btn-outline'}" id="toggleMuteDmBtn" data-peer-id="${esc(activePeer.id)}" title="${muted ? 'Unmute notifications for this chat' : 'Mute notifications for this chat'}">
          ${muted ? '🔕 Muted' : '🔔 Mute'}
        </button>
      ` : '<strong>Messages</strong>'}
    `;
  }

  function renderDmChatLogHtml() {
    if (!state.dmMessages.length) {
      return `<div style="color:var(--muted);font-size:12.5px;text-align:center;margin:auto">No messages yet. Say salam!</div>`;
    }
    const myId = state.user ? state.user.id : '';
    let prevDay = '';
    const heartSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`;
    const forwardSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>`;
    const trashSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`;

    return state.dmMessages.map(m => {
      const dayLbl = formatMessageDayLabel(m.createdAt);
      const showDivider = dayLbl && dayLbl !== prevDay;
      if (dayLbl) prevDay = dayLbl;
      const isMine = m.fromId === myId;
      const likes = Array.isArray(m.likes) ? m.likes : [];
      const isLiked = myId && likes.includes(myId);
      const isMenuOpen = state.activeMsgMenuId === m.id;
      return `
        ${showDivider ? `<div style="align-self:center;font-size:11px;font-weight:700;color:var(--muted);background:var(--paper);border:1px solid var(--line);padding:3px 10px;border-radius:999px;margin:6px 0">${esc(dayLbl)}</div>` : ''}
        <div class="chat-msg ${isMine ? 'mine' : ''} ${isMenuOpen ? 'actions-open' : ''}" data-msg-id="${esc(m.id)}">
          ${m.forwarded ? `<div class="dm-forwarded-tag">↪ Forwarded</div>` : ''}
          <div>${esc(m.text)}</div>
          <div class="dm-msg-footer">
            <div style="display:flex;align-items:center;gap:6px">
              <span style="font-size:10px;opacity:.72">${esc(formatMessageDateTime(m.createdAt, m.time))}</span>
              ${!isMenuOpen && likes.length ? `<span class="dm-like-pill">${heartSvg} ${likes.length}</span>` : ''}
            </div>
            <div class="dm-msg-actions">
              <button type="button" class="dm-msg-act-btn ${isLiked ? 'liked' : ''}" data-like-msg="${esc(m.id)}" title="${isLiked ? 'Unlike' : 'Like'}" aria-label="${isLiked ? 'Unlike' : 'Like'}">
                ${heartSvg}${likes.length ? ` <span>${likes.length}</span>` : ''}
              </button>
              <button type="button" class="dm-msg-act-btn" data-forward-msg="${esc(m.id)}" title="Forward message" aria-label="Forward message">${forwardSvg}</button>
              ${isMine ? `<button type="button" class="dm-msg-act-btn" data-unsend-msg="${esc(m.id)}" title="Unsend message" aria-label="Unsend message">${trashSvg}</button>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderDmThreadItemsHtml() {
    const myId = state.user ? state.user.id : '';
    const peers = state.users.filter(u => u.id !== myId);
    const q = (state.dmSearch || '').trim().toLowerCase();
    const threads = Array.isArray(state.dmThreads) ? state.dmThreads : [];

    if (q) {
      const matched = peers.filter(p =>
        (p.name || '').toLowerCase().includes(q) || (p.handle || '').toLowerCase().includes(q)
      );
      if (!matched.length) {
        return `<div style="padding:20px 16px;color:var(--muted);font-size:12.5px;text-align:center">No people match "${esc(state.dmSearch)}".</div>`;
      }
      return matched.map(p => {
        const th = threads.find(t => t.peerId === p.id);
        const snippet = th
          ? ((th.lastFromId === myId ? 'You: ' : '') + th.lastText)
          : (p.handle || 'Start a chat');
        const timeStr = th ? formatLocalThreadTime(th.createdAt, th.lastTime) : '';
        return `
          <button type="button" class="thread-row ${state.activePeerId === p.id ? 'active' : ''}" data-select-peer="${esc(p.id)}">
            ${avatarHtml(p.name, p.color, 44, resolveAvatar(p.id, p.avatar), resolveAvatarRatio(p.id, p.avatarRatio))}
            <div class="thread-meta">
              <div class="thread-top">
                <strong style="display:flex;align-items:center;gap:5px">${esc(p.name)} ${isVerifiedEntity(p) ? blueTickHtml(14) : ''}</strong>
                ${timeStr ? `<span class="thread-time">${esc(timeStr)}</span>` : ''}
              </div>
              <span class="thread-preview">${esc(snippet)}</span>
            </div>
          </button>
        `;
      }).join('');
    }

    const displayThreads = [...threads];
    if (state.activePeerId && !displayThreads.some(t => t.peerId === state.activePeerId)) {
      displayThreads.unshift({
        peerId: state.activePeerId,
        lastText: 'New conversation',
        lastFromId: '',
        lastTime: '',
        createdAt: null
      });
    }

    if (!displayThreads.length) {
      return `
        <div style="padding:26px 18px;text-align:center">
          <div style="font-size:28px;margin-bottom:6px">💬</div>
          <strong style="display:block;font-size:13.5px;margin-bottom:4px">No recent chats yet</strong>
          <p style="margin:0 0 12px;color:var(--muted);font-size:12px">Search a person above to send your first message.</p>
          ${peers.slice(0, 4).map(p => `
            <button type="button" class="thread-row" data-select-peer="${esc(p.id)}" style="text-align:left">
              ${avatarHtml(p.name, p.color, 36, resolveAvatar(p.id, p.avatar), resolveAvatarRatio(p.id, p.avatarRatio))}
              <div class="thread-meta">
                <div class="thread-top"><strong>${esc(p.name)}</strong></div>
                <span class="thread-preview">Tap to message ${esc(p.handle)}</span>
              </div>
            </button>
          `).join('')}
        </div>
      `;
    }

    return displayThreads.map(th => {
      const p = peers.find(x => x.id === th.peerId);
      if (!p) return '';
      const snippet = (th.lastFromId === myId ? 'You: ' : '') + (th.lastText || '');
      const timeStr = formatLocalThreadTime(th.createdAt, th.lastTime);
      const unread = !isDmMuted(p.id) && isDmThreadUnread(th);
      const muted = isDmMuted(p.id);
      return `
        <button type="button" class="thread-row ${state.activePeerId === p.id ? 'active' : ''}" data-select-peer="${esc(p.id)}">
          ${avatarHtml(p.name, p.color, 44, resolveAvatar(p.id, p.avatar), resolveAvatarRatio(p.id, p.avatarRatio))}
          <div class="thread-meta">
            <div class="thread-top">
              <strong style="display:flex;align-items:center;gap:5px;${unread ? 'color:var(--teal)' : ''}">${esc(p.name)} ${isVerifiedEntity(p) ? blueTickHtml(14) : ''}${muted ? ' <span title="Muted" style="font-size:11px;opacity:.7">🔕</span>' : ''}</strong>
              <div style="display:flex;align-items:center;gap:6px">
                ${unread ? '<span class="dm-unread-dot" title="Unread"></span>' : ''}
                ${timeStr ? `<span class="thread-time">${esc(timeStr)}</span>` : ''}
              </div>
            </div>
            <span class="thread-preview" style="${unread ? 'font-weight:700;color:var(--ink)' : ''}">${esc(snippet)}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function renderMessages() {
    const myId = state.user ? state.user.id : '';
    const peers = state.users.filter(u => u.id !== myId);
    const activePeer = state.activePeerId ? peers.find(p => p.id === state.activePeerId) || null : null;
    lastDmSignature = (state.activePeerId || '') + '|' + state.dmMessages.map(m => `${m.id}:${(m.likes || []).length}`).join(',');

    return `
      <div class="content-grid single">
        <div class="messages-layout ${activePeer ? 'has-active-chat' : ''}">
          <div class="thread-list" id="dmThreadList">
            <div class="dm-list-head">
              <div>
                <strong>${esc(t('messages', 'Messages'))}</strong>
                <span style="display:block;font-size:11px;color:var(--muted)">${esc((state.user && state.user.handle) || '')}</span>
              </div>
            </div>
            <div class="dm-search-box">
              <i data-lucide="search"></i>
              <input type="text" id="dmSearchInput" placeholder="${esc(t('search_dms', 'Search chats or people…'))}" value="${esc(state.dmSearch)}">
            </div>
            <div class="dm-thread-items" id="dmThreadItems">
              ${renderDmThreadItemsHtml()}
            </div>
          </div>
          <div class="chat-panel">
            ${activePeer ? `
              <div id="dmChatHeader" style="padding:12px 16px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px;justify-content:space-between">
                ${renderDmHeaderHtml(activePeer)}
              </div>
              <div class="chat-log" id="dmChatLog">
                ${renderDmChatLogHtml()}
              </div>
              <form class="chat-compose" id="dmForm" autocomplete="off">
                <input type="text" id="dmInput" name="baithak_dm_msg" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-autocomplete="none" placeholder="Message ${esc(activePeer.name.split(' ')[0])}…" required>
                <button class="btn btn-sm btn-teal" type="submit">Send</button>
              </form>
            ` : `
              <div class="dm-empty-panel">
                <div class="dm-empty-icon"><i data-lucide="send"></i></div>
                <h3 style="margin:0 0 6px;font-family:'Playfair Display',serif;font-size:20px">${esc(t('your_messages', 'Your Messages'))}</h3>
                <p style="margin:0 0 16px;color:var(--muted);font-size:13px;max-width:290px">
                  Select a recent conversation on the left or search someone to start a new chat.
                </p>
                <button type="button" class="btn btn-sm btn-teal" id="focusDmSearchBtn">${esc(t('new_message', 'New Message'))}</button>
              </div>
            `}
          </div>
        </div>
      </div>
    `;
  }

  function updateMessagesViewInPlace() {
    const myId = state.user ? state.user.id : '';
    const peers = state.users.filter(u => u.id !== myId);
    const activePeer = state.activePeerId ? peers.find(p => p.id === state.activePeerId) || null : null;
    const itemsEl = document.getElementById('dmThreadItems');
    if (itemsEl) {
      itemsEl.innerHTML = renderDmThreadItemsHtml();
    }
    const header = document.getElementById('dmChatHeader');
    if (header) {
      header.innerHTML = renderDmHeaderHtml(activePeer);
      if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 2.1 }, nameAttr: 'data-lucide' });
    }
    const log = document.getElementById('dmChatLog');
    if (log) {
      log.innerHTML = renderDmChatLogHtml();
      log.scrollTop = log.scrollHeight;
    }
  }

  function renderCircles() {
    const u = state.user || {};
    const activeCircle = state.activeCircleId
      ? state.circles.find(c => c.id === state.activeCircleId)
      : null;

    if (activeCircle) {
      const joined = (activeCircle.members || []).includes(u.id);
      const circlePosts = state.posts.filter(p => (p.circle || '').toLowerCase() === (activeCircle.name || '').toLowerCase());
      return `
        <div class="content-grid single">
          <div class="rail-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px">
              <button type="button" class="btn btn-sm btn-outline" id="backToCirclesBtn">← All Circles</button>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-sm ${joined ? 'btn-outline' : 'btn-teal'}" data-toggle-circle="${esc(activeCircle.id)}">
                  ${joined ? 'Joined ✓' : 'Join Circle'}
                </button>
                <button type="button" class="btn btn-sm btn-teal" id="openCircleComposerBtn">+ Post in Circle</button>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
              <div class="circle-icon" style="width:52px;height:52px;font-size:24px">${esc(activeCircle.icon || '✨')}</div>
              <div>
                <h2 style="margin:0">${esc(activeCircle.name)}</h2>
                <div style="font-size:12px;color:var(--muted)">${(activeCircle.members || []).length} members • ${esc(activeCircle.description)}</div>
              </div>
            </div>
          </div>

          <div>
            <h2 style="margin:0 0 12px;font-family:'Playfair Display',serif">Posts in ${esc(activeCircle.name)}</h2>
            ${circlePosts.length === 0
              ? `<div class="rail-card"><p style="margin:0;color:var(--muted)">No posts in this circle yet. Start the conversation!</p></div>`
              : circlePosts.map(p => renderPostCard(p, u)).join('')}
          </div>
        </div>
      `;
    }

    return `
      <div class="content-grid single">
        <div class="welcome-row">
          <div>
            <h1>${esc(t('circles_title', 'Baithak Circles'))}</h1>
            <p class="welcome-copy">Join communities, create your own circle, or post directly inside a topic.</p>
          </div>
          <button type="button" class="btn btn-teal" id="openCreateCircleBtn">${esc(t('new_circle', '+ New Circle'))}</button>
        </div>
        <div class="circles-grid">
          ${state.circles.map(c => {
            const joined = (c.members || []).includes(u.id);
            return `
              <div class="rail-card circle-card">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
                  <div style="font-size:28px">${esc(c.icon)}</div>
                  <span class="mood-chip">${(c.members || []).length} members</span>
                </div>
                <h3 style="margin:0 0 6px;cursor:pointer" data-open-circle="${esc(c.id)}">${esc(c.name)}</h3>
                <p class="circle-card-desc">${esc(c.description)}</p>
                <div class="circle-card-actions" style="gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn btn-sm btn-outline" data-open-circle="${esc(c.id)}">${esc(t('open', 'Open'))}</button>
                  <button type="button" class="btn btn-sm ${joined ? 'btn-outline' : 'btn-teal'}" data-toggle-circle="${esc(c.id)}">
                    ${joined ? 'Joined ✓' : 'Join Circle'}
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderBookmarks() {
    const u = state.user || {};
    const list = state.savedPosts.length
      ? state.savedPosts
      : state.posts.filter(p => (p.savedBy || []).includes(u.id));
    return `
      <div class="content-grid single">
        <div class="welcome-row">
          <div>
            <h1>${esc(t('bookmarks_title', 'Saved Bookmarks'))}</h1>
            <p class="welcome-copy">Your saved posts and tracks collected in one folder.</p>
          </div>
        </div>
        ${state.savedLoading && list.length === 0 ? `
          <div class="rail-card"><p style="margin:0;color:var(--muted)">Loading saved posts…</p></div>
        ` : list.length === 0 ? `
          <div class="rail-card"><p style="margin:0;color:var(--muted)">${esc(t('bookmarks_empty', 'No saved posts yet. Tap 🔖 on any post to bookmark it here.'))}</p></div>
        ` : list.map(p => renderPostCard(p, u)).join('')}
      </div>
    `;
  }

  function renderNotifications() {
    const u = state.user || {};
    const pendingIds = Array.isArray(u.followRequests) ? u.followRequests : [];
    const reqSet = new Set(pendingIds);
    const visibleNotifs = state.notifications.filter(
      n => !(n.type === 'follow_request' && reqSet.has(n.fromUserId))
    );
    return `
      <div class="content-grid single">
        ${pendingIds.length ? `
          <div class="rail-card">
            <div class="rail-card-head">
              <h2>Follow Requests (${pendingIds.length})</h2>
            </div>
            ${pendingIds.map(reqId => {
              const requester = state.users.find(x => x.id === reqId);
              const notif = state.notifications.find(n => n.type === 'follow_request' && n.fromUserId === reqId);
              const rName = (requester && requester.name) || (notif && notif.fromName) || 'Baithak Member';
              const rHandle = (requester && requester.handle) || (notif && notif.fromHandle) || '';
              const rColor = (requester && requester.color) || '#0E8A8C';
              return `
                <div class="follow-req-row">
                  <button type="button" class="author-link" data-view-user="${esc(reqId)}">
                    ${avatarHtml(rName, rColor, 40, resolveAvatar(reqId, requester && requester.avatar), resolveAvatarRatio(reqId, requester && requester.avatarRatio))}
                    <div>
                      <strong style="display:block;font-size:13.5px">${esc(rName)}</strong>
                      <span style="display:block;font-size:11.5px;color:var(--muted)">${esc(rHandle)}</span>
                    </div>
                  </button>
                  <div class="follow-req-actions">
                    <button type="button" class="btn btn-sm btn-teal" data-respond-follow="accept" data-requester-id="${esc(reqId)}">Accept</button>
                    <button type="button" class="btn btn-sm btn-outline" data-respond-follow="decline" data-requester-id="${esc(reqId)}">Decline</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : ''}

        <div class="rail-card">
          <div class="rail-card-head">
            <h2>Notifications</h2>
            <button type="button" class="small-link" id="markReadBtn">Mark all read</button>
          </div>
          ${visibleNotifs.length === 0 ? `<p style="margin:10px 0 0;color:var(--muted);font-size:13px">No notifications yet.</p>` : visibleNotifs.map(n => `
            <div style="padding:12px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:12px">
              <span style="${n.unread ? 'font-weight:700' : ''}">${n.unread ? '<span style="color:var(--saffron);margin-right:6px">●</span>' : ''}${esc(n.text)}</span>
              <small style="color:var(--muted);white-space:nowrap">${esc(formatMessageDateTime(n.createdAt, n.time))}</small>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderProfile() {
    const u = state.user || {};
    const paletteColors = ['#0E8A8C', '#F2A93B', '#137A63', '#266D8A', '#D98A1E'];
    const currentColor = u.color || '#0E8A8C';
    const myPosts = state.posts.filter(p => p.isMine || p.authorId === u.id);
    const reqCount = (u.followRequests || []).length;
    return `
      <div class="content-grid single">
        ${reqCount ? `
          <div class="rail-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:linear-gradient(135deg, var(--teal-soft), var(--saffron-soft))">
            <div>
              <strong style="font-size:14px">You have ${reqCount} pending follow ${reqCount === 1 ? 'request' : 'requests'}</strong>
              <span style="display:block;font-size:12px;color:var(--muted)">Review and accept or decline people wanting to follow your private account.</span>
            </div>
            <button type="button" class="btn btn-sm btn-teal" data-route="notifications">Review Requests</button>
          </div>
        ` : ''}

        <div class="rail-card">
          <div class="rail-card-head" style="margin-bottom:14px">
            <h2>${esc(t('profile_settings', 'Profile & Settings'))}</h2>
            <span class="privacy-pill ${u.isPrivate ? '' : 'public'}">${u.isPrivate ? '🔒 Private Account' : '🌐 Public Account'}</span>
          </div>
          <div style="display:flex;align-items:center;gap:16px;margin-bottom:18px;flex-wrap:wrap">
            ${avatarHtml(u.name, currentColor, 72, u.avatar, u.avatarRatio)}
            <div style="min-width:0;flex:1">
              <h3 style="margin:0;display:flex;align-items:center;gap:6px;flex-wrap:wrap">${esc(u.name)} ${isVerifiedEntity(u) ? blueTickHtml(16) : ''}</h3>
              <div style="color:var(--muted);font-size:13px;word-break:break-word">${esc(u.handle)}</div>
              <div class="profile-stats">
                <span><b>${myPosts.length}</b> Posts</span>
                <button type="button" class="stat-btn" data-open-follow-list="followers" data-follow-scope="self"><b>${(u.followers || []).length}</b> Followers</button>
                <button type="button" class="stat-btn" data-open-follow-list="following" data-follow-scope="self"><b>${(u.following || []).length}</b> Following</button>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px">
                <label class="btn btn-sm btn-outline" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px">
                  <i data-lucide="camera"></i>
                  <span id="avatarUploadLabel">${u.avatar ? 'Change Photo' : 'Upload Photo'}</span>
                  <input type="file" id="profileAvatarFile" accept="image/*" class="hidden">
                </label>
                ${u.avatar ? `<button type="button" class="btn btn-sm btn-outline" id="openAdjustAvatarBtn">Adjust / Crop</button>` : ''}
                ${u.avatar ? `<button type="button" class="btn btn-sm btn-outline" id="removeAvatarBtn" style="color:var(--danger)">Remove Photo</button>` : ''}
              </div>
            </div>
          </div>
          <form id="profileForm">
            <div class="field"><label>Display Name</label><input type="text" name="name" value="${esc(u.name)}" required></div>
            <div class="field"><label>Bio</label><textarea name="bio" rows="3">${esc(u.bio || '')}</textarea></div>
            <div class="field">
              <label>Accent Color</label>
              <div class="color-swatches">
                ${paletteColors.map(c => `
                  <button type="button" class="color-swatch ${currentColor.toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-pick-color="${c}" style="background:${c}"></button>
                `).join('')}
              </div>
              <input type="hidden" name="color" id="profileColorInput" value="${esc(currentColor)}">
            </div>
            <button class="btn btn-teal" type="submit">Save Profile</button>
          </form>
        </div>

        <div class="rail-card">
          <h2 style="margin-bottom:6px">${esc(t('preferences', 'Preferences'))}</h2>
          <div class="settings-row">
            <div>
              <strong style="display:block;font-size:14px">Email Address</strong>
              <span style="font-size:11.5px;color:var(--muted);display:block;margin-top:2px;word-break:break-word">${esc(maskEmail(u.email || ''))} (Hidden from profile)</span>
            </div>
            <button type="button" class="btn btn-sm btn-outline" id="openChangeEmailBtn">Change Email</button>
          </div>
          <div class="settings-row">
            <div>
              <strong style="display:block;font-size:14px">Account Privacy</strong>
              <span style="font-size:11.5px;color:var(--muted);display:block;margin-top:2px">
                ${u.isPrivate ? 'Private: Only approved followers can see your posts & stories.' : 'Public: Anyone on Baithak can see your posts & follow you directly.'}
              </span>
            </div>
            <button type="button" class="btn btn-sm ${u.isPrivate ? 'btn-teal' : 'btn-outline'}" id="togglePrivacyBtn">
              ${u.isPrivate ? '🔒 Private (Make Public)' : '🌐 Public (Make Private)'}
            </button>
          </div>
          <div class="settings-row">
            <div><strong style="display:block;font-size:14px">Appearance</strong></div>
            <button type="button" class="btn btn-sm btn-outline" id="settingsThemeBtn">
              <i data-lucide="${state.theme === 'dark' ? 'sun' : 'moon'}"></i>
              <span>${state.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
          <div class="settings-row">
            <div><strong style="display:block;font-size:14px">Language</strong></div>
            <button type="button" class="btn btn-sm btn-outline" id="settingsLangBtn">
              <i data-lucide="globe"></i>
              <span>${state.lang === 'en' ? 'اردو' : 'English'}</span>
            </button>
          </div>
          <div class="settings-row">
            <div>
              <strong style="display:block;font-size:14px">Spotify Account</strong>
              ${state.spotifyAuth.connected ? `
                <span class="tier-badge ${state.spotifyAuth.isPremium ? 'premium' : 'free'}" style="margin-top:4px">
                  ${esc(state.spotifyAuth.displayName || 'Connected')} • ${state.spotifyAuth.isPremium ? 'Premium (Full Spotify SDK)' : 'Free (YouTube Playback)'}
                </span>
              ` : `
                <span style="font-size:11.5px;color:var(--muted);display:block;margin-top:2px">Link Spotify to unlock Premium full-track SDK playback</span>
              `}
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              ${state.spotifyAuth.connected ? `
                <button type="button" class="btn btn-sm btn-outline" id="connectSpotifyBtn">Switch</button>
                <button type="button" class="btn btn-sm btn-danger-outline" id="disconnectSpotifyBtn">Disconnect</button>
              ` : `
                <button type="button" class="spotify-connect-btn" id="connectSpotifyBtn">Connect Spotify</button>
              `}
            </div>
          </div>
          <div class="settings-row">
            <div><strong style="display:block;font-size:14px">Saved Posts</strong></div>
            <button type="button" class="btn btn-sm btn-outline" data-route="bookmarks">
              <i data-lucide="bookmark"></i>
              <span>${esc(t('nav_bookmarks', 'Bookmarks'))}</span>
            </button>
          </div>
          <div class="settings-row">
            <div>
              <strong style="display:block;font-size:14px">Account</strong>
              <span style="font-size:11.5px;color:var(--muted);display:block;margin-top:2px">Log out, temporarily deactivate, or permanently delete</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-outline" id="openManageAccountBtn">Deactivate / Delete</button>
              <button type="button" class="btn btn-sm btn-danger-outline" id="settingsLogoutBtn">
                <i data-lucide="log-out"></i>
                <span>${esc(t('log_out', 'Log out'))}</span>
              </button>
            </div>
          </div>
        </div>

        <div>
          <h2 style="margin:0 0 12px;font-family:'Playfair Display',serif">Your Posts</h2>
          ${myPosts.length === 0 ? `<div class="rail-card"><p style="margin:0;color:var(--muted)">You haven't posted yet.</p></div>` : myPosts.map(p => renderPostCard(p, u)).join('')}
        </div>
      </div>
    `;
  }

  function updateClipUiFromSelectedTrack() {
    const t = state.selectedTrack;
    if (!t) return;
    const maxDur = getTrackDurationSec(t);
    const startSec = Math.max(0, Math.min(maxDur - 3, Number(t.startSec ?? 0)));
    const endSec = Math.max(startSec + 3, Math.min(maxDur, Number(t.endSec ?? Math.min(30, maxDur))));
    t.startSec = startSec;
    t.endSec = endSec;

    const rangeEl = document.getElementById('clipRangeLabel');
    const startLabel = document.getElementById('clipStartLabel');
    const endLabel = document.getElementById('clipEndLabel');
    const fillEl = document.getElementById('clipTimelineFill');
    const startInput = document.getElementById('clipStartInput');
    const endInput = document.getElementById('clipEndInput');
    const fullBtn = document.querySelector('[data-clip-preset="full"]');

    if (rangeEl) rangeEl.textContent = `${formatSec(startSec)} – ${formatSec(endSec)} (${endSec - startSec}s)`;
    if (startLabel) startLabel.textContent = formatSec(startSec);
    if (endLabel) endLabel.textContent = formatSec(endSec);
    if (fullBtn) fullBtn.textContent = `Full (${formatSec(maxDur)})`;
    if (startInput) {
      startInput.max = String(Math.max(0, maxDur - 3));
      startInput.value = String(startSec);
    }
    if (endInput) {
      endInput.max = String(maxDur);
      endInput.value = String(endSec);
    }
    if (fillEl && maxDur > 0) {
      fillEl.style.left = ((startSec / maxDur) * 100) + '%';
      fillEl.style.width = Math.max(2, ((endSec - startSec) / maxDur) * 100) + '%';
    }
  }

  function renderSpotifyModalParts() {
    const previewEl = document.getElementById('selectedTrackPreview');
    const listEl = document.getElementById('spotifyResultsList');
    const isRoomQueue = state.modal === 'room_spotify';

    if (previewEl) {
      if (!state.selectedTrack) {
        previewEl.innerHTML = '';
      } else {
        const t = state.selectedTrack;
        const maxDur = getTrackDurationSec(t);
        const startSec = Math.max(0, Math.min(maxDur - 3, Number(t.startSec ?? 0)));
        const endSec = Math.max(startSec + 3, Math.min(maxDur, Number(t.endSec ?? Math.min(30, maxDur))));
        t.startSec = startSec;
        t.endSec = endSec;
        const activeSrc = t.source || (state.spotifyAuth.isPremium ? 'spotify' : 'youtube');
        t.source = activeSrc;

        previewEl.innerHTML = `
          <div style="margin-bottom:12px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <span style="font-size:11px;font-weight:700;color:var(--spotify)">SELECTED TRACK</span>
              <button type="button" id="clearSelectedTrackBtn" style="font-size:11px;font-weight:700;color:var(--muted)">Remove</button>
            </div>
            ${renderTrackCard(t, isRoomQueue)}
            <div class="source-switcher">
              <div>
                <div style="font-size:11.5px;font-weight:800">Playback Source</div>
                <div style="font-size:10.5px;color:var(--muted)">
                  ${state.spotifyAuth.isPremium
                    ? 'Spotify Premium linked — choose Spotify or YouTube'
                    : 'Free/Guest users play via YouTube (link Premium for Spotify SDK)'}
                </div>
              </div>
              <div class="source-pills">
                <button type="button" class="source-pill ${activeSrc === 'spotify' ? 'active-spotify' : ''} ${!state.spotifyAuth.isPremium ? 'locked' : ''}" data-pick-source="spotify">
                  Spotify ${state.spotifyAuth.isPremium ? '✓' : '🔒'}
                </button>
                <button type="button" class="source-pill ${activeSrc === 'youtube' ? 'active' : ''}" data-pick-source="youtube">
                  YouTube
                </button>
              </div>
            </div>
            ${!isRoomQueue ? `
              <div class="clip-selector-box">
                <div class="clip-selector-head">
                  <span style="font-size:12px;font-weight:800">Select Song Clip</span>
                  <span class="clip-badge" id="clipRangeLabel">${formatSec(startSec)} – ${formatSec(endSec)} (${endSec - startSec}s)</span>
                </div>
                <div class="clip-timeline-bar">
                  <div class="clip-timeline-fill" id="clipTimelineFill" style="left:${(startSec / maxDur) * 100}%;width:${Math.max(2, ((endSec - startSec) / maxDur) * 100)}%"></div>
                </div>
                <div class="clip-sliders">
                  <div class="clip-slider-col">
                    <label><span>Start Time</span><strong id="clipStartLabel">${formatSec(startSec)}</strong></label>
                    <input type="range" id="clipStartInput" min="0" max="${Math.max(0, maxDur - 3)}" step="1" value="${startSec}">
                  </div>
                  <div class="clip-slider-col">
                    <label><span>End Time</span><strong id="clipEndLabel">${formatSec(endSec)}</strong></label>
                    <input type="range" id="clipEndInput" min="3" max="${maxDur}" step="1" value="${endSec}">
                  </div>
                </div>
                <div style="display:flex;gap:6px;align-items:center;justify-content:space-between;margin-top:8px;flex-wrap:wrap">
                  <div style="display:flex;gap:6px;flex-wrap:wrap">
                    <button type="button" class="small-link" data-clip-preset="15">15s</button>
                    <button type="button" class="small-link" data-clip-preset="30">30s</button>
                    <button type="button" class="small-link" data-clip-preset="full">Full (${formatSec(maxDur)})</button>
                  </div>
                  <button type="button" class="btn btn-sm btn-teal" id="previewSelectedClipBtn">▶ Preview Clip</button>
                </div>
              </div>
            ` : `
              <div style="font-size:11.5px;color:var(--teal);font-weight:700;padding:4px 2px">
                Complete song (${formatSec(maxDur)}) will play synced for everyone in the room.
              </div>
            `}
          </div>
        `;
      }
    }

    if (listEl) {
      if (state.spotifyLoading) {
        listEl.innerHTML = `<div style="padding:14px;text-align:center;font-size:12.5px;color:var(--muted)">Searching music catalog…</div>`;
      } else if (state.spotifyError) {
        listEl.innerHTML = `<div style="padding:14px;text-align:center;font-size:12.5px;color:var(--muted)">${esc(state.spotifyError)}</div>`;
      } else if (state.spotifyResults.length === 0) {
        listEl.innerHTML = `<div style="padding:12px;text-align:center;font-size:12px;color:var(--muted)">Type a song or artist above to search.</div>`;
      } else {
        listEl.innerHTML = state.spotifyResults.map((t, idx) => {
          const isSelected = state.selectedTrack && state.selectedTrack.id === t.id;
          const art = safeUrl(t.albumArt);
          const durStr = t.durationMs > 0 ? ' • ' + formatSec(t.durationMs / 1000) : '';
          return `
            <div class="spotify-track-row ${isSelected ? 'selected' : ''}" data-pick-track="${idx}">
              ${art ? `<img src="${esc(art)}" style="width:38px;height:38px;border-radius:8px;flex:0 0 auto;object-fit:cover">` : `<div style="width:38px;height:38px;border-radius:8px;background:var(--spotify-soft);display:grid;place-items:center;flex:0 0 auto">🎵</div>`}
              <div style="flex:1;min-width:0">
                <strong style="display:block;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</strong>
                <span style="font-size:11px;color:var(--muted);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.artist)}${esc(durStr)}</span>
              </div>
              <button class="btn btn-sm ${isSelected ? 'btn-teal' : 'btn-outline'}" type="button" data-pick-track="${idx}">${isSelected ? 'Selected ✓' : 'Select'}</button>
            </div>
          `;
        }).join('');
      }
    }
  }

  function renderModal() {
    let wrap = document.getElementById('modalMount');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'modalMount';
      document.body.appendChild(wrap);
    }
    const isOpen = !!state.modal;
    document.documentElement.classList.toggle('modal-open', isOpen);
    document.body.classList.toggle('modal-open', isOpen);
    if (!isOpen) {
      wrap.innerHTML = '';
      return;
    }

    if (state.modal === 'composer' || state.modal === 'spotify' || state.modal === 'room_spotify') {
      const isRoomQueue = state.modal === 'room_spotify';
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal">
            <div class="modal-head">
              <h2>${isRoomQueue ? 'Play Full Song in Room Party' : 'Create a Baithak Post'}</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            ${!isRoomQueue ? `
              <div class="field">
                <textarea id="postTextInput" rows="4" placeholder="Write your thought, poetry, or update… #baithak"></textarea>
              </div>
              <div style="display:flex;gap:10px;margin-bottom:10px;align-items:center;flex-wrap:wrap">
                <select id="postMoodSelect" style="background:var(--cream);border:1px solid var(--line);border-radius:10px;padding:8px 12px">
                  <option value="Chill">Chill</option>
                  <option value="Curious">Curious</option>
                  <option value="Focus">Focus</option>
                  <option value="Need Advice">Need Advice</option>
                </select>
                <select id="postCircleSelect" style="background:var(--cream);border:1px solid var(--line);border-radius:10px;padding:8px 12px">
                  <option value="General Baithak">General Baithak</option>
                  ${state.circles.map(c => {
                    const activeCircle = state.activeCircleId ? state.circles.find(x => x.id === state.activeCircleId) : null;
                    const sel = activeCircle && activeCircle.name === c.name ? 'selected' : '';
                    return `<option value="${esc(c.name)}" ${sel}>${esc(c.icon || '✨')} ${esc(c.name)}</option>`;
                  }).join('')}
                </select>
                <label class="btn btn-sm btn-outline" style="cursor:pointer" id="postPhotoLabel">
                  📷 Photo <input type="file" id="postImageFile" accept="image/*" class="hidden">
                </label>
                <label class="btn btn-sm btn-outline" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px" title="Hide your name, handle, and profile on this post">
                  <input type="checkbox" id="postAnonymousCheck" style="accent-color:var(--teal);width:15px;height:15px;margin:0;cursor:pointer">
                  <span>🕶️ Post Anonymously</span>
                </label>
              </div>
              <div id="selectedPhotoWrap"></div>
            ` : ''}

            <div class="field">
              <label>🎵 Search Music Catalog</label>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <input type="text" id="spotifyQueryInput" style="flex:1 1 180px;min-width:0" value="${esc(state.spotifyQuery)}" placeholder="Search song or artist (e.g., Taimour Baig, Kaifi Khalil)…">
                <button class="btn btn-sm btn-spotify" type="button" id="runSpotifySearchBtn">Search</button>
              </div>
            </div>

            <div id="selectedTrackPreview"></div>
            <div id="spotifyResultsList" style="max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;margin-bottom:14px"></div>

            ${!isRoomQueue ? `
              <button type="button" class="btn btn-teal" style="width:100%" id="submitPostBtn">Publish to Baithak</button>
            ` : `
              <button type="button" class="btn btn-teal" style="width:100%" id="submitRoomTrackBtn">Play Full Song Synced in Room</button>
            `}
          </div>
        </div>
      `;
      renderSpotifyModalParts();
      if (!isRoomQueue) renderComposerPhotoPreview();
    } else if (state.modal === 'create_room') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal">
            <div class="modal-head">
              <h2>Start a Live Baithak Room</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <form id="createRoomForm">
              <div class="field"><label>Room Title</label><input type="text" name="title" placeholder="e.g., Late Night Ghazals & Chai" required></div>
              <div class="field"><label>Topic</label><input type="text" name="topic" placeholder="Music, Poetry, Tech…"></div>
              <div class="field">
                <label>Room Access</label>
                <select name="requireApproval">
                  <option value="1" selected>🔒 Admin Approval Required to Join</option>
                  <option value="0">🌐 Open (Anyone can join)</option>
                </select>
              </div>
              <div class="field">
                <label>Session Time Limit</label>
                <select name="durationMinutes">
                  <option value="0">No Time Limit</option>
                  <option value="15">15 Minutes (Auto-expire)</option>
                  <option value="30">30 Minutes (Auto-expire)</option>
                  <option value="60">60 Minutes (Auto-expire)</option>
                  <option value="120">2 Hours (Auto-expire)</option>
                </select>
              </div>
              <div class="field">
                <label>Who can change songs?</label>
                <select name="musicPermission">
                  <option value="host_only">Only Me (Admin)</option>
                  <option value="moderators">Selected Moderators</option>
                  <option value="everyone">Everyone (Public)</option>
                </select>
              </div>
              <button class="btn btn-teal" style="width:100%" type="submit">Go Live</button>
            </form>
          </div>
        </div>
      `;
    } else if (state.modal === 'create_circle') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(440px,100%)">
            <div class="modal-head">
              <h2>Create a Baithak Circle</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <form id="createCircleForm">
              <div class="field"><label>Circle Name</label><input type="text" name="name" placeholder="e.g., Desi Hip-Hop, Chai & Poetry" maxlength="60" required></div>
              <div class="field"><label>Icon (Emoji)</label><input type="text" name="icon" value="✨" maxlength="8"></div>
              <div class="field"><label>Description</label><textarea name="description" rows="3" placeholder="What is this community circle about?" maxlength="200"></textarea></div>
              <button class="btn btn-teal" style="width:100%" type="submit">Create Circle</button>
            </form>
          </div>
        </div>
      `;
    } else if (state.modal === 'forward_message' && state.forwardingMessage) {
      const myId = state.user ? state.user.id : '';
      const peers = state.users.filter(x => x.id !== myId);
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(420px,100%)">
            <div class="modal-head">
              <h2>Forward Message</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <div style="padding:10px 12px;border-radius:12px;background:var(--cream);font-size:12.5px;color:var(--muted);margin-bottom:14px;border:1px solid var(--line)">
              "${esc(state.forwardingMessage.text)}"
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;max-height:280px;overflow-y:auto">
              ${peers.map(p => `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 4px;border-bottom:1px solid var(--line)">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0">
                    ${avatarHtml(p.name, p.color, 34, resolveAvatar(p.id, p.avatar), resolveAvatarRatio(p.id, p.avatarRatio))}
                    <div style="min-width:0">
                      <strong style="display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</strong>
                      <span style="display:block;font-size:11px;color:var(--muted)">${esc(p.handle || '')}</span>
                    </div>
                  </div>
                  <button type="button" class="btn btn-sm btn-teal" data-forward-to-peer="${esc(p.id)}">Send</button>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `;
    } else if (state.modal === 'confirm_delete_room') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(400px,100%)">
            <div class="modal-head">
              <h2>Delete this room?</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <p style="margin:0 0 18px;font-size:13.5px;color:var(--muted)">This will close the live room and remove all chat & playback for everyone.</p>
            <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-outline" id="cancelLogoutModalBtn">Cancel</button>
              <button type="button" class="btn btn-sm btn-danger-outline" id="confirmDeleteRoomBtn">Delete Room</button>
            </div>
          </div>
        </div>
      `;
    } else if (state.modal === 'confirm_delete_post') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(400px,100%)">
            <div class="modal-head">
              <h2>Delete this post?</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <p style="margin:0 0 18px;font-size:13.5px;color:var(--muted)">This post and all its comments will be permanently removed.</p>
            <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-outline" id="cancelDeletePostBtn">Cancel</button>
              <button type="button" class="btn btn-sm btn-danger-outline" id="confirmDeletePostBtn">Delete Post</button>
            </div>
          </div>
        </div>
      `;
    } else if (state.modal === 'confirm_delete_story') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(400px,100%)">
            <div class="modal-head">
              <h2>Delete this story?</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <p style="margin:0 0 18px;font-size:13.5px;color:var(--muted)">This story and its replies will be permanently removed.</p>
            <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-outline" id="cancelDeleteStoryBtn">Cancel</button>
              <button type="button" class="btn btn-sm btn-danger-outline" id="confirmDeleteStoryBtn">Delete Story</button>
            </div>
          </div>
        </div>
      `;
    } else if (state.modal === 'manage_account') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(440px,100%)">
            <div class="modal-head">
              <h2>Deactivate or Delete Account</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <p style="margin:0 0 12px;font-size:13px;color:var(--muted);line-height:1.5">
              <strong>Deactivate:</strong> Temporarily hides your profile and posts until you sign back in.<br>
              <strong>Delete:</strong> Permanently erases your account, posts, messages, and rooms.
            </p>
            ${state.accountActionError ? `<div class="auth-error">${esc(state.accountActionError)}</div>` : ''}
            <form id="manageAccountForm">
              <div class="field">
                <label>Action</label>
                <select name="mode">
                  <option value="deactivate">Temporarily Deactivate Account</option>
                  <option value="delete">Permanently Delete Account</option>
                </select>
              </div>
              <div class="field"><label>Confirm Password</label><input type="password" name="password" placeholder="Enter your current password" required></div>
              <button class="btn btn-danger-outline" style="width:100%" type="submit">Continue</button>
            </form>
          </div>
        </div>
      `;
    } else if (state.modal === 'create_story') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal">
            <div class="modal-head">
              <h2>Share a Story (24h)</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <form id="createStoryForm">
              <div class="field"><label>Story Caption</label><input type="text" name="caption" placeholder="Write a quick update or verse…"></div>
              <div class="field">
                <label>Optional Photo</label>
                <input type="file" id="storyImageFile" accept="image/*">
              </div>
              <button class="btn btn-teal" style="width:100%" type="submit">Share Story</button>
            </form>
          </div>
        </div>
      `;
    } else if (state.modal === 'view_story') {
      const orderedStories = getOrderedStoriesForNavigation();
      const idx = orderedStories.findIndex(x => x.id === state.viewingStoryId);
      const s = orderedStories[idx] || orderedStories[0];
      if (!s) {
        state.modal = null;
        document.documentElement.classList.remove('modal-open');
        document.body.classList.remove('modal-open');
        wrap.innerHTML = '';
        return;
      }
      const userGroup = getGroupedStories().find(g => g.userId === s.userId);
      const userStories = userGroup ? userGroup.stories : [s];
      const userStoryIdx = Math.max(0, userStories.findIndex(x => x.id === s.id));
      const u = state.user || {};
      const isAuthor = s.userId === u.id;
      const likes = Array.isArray(s.likes) ? s.likes : [];
      const isLiked = likes.includes(u.id);
      const replies = Array.isArray(s.replies) ? s.replies : [];
      const rawViewers = Array.isArray(s.seenBy) ? s.seenBy : [];
      const viewers = rawViewers.filter(id => id !== s.userId);
      const viewerUsers = viewers.map(id => state.users.find(x => x.id === id) || { id, name: 'Baithak Member', handle: '', color: '#0E8A8C' });
      const timeLabel = s.createdAt ? formatLocalTime(s.createdAt, 'Just now') : 'Story';
      const remLabel = s.expiresAtMs ? formatCountdown(s.expiresAtMs) : '';

      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal">
            ${userStories.length > 0 ? `
              <div class="story-partitions" aria-label="Story progress">
                ${userStories.map((st, pIdx) => `
                  <button type="button"
                    class="story-partition ${pIdx < userStoryIdx ? 'done' : (pIdx === userStoryIdx ? 'active' : '')}"
                    data-jump-story="${esc(st.id)}"
                    title="Story ${pIdx + 1} of ${userStories.length}"></button>
                `).join('')}
              </div>
            ` : ''}
            <div class="modal-head">
              <button type="button" class="author-link" data-view-user="${esc(s.userId)}" style="min-width:0">
                ${avatarHtml(s.userName, s.userColor || '#0E8A8C', 40, resolveAvatar(s.userId, s.userAvatar), resolveAvatarRatio(s.userId, s.userAvatarRatio))}
                <div style="min-width:0">
                  <strong style="display:block;font-size:15px">${esc(s.userName)}${userStories.length > 1 ? ` <small style="font-weight:700;color:var(--teal);font-size:11px">(${userStoryIdx + 1}/${userStories.length})</small>` : ''}</strong>
                  <span style="font-size:11px;color:var(--muted)">${esc(timeLabel)}${remLabel ? ' • ⏱ ' + esc(remLabel) : ''}</span>
                </div>
              </button>
              <div style="display:flex;gap:6px;align-items:center">
                ${isAuthor ? `<button type="button" class="icon-btn" id="deleteStoryBtn" data-story-id="${esc(s.id)}" title="Delete story" style="color:var(--danger)">🗑️</button>` : ''}
                <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
              </div>
            </div>

            <div style="padding:26px 20px;border-radius:18px;background:linear-gradient(135deg, var(--teal-btn), #111A1B);color:#FAF6EE;font-size:17px;line-height:1.6;text-align:center;margin-bottom:12px">
              ${s.image && safeUrl(s.image) ? `<img src="${esc(safeUrl(s.image))}" style="max-height:240px;border-radius:12px;margin-bottom:12px;display:block;margin-inline:auto">` : ''}
              ${s.caption ? `<div>${esc(s.caption)}</div>` : ''}
            </div>

            <div class="story-actions-bar">
              <button type="button" class="story-action-btn ${isLiked ? 'liked' : ''}" data-like-story="${esc(s.id)}">
                ${isLiked ? '♥' : '♡'} <span>${likes.length}</span>
              </button>
              ${isAuthor ? `
                <button type="button" class="story-action-btn" id="toggleStoryViewersBtn">
                  👁️ <span>${viewers.length} ${viewers.length === 1 ? 'view' : 'views'}</span>
                </button>
              ` : ''}
              <span class="story-action-btn" style="cursor:default">
                💬 <span>${replies.length}</span>
              </span>
            </div>

            ${isAuthor && state.showStoryViewers ? `
              <div class="story-viewers-box" id="storyViewersBox">
                <div style="font-size:11.5px;font-weight:800;margin-bottom:6px;color:var(--muted)">Viewed by (${viewerUsers.length})</div>
                ${viewerUsers.length === 0 ? `<div style="font-size:12px;color:var(--muted)">No views from others yet.</div>` : viewerUsers.map(vu => `
                  <div style="display:flex;align-items:center;gap:8px;padding:4px 0">
                    ${avatarHtml(vu.name, vu.color, 26, resolveAvatar(vu.id, vu.avatar), resolveAvatarRatio(vu.id, vu.avatarRatio))}
                    <span style="font-size:12.5px;font-weight:600">${esc(vu.name)}</span>
                    <small style="color:var(--muted)">${esc(vu.handle || '')}</small>
                  </div>
                `).join('')}
              </div>
            ` : ''}

            <div class="story-replies-list" id="storyRepliesList">
              ${replies.map(r => `
                <div class="comment-row" style="padding:3px 0">
                  <div class="bubble">
                    ${r.userId ? `<button type="button" class="author-link" data-view-user="${esc(r.userId)}"><strong>${esc(r.userName)}</strong></button>` : `<strong>${esc(r.userName)}</strong>`}
                    <span style="color:var(--muted);font-size:10.5px">${esc(formatLocalTime(r.createdAt, r.time))}</span>
                    <p style="margin:2px 0 0">${esc(r.text)}</p>
                  </div>
                </div>
              `).join('')}
            </div>

            <form class="comment-input-row" id="replyStoryForm" data-story-id="${esc(s.id)}" style="margin-bottom:12px">
              <input type="text" id="storyReplyInput" placeholder="Reply to ${esc(s.userName.split(' ')[0])}'s story…" required>
              <button class="btn btn-sm btn-teal" type="submit">${esc(t('send', 'Send'))}</button>
            </form>

            <div style="display:flex;justify-content:space-between;gap:10px">
              <button type="button" class="btn btn-sm btn-outline" id="prevStoryBtn" ${idx <= 0 ? 'disabled style="opacity:.45"' : ''}>← Previous</button>
              <button type="button" class="btn btn-sm btn-teal" id="nextStoryBtn" ${idx >= orderedStories.length - 1 ? 'disabled style="opacity:.45"' : ''}>Next →</button>
            </div>
          </div>
        </div>
      `;
    } else if (state.modal === 'confirm_logout') {
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(400px,100%)">
            <div class="modal-head">
              <h2>Log out of Baithak?</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <p style="margin:0 0 18px;font-size:13.5px;color:var(--muted);line-height:1.55">
              You'll need to sign in again to access your feed, live rooms, and direct messages.
            </p>
            <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-outline" id="cancelLogoutModalBtn">Cancel</button>
              <button type="button" class="btn btn-sm btn-danger-outline" id="confirmLogoutBtn">Yes, Log out</button>
            </div>
          </div>
        </div>
      `;
    } else if (state.modal === 'follow_list' && state.followModal) {
      const fm = state.followModal;
      const listUsers = fm.users || [];
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(440px,100%)">
            <div class="modal-head">
              <h2>${esc(fm.title)} (${listUsers.length})</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            ${listUsers.length === 0 ? `
              <p style="margin:6px 0 4px;color:var(--muted);font-size:13px">No ${esc(fm.title.toLowerCase())} yet.</p>
            ` : `
              <div style="display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow-y:auto">
                ${listUsers.map(person => `
                  <button type="button" class="user-result-card" data-view-user="${esc(person.id)}" style="width:100%;text-align:left">
                    ${avatarHtml(person.name, person.color, 38, resolveAvatar(person.id, person.avatar), resolveAvatarRatio(person.id, person.avatarRatio))}
                    <div style="flex:1;min-width:0">
                      <strong style="display:flex;align-items:center;gap:6px;font-size:13.5px">${esc(person.name)} ${isVerifiedEntity(person) ? blueTickHtml(14) : ''} ${person.isPrivate ? '<span class="privacy-pill">🔒</span>' : ''}</strong>
                      <span style="display:block;font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(person.handle)}</span>
                    </div>
                    <span class="small-link">View</span>
                  </button>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      `;
    } else if (state.modal === 'avatar_crop' && state.avatarCrop) {
      const ac = state.avatarCrop;
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(440px,100%)">
            <div class="modal-head">
              <h2>Crop Profile Picture</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <div class="avatar-crop-stage">
              <canvas id="avatarCropCanvas"></canvas>
              <div class="avatar-crop-hint">Drag photo to reposition • Pinch/scroll or use Zoom slider</div>
            </div>
            <div class="clip-slider-col" style="margin-bottom:14px">
              <label><span>Zoom</span><span id="cropZoomLabel">${Number(ac.zoom || 1).toFixed(1)}x</span></label>
              <input type="range" id="avatarZoomInput" min="1" max="3.5" step="0.05" value="${Number(ac.zoom || 1)}">
            </div>
            <div style="display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-outline" id="resetAvatarCropBtn">Reset</button>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-sm btn-outline" id="closeModalBtn2">Cancel</button>
                <button type="button" class="btn btn-sm btn-teal" id="saveAvatarCropBtn">Save Profile Photo</button>
              </div>
            </div>
          </div>
        </div>
      `;
      setTimeout(() => drawAvatarCropCanvas(), 0);
    } else if (state.modal === 'change_email') {
      const u = state.user || {};
      const isVerifying = !!state.emailChangePending;
      wrap.innerHTML = `
        <div class="modal-backdrop" id="closeModalBackdrop">
          <div class="modal" style="width:min(430px,100%)">
            <div class="modal-head">
              <h2>Change Email Address</h2>
              <button type="button" class="icon-btn" id="closeModalBtn" title="Close">✕</button>
            </div>
            <div style="font-size:12px;color:var(--muted);margin-bottom:12px">
              Current email: <strong>${esc(u.email || '')}</strong>
            </div>
            ${state.emailChangeError ? `<div class="auth-error">${esc(state.emailChangeError)}</div>` : ''}
            ${!isVerifying ? `
              <form id="requestEmailChangeForm">
                <div class="field"><label>New Email Address</label><input type="email" name="newEmail" placeholder="newemail@gmail.com" required></div>
                <div class="field"><label>Current Password</label><input type="password" name="password" placeholder="Enter your password" required></div>
                <button class="btn btn-teal" style="width:100%" type="submit">Send Verification Code</button>
              </form>
            ` : `
              <div class="auth-info">
                We sent a 6-digit verification code to <strong>${esc(state.emailChangePending)}</strong>.${state.emailChangeDelivery === 'outbox' ? ' (Local server outbox: <code>storage/mail_outbox.log</code>)' : ''}
              </div>
              <form id="verifyEmailChangeForm">
                <div class="field"><label>Verification Code</label><input type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required></div>
                <button class="btn btn-teal" style="width:100%;margin-bottom:8px" type="submit">Verify & Update Email</button>
              </form>
              <button type="button" class="btn btn-sm btn-outline" style="width:100%" id="cancelEmailChangeBtn">Use a different email</button>
            `}
          </div>
        </div>
      `;
    }
    if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 2.1 }, nameAttr: 'data-lucide' });
  }

  function updateGlobalPlayerButtons() {
    const toggleBtn = document.getElementById('globalTogglePlayBtn');
    if (toggleBtn) toggleBtn.textContent = state.isPlaying ? '⏸' : '▶';
    const loopBtn = document.getElementById('globalLoopBtn');
    if (loopBtn) loopBtn.style.color = state.loopAudio ? '#F2A93B' : '#98A9AA';
    const tapWrap = document.getElementById('playerTapSyncWrap');
    if (tapWrap) {
      tapWrap.innerHTML = state.autoplayBlocked
        ? `<button type="button" class="sync-tap-btn" id="tapToSyncAudioBtn" style="width:100%;justify-content:center">🔊 Tap to Enable Audio Playback</button>`
        : '';
    }
    if (state.route === 'rooms') {
      const headerEl = document.getElementById('roomHeaderWrap');
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (headerEl && room) {
        const u = state.user || {};
        const isHost = room.hostId === u.id;
        const perm = room.musicPermission || 'everyone';
        const mods = room.moderators || [];
        const canControl = isHost || perm === 'everyone' || (perm === 'moderators' && mods.includes(u.id));
        const roomPlaying = room.playback ? !!room.playback.isPlaying : false;
        headerEl.innerHTML = renderRoomHeaderHtml(room, canControl, roomPlaying);
      }
    }
  }

  function renderGlobalPlayer(forceRebuild = false) {
    let el = document.getElementById('globalPlayerMount');
    if (!el) {
      el = document.createElement('div');
      el.id = 'globalPlayerMount';
      document.body.appendChild(el);
    }
    if (!state.nowPlaying) {
      document.body.classList.remove('has-visible-player');
      if (currentPlayerTrackKey !== '') {
        destroyYtPlayer();
        stopProgressTicker();
        el.innerHTML = '';
        currentPlayerTrackKey = '';
        activeEngine = '';
      }
      return;
    }

    const t = state.nowPlaying;
    const isRoomTrack = !!state.nowPlayingRoomTitle;
    const trackId = extractSpotifyTrackId(t);
    const engineTag = activeEngine === 'spotify_sdk'
      ? 'sdk:' + trackId
      : (activeEngine === 'youtube' ? 'yt:' + (t.youtubeId || '') : (activeEngine === 'audio' ? 'au:' + (t.previewUrl || '') : 'sp:' + trackId));
    const clipTag = (!isRoomTrack && t.startSec != null && t.endSec != null) ? `${t.startSec}-${t.endSec}` : 'full';
    const trackKey = `${engineTag}|${state.nowPlayingRoomTitle || ''}|${clipTag}`;

    // If YouTube player is already mounted, keep its container intact and just update header metadata!
    if (!forceRebuild && trackKey === currentPlayerTrackKey && el.querySelector('.global-player')) {
      updateGlobalPlayerButtons();
      return;
    }

    if (activeEngine === 'youtube' && ytPlayer && el.querySelector('#ytPlayerMount')) {
      currentPlayerTrackKey = trackKey;
      const head = el.querySelector('.global-player-head');
      const badge = el.querySelector('.player-sync-badge');
      const art = safeUrl(t.albumArt);
      if (badge) {
        badge.textContent = isRoomTrack ? `● Full Song Synced in ${state.nowPlayingRoomTitle}` : `● Clip ${formatSec(t.startSec)} – ${formatSec(t.endSec)}`;
        badge.style.display = (isRoomTrack || (!isRoomTrack && t.endSec > t.startSec)) ? 'inline-flex' : 'none';
      }
      if (head) {
        const titleEl = head.querySelector('strong');
        const artistEl = head.querySelector('span');
        const imgEl = head.querySelector('img');
        if (titleEl) titleEl.textContent = t.title || '';
        if (artistEl) artistEl.textContent = t.artist || '';
        if (imgEl && art) imgEl.src = art;
      }
      updateGlobalPlayerButtons();
      return;
    }

    if (activeEngine !== 'youtube') {
      destroyYtPlayer();
    }

    currentPlayerTrackKey = trackKey;
    const art = safeUrl(t.albumArt);
    const hasNativeControls = activeEngine === 'spotify_sdk' || activeEngine === 'audio' || activeEngine === 'youtube';
    const hasClipBadge = !isRoomTrack && t.startSec != null && t.endSec != null && Number(t.endSec) > Number(t.startSec);
    const initialDur = hasClipBadge ? formatSec(t.endSec) : formatSec(getTrackDurationSec(t));

    const activeRoom = isRoomTrack ? state.rooms.find(r => r.id === state.activeRoomId) : null;
    const cu = state.user || {};
    const isRoomAdminOrMod = !!activeRoom && (
      activeRoom.hostId === cu.id
      || (Array.isArray(activeRoom.moderators) && activeRoom.moderators.includes(cu.id))
      || cu.role === 'admin'
    );
    const isInlineHidden = (!!state.nowPlayingPostId && !isRoomTrack) || (isRoomTrack && !isRoomAdminOrMod);
    document.body.classList.toggle('has-visible-player', !isInlineHidden);
    el.innerHTML = `
      <div class="global-player ${playerMinimized ? 'minimized' : ''} ${isInlineHidden ? 'inline-hidden' : ''}">
        ${isRoomTrack
          ? `<div class="player-sync-badge">● ${activeEngine === 'spotify_sdk' ? 'Spotify Premium SDK' : 'Full Song'} Synced in ${esc(state.nowPlayingRoomTitle)}</div>`
          : (hasClipBadge
              ? `<div class="player-sync-badge">● ${t.source === 'spotify' ? 'Spotify' : 'YouTube'} Clip ${formatSec(t.startSec)} – ${formatSec(t.endSec)}</div>`
              : (activeEngine === 'spotify_sdk' ? `<div class="player-sync-badge">● Spotify Premium SDK</div>` : ''))}
        <div class="global-player-head">
          ${art ? `<img src="${esc(art)}" alt="">` : `<div style="width:40px;height:40px;border-radius:9px;background:#0E8A8C;display:grid;place-items:center;flex:0 0 auto">🎵</div>`}
          <div class="grow">
            <strong>${esc(t.title)}</strong>
            <span>${esc(t.artist)}</span>
          </div>
          ${hasNativeControls ? `
            <button type="button" class="icon-btn" style="width:30px;height:30px;background:rgba(255,255,255,.06);border-color:rgba(255,255,255,.12);color:${state.loopAudio ? '#F2A93B' : '#98A9AA'}" id="globalLoopBtn" title="Loop playback">🔁</button>
            <button type="button" class="spotify-play-btn" id="globalTogglePlayBtn">${state.isPlaying ? '⏸' : '▶'}</button>
          ` : ''}
          <button type="button" class="icon-btn" style="width:30px;height:30px;background:rgba(255,255,255,.06);border-color:rgba(255,255,255,.12);color:#98A9AA" id="globalMinimizeBtn" title="${playerMinimized ? 'Expand player' : 'Minimize player'}">${playerMinimized ? '▴' : '▾'}</button>
          <button type="button" class="icon-btn" style="width:30px;height:30px;background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.14);color:#FAF6EE" id="closeGlobalPlayerBtn" title="Close player">✕</button>
        </div>
        <div id="playerTapSyncWrap">${state.autoplayBlocked ? `<button type="button" class="sync-tap-btn" id="tapToSyncAudioBtn" style="width:100%;justify-content:center">🔊 Tap to Enable Audio Playback</button>` : ''}</div>
        ${hasNativeControls ? `
          <div class="player-progress-wrap">
            <span id="playerCurTime">${hasClipBadge ? formatSec(t.startSec) : '0:00'}</span>
            <div class="player-progress-track" id="playerProgressTrack">
              <div class="player-progress-fill" id="playerProgressFill"></div>
            </div>
            <span id="playerDurTime">${initialDur}</span>
          </div>
        ` : (trackId ? `
          <iframe
            src="https://open.spotify.com/embed/track/${encodeURIComponent(trackId)}?utm_source=generator&theme=${state.theme === 'dark' ? '0' : '1'}"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            loading="lazy"
            title="${esc(t.title)}">
          </iframe>
        ` : '')}
        ${activeEngine === 'youtube' ? `<div class="yt-embed-shell"><div id="ytPlayerMount"></div></div>` : ''}
      </div>
    `;
  }

  function renderMobileNav() {
    const unreadDmCount = getUnreadDmCount();
    const items = [
      { id: 'home', label: t('mob_feed', 'Feed'), icon: 'home' },
      { id: 'rooms', label: t('mob_rooms', 'Rooms'), icon: 'radio' },
      { id: 'messages', label: t('mob_dms', 'DMs'), icon: 'send' },
      { id: 'circles', label: t('mob_circles', 'Circles'), icon: 'compass' },
      { id: 'profile', label: t('mob_settings', 'Settings'), icon: 'settings' }
    ];
    return `
      <nav class="mobile-nav" aria-label="Mobile Navigation">
        ${items.map(it => `
          <button type="button" class="${state.route === it.id ? 'active' : ''}" data-route="${it.id}">
            <i data-lucide="${it.icon}"></i>
            <span>${it.label}</span>
            ${it.id === 'messages' ? `<b id="mobileDmBadge" class="${unreadDmCount ? '' : 'hidden'}">${unreadDmCount || ''}</b>` : ''}
          </button>
        `).join('')}
      </nav>
    `;
  }

  function renderAuthScreen() {
    const isRegister = state.authTab === 'register';
    const isForgot = state.authTab === 'forgot';
    const isVerifying = isRegister && !!state.pendingEmail;
    const isResetting = isForgot && !!state.forgotEmail;
    return `
      <div class="auth-shell">
        <div class="auth-card">
          <div class="auth-head">
            <div class="brand-mark" style="padding:0">
              ${renderBrandLogoBox()}
              <div>
                <strong>baithak</strong>
                <span class="brand-sub">a gathering place</span>
              </div>
            </div>
            <button type="button" class="icon-btn" id="toggleThemeBtn" title="Switch Theme">
              <i data-lucide="${state.theme === 'dark' ? 'sun' : 'moon'}"></i>
            </button>
          </div>

          ${!isForgot ? `
            <div class="auth-tabs">
              <button type="button" class="${!isRegister ? 'active' : ''}" data-auth-tab="login">Sign In</button>
              <button type="button" class="${isRegister ? 'active' : ''}" data-auth-tab="register">Create Account</button>
            </div>
          ` : `
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:8px">
              <strong style="font-size:15px">Reset Password</strong>
              <button type="button" class="small-link" data-auth-tab="login">← Back to Sign In</button>
            </div>
          `}

          ${state.authError ? `<div class="auth-error">${esc(state.authError)}</div>` : ''}
          ${state.authSuccess ? `<div class="auth-info">${esc(state.authSuccess)}</div>` : ''}

          ${isForgot ? (
            !isResetting ? `
              <form id="forgotPasswordForm">
                <div class="field"><label>Account Email</label><input type="email" name="email" placeholder="you@example.com" required></div>
                <button class="btn btn-teal" style="width:100%" type="submit">Send Reset Code</button>
              </form>
            ` : `
              <div class="auth-info">
                We sent a 6-digit password reset code to <strong>${esc(state.forgotEmail)}</strong>.${state.forgotDelivery === 'outbox' ? ' (Local server outbox: <code>storage/mail_outbox.log</code>)' : ''}
              </div>
              <form id="resetPasswordForm">
                <div class="field"><label>6-Digit Code</label><input type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required></div>
                <div class="field"><label>New Password</label><input type="password" name="newPassword" placeholder="At least 6 characters" minlength="6" required></div>
                <div class="field"><label>Confirm Password</label><input type="password" name="confirmPassword" placeholder="Re-enter new password" minlength="6" required></div>
                <button class="btn btn-teal" style="width:100%;margin-bottom:8px" type="submit">Reset Password</button>
              </form>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-sm btn-outline" style="flex:1" id="resendResetBtn">Resend Code</button>
                <button type="button" class="btn btn-sm btn-outline" style="flex:1" id="cancelForgotBtn">Change Email</button>
              </div>
            `
          ) : !isRegister ? `
            <form id="loginForm">
              <div class="field"><label>Email</label><input type="email" name="email" placeholder="you@example.com" required></div>
              <div class="field"><label>Password</label><input type="password" name="password" placeholder="••••••••" required></div>
              <div style="display:flex;justify-content:flex-end;margin:-6px 0 12px">
                <button type="button" class="small-link" id="openForgotBtn">Forgot password?</button>
              </div>
              <button class="btn btn-teal" style="width:100%" type="submit">Sign In</button>
            </form>
          ` : isVerifying ? `
            <div class="auth-info">
              We sent a 6-digit verification code to <strong>${esc(state.pendingEmail)}</strong>.${state.pendingDelivery === 'outbox' ? ' (Local server outbox: <code>storage/mail_outbox.log</code>)' : ''}
            </div>
            <form id="verifyEmailForm">
              <div class="field"><label>Verification Code</label><input type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required></div>
              <button class="btn btn-teal" style="width:100%;margin-bottom:8px" type="submit">Verify & Create Account</button>
            </form>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn btn-sm btn-outline" style="flex:1" id="resendCodeBtn">Resend Code</button>
              <button type="button" class="btn btn-sm btn-outline" style="flex:1" id="cancelVerifyBtn">Change Email</button>
            </div>
          ` : `
            <form id="registerForm">
              <div class="field"><label>Name</label><input type="text" name="name" placeholder="Your name" required></div>
              <div class="field"><label>Handle</label><input type="text" name="handle" placeholder="@username" required></div>
              <div class="field"><label>Email</label><input type="email" name="email" placeholder="you@gmail.com" required></div>
              <div class="field"><label>Password</label><input type="password" name="password" placeholder="At least 6 characters" minlength="6" required></div>
              <button class="btn btn-teal" style="width:100%" type="submit">Send Verification Code</button>
            </form>
          `}
        </div>
      </div>
    `;
  }

  function updateShellChromeInPlace() {
    document.querySelectorAll('.nav-item[data-route], .mobile-nav button[data-route], .topbar-notif-btn[data-route]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-route') === state.route);
    });
    const unreadCount = getNotificationBadgeCount();
    const notifSig = String(unreadCount);
    if (notifSig !== lastNotifSig) {
      ['navNotifBadge', 'mobileNotifBadge'].forEach(id => {
        const badge = document.getElementById(id);
        if (badge) {
          badge.textContent = unreadCount ? String(unreadCount) : '';
          badge.classList.toggle('hidden', !unreadCount);
        }
      });
      lastNotifSig = notifSig;
    }
    const unreadDmCount = getUnreadDmCount();
    const dmBadgeSig = String(unreadDmCount);
    if (dmBadgeSig !== lastDmBadgeSig) {
      ['navDmBadge', 'mobileDmBadge'].forEach(id => {
        const badge = document.getElementById(id);
        if (badge) {
          badge.textContent = unreadDmCount ? String(unreadDmCount) : '';
          badge.classList.toggle('hidden', !unreadDmCount);
        }
      });
      lastDmBadgeSig = dmBadgeSig;
    }
    if (state.rooms.length !== lastRoomCount) {
      const roomsLbl = document.getElementById('topbarRoomsLabel');
      if (roomsLbl) roomsLbl.textContent = `Live Rooms (${state.rooms.length})`;
      lastRoomCount = state.rooms.length;
    }
    const clearBtn = document.getElementById('clearGlobalSearchBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', !state.search);

    const mini = document.getElementById('sidebarProfileMini');
    if (mini && state.user) {
      mini.innerHTML = `
        ${avatarHtml(state.user.name, state.user.color, 40, state.user.avatar, state.user.avatarRatio)}
        <div class="grow">
          <strong style="display:flex;align-items:center;gap:5px">${esc(state.user.name)} ${isVerifiedEntity(state.user) ? blueTickHtml(14) : ''}</strong>
          <span>${esc(state.user.handle)}</span>
        </div>
      `;
    }
  }

  function updateSinglePostCardInPlace(postId) {
    const cards = document.querySelectorAll(`.post-card[data-post-id="${CSS.escape(postId)}"]`);
    if (!cards.length || !state.user) return false;
    const post = state.posts.find(p => p.id === postId)
      || state.searchResults.posts.find(p => p.id === postId)
      || state.viewingProfilePosts.find(p => p.id === postId);
    if (!post) return false;

    const liked = (post.likes || []).includes(state.user.id);
    const saved = (post.savedBy || []).includes(state.user.id);
    cards.forEach(card => {
      const likeBtn = card.querySelector(`[data-like-post="${CSS.escape(postId)}"]`);
      if (likeBtn) {
        likeBtn.classList.toggle('action-liked', liked);
        const span = likeBtn.querySelector('span');
        if (span) span.textContent = String((post.likes || []).length);
      }
      const saveBtn = card.querySelector(`[data-save-post="${CSS.escape(postId)}"]`);
      if (saveBtn) saveBtn.classList.toggle('saved', saved);
      const cmtBtn = card.querySelector(`[data-focus-comment="${CSS.escape(postId)}"] span`);
      if (cmtBtn) cmtBtn.textContent = String((post.comments || []).length);
    });
    return true;
  }

  function render() {
    document.documentElement.dir = state.lang === 'ur' ? 'rtl' : 'ltr';

    if (state.loggedOut) {
      shellBuilt = false;
      shellLoggedOut = true;
      lastRenderedRoute = '';
      document.getElementById('app').innerHTML = renderAuthScreen();
      renderModal();
      renderGlobalPlayer();
      if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 2.1 }, nameAttr: 'data-lucide' });
      return;
    }

    const needsShellRebuild = !shellBuilt
      || shellLoggedOut !== false
      || shellLang !== state.lang
      || shellTheme !== state.theme
      || !document.getElementById('mainViewMount');

    let mainView = '';
    if (state.route === 'home') mainView = renderHome();
    else if (state.route === 'search') mainView = renderSearch();
    else if (state.route === 'user') mainView = renderUserProfile();
    else if (state.route === 'rooms') mainView = renderRooms();
    else if (state.route === 'messages') mainView = renderMessages();
    else if (state.route === 'circles') mainView = renderCircles();
    else if (state.route === 'bookmarks') mainView = renderBookmarks();
    else if (state.route === 'notifications') mainView = renderNotifications();
    else if (state.route === 'profile') mainView = renderProfile();

    const prevRoute = lastRenderedRoute;
    const routeChanged = state.route !== prevRoute;
    if (routeChanged) {
      stopAudioOnRouteChange(prevRoute, state.route);
    }

    if (needsShellRebuild) {
      shellBuilt = true;
      shellLoggedOut = false;
      shellLang = state.lang;
      shellTheme = state.theme;
      lastNotifSig = '';
      lastRoomCount = -1;

      document.getElementById('app').innerHTML = `
        <div class="app-shell">
          ${renderSidebar()}
          <main class="main-content">
            ${renderTopbar()}
            <div id="mainViewMount">${mainView}</div>
          </main>
          ${renderMobileNav()}
        </div>
      `;
      if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 2.1 }, nameAttr: 'data-lucide' });
    } else {
      updateShellChromeInPlace();
      const mount = document.getElementById('mainViewMount');
      if (mount) {
        mount.innerHTML = mainView;
        if (routeChanged) {
          mount.classList.remove('route-animate');
          void mount.offsetWidth;
          mount.classList.add('route-animate');
        }
        if (window.lucide) lucide.createIcons({ attrs: { 'stroke-width': 2.1 }, nameAttr: 'data-lucide' });
      }
    }

    lastRenderedRoute = state.route;

    if (state.route === 'rooms') {
      const chatLog = document.getElementById('roomChatLog');
      if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
    } else if (state.route === 'messages') {
      const dmLog = document.getElementById('dmChatLog');
      if (dmLog) dmLog.scrollTop = dmLog.scrollHeight;
    }

    renderModal();
    renderGlobalPlayer();
    setupPostMusicObserver();
  }

  // Fallback audio ended listener
  const audioEl = document.getElementById('spotifyAudioPlayer');
  if (audioEl) {
    audioEl.addEventListener('ended', () => {
      if (!audioEl.loop) {
        state.isPlaying = false;
        updateGlobalPlayerButtons();
      }
    });
  }

  // ==================== GLOBAL EVENT DELEGATION ====================

  document.addEventListener('click', async (e) => {
    // Guard against accidental double-clicks / rapid bounce on any button
    const clickedBtn = e.target.closest('button');
    if (clickedBtn && e.detail > 1 && !clickedBtn.hasAttribute('data-allow-dblclick')) {
      return;
    }
    if (clickedBtn) {
      const nowTs = Date.now();
      const prevTs = Number(clickedBtn.dataset.lastClickTs || 0);
      if (nowTs - prevTs < 320) {
        return;
      }
      clickedBtn.dataset.lastClickTs = String(nowTs);
    }

    const viewUserBtn = e.target.closest('[data-view-user]');
    if (viewUserBtn) {
      state.modal = null;
      state.followModal = null;
      await openUserProfile(viewUserBtn.getAttribute('data-view-user'));
      return;
    }

    const followListBtn = e.target.closest('[data-open-follow-list]');
    if (followListBtn) {
      const kind = followListBtn.getAttribute('data-open-follow-list');
      const scope = followListBtn.getAttribute('data-follow-scope');
      const isFollowers = kind === 'followers';
      if (scope === 'self') {
        const u = state.user || {};
        const ids = isFollowers ? (u.followers || []) : (u.following || []);
        const resolved = ids.map(id => state.users.find(x => x.id === id) || { id, name: 'Baithak Member', handle: id, color: '#0E8A8C' });
        state.followModal = {
          title: isFollowers ? 'Your Followers' : 'Following',
          users: resolved,
          isSelf: true
        };
        state.modal = 'follow_list';
        renderModal();
      } else if (state.viewingProfile) {
        const pUser = state.viewingProfile;
        if (pUser.isPrivate && !state.viewingProfileCanView) {
          toast('This account is private — follow to see their followers and following.');
          return;
        }
        const preResolved = isFollowers ? state.viewingProfileFollowerUsers : state.viewingProfileFollowingUsers;
        const ids = isFollowers ? (pUser.followers || []) : (pUser.following || []);
        const resolved = (preResolved && preResolved.length)
          ? preResolved
          : ids.map(id => state.users.find(x => x.id === id) || { id, name: 'Baithak Member', handle: id, color: '#0E8A8C' });
        state.followModal = {
          title: isFollowers ? `${pUser.name.split(' ')[0]}'s Followers` : `${pUser.name.split(' ')[0]}'s Following`,
          users: resolved,
          isSelf: false
        };
        state.modal = 'follow_list';
        renderModal();
      }
      return;
    }

    if (e.target.closest('#openChangeEmailBtn')) {
      state.emailChangePending = '';
      state.emailChangeDelivery = '';
      state.emailChangeError = '';
      state.modal = 'change_email';
      renderModal();
      return;
    }

    if (e.target.closest('#cancelEmailChangeBtn')) {
      state.emailChangePending = '';
      state.emailChangeError = '';
      renderModal();
      return;
    }

    const followBtn = e.target.closest('[data-toggle-follow]');
    if (followBtn) {
      const targetId = followBtn.getAttribute('data-toggle-follow');
      const lockKey = `follow:${targetId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      followBtn.disabled = true;
      try {
        const wasRequested = state.viewingProfileRequested;
        const res = await api('/api/social.php?action=toggle_follow', {
          method: 'POST',
          body: { userId: targetId }
        });
        if (res.ok) {
          state.viewingProfileFollowing = !!res.following;
          state.viewingProfileRequested = !!res.requested;
          if (res.profile) {
            state.viewingProfile = res.profile;
            state.viewingProfileCanView = res.profile.canViewContent !== false;
            if (!state.viewingProfileCanView) state.viewingProfilePosts = [];
            const uIdx = state.users.findIndex(x => x.id === res.profile.id);
            if (uIdx >= 0) state.users[uIdx] = res.profile;
          } else if (state.viewingProfile) {
            state.viewingProfile.followers = res.followers || [];
            state.viewingProfile.followersCount = typeof res.followersCount === 'number' ? res.followersCount : (res.followers || []).length;
          }
          if (res.requested) toast('Follow request sent!');
          else if (res.following) toast('Following!');
          else if (wasRequested) toast('Follow request cancelled');
          else toast('Unfollowed');
          render();
        } else {
          toast(res.error || 'Could not update follow');
        }
      } finally {
        inFlightActions.delete(lockKey);
        followBtn.disabled = false;
      }
      return;
    }

    const respondFollowBtn = e.target.closest('[data-respond-follow]');
    if (respondFollowBtn) {
      const decision = respondFollowBtn.getAttribute('data-respond-follow');
      const requesterId = respondFollowBtn.getAttribute('data-requester-id');
      const res = await api('/api/social.php?action=respond_follow_request', {
        method: 'POST',
        body: { requesterId, decision }
      });
      if (res.ok) {
        if (res.user) state.user = res.user;
        if (Array.isArray(res.notifications)) state.notifications = res.notifications;
        toast(decision === 'accept' ? 'Follow request accepted!' : 'Follow request declined');
        render();
      } else {
        toast(res.error || 'Could not update follow request');
      }
      return;
    }

    if (e.target.closest('#togglePrivacyBtn')) {
      const nextPrivate = !(state.user && state.user.isPrivate);
      const res = await api('/api/auth.php?action=update_profile', {
        method: 'POST',
        body: { isPrivate: nextPrivate }
      });
      if (res.ok) {
        state.user = res.user;
        toast(nextPrivate ? 'Account is now Private' : 'Account is now Public');
        render();
      } else {
        toast(res.error || 'Could not update account privacy');
      }
      return;
    }

    if (e.target.closest('#openManageAccountBtn')) {
      state.accountActionError = '';
      state.modal = 'manage_account';
      renderModal();
      return;
    }

    if (e.target.closest('#dismissDmBannerBtn')) {
      dismissDmBanner();
      return;
    }

    if (e.target.closest('#muteDmBannerBtn')) {
      const btn = e.target.closest('#muteDmBannerBtn');
      const peerId = btn.getAttribute('data-peer-id');
      toggleMuteDm(peerId);
      dismissDmBanner();
      toast('Chat muted');
      return;
    }

    const dmBanner = e.target.closest('[data-open-dm-banner]');
    if (dmBanner) {
      const peerId = dmBanner.getAttribute('data-open-dm-banner');
      dismissDmBanner();
      state.route = 'messages';
      state.activePeerId = peerId;
      state.dmSearch = '';
      state.dmMessages = [];
      const th = (state.dmThreads || []).find(t => t.peerId === peerId);
      if (th && th.lastMsgId) markDmThreadSeen(peerId, th.lastMsgId);
      render();
      await Promise.all([loadDmThreads(), loadMessages(peerId)]);
      startDmPolling();
      return;
    }

    if (state.activeMsgMenuId && !e.target.closest('.chat-msg.actions-open')) {
      state.activeMsgMenuId = null;
      document.querySelectorAll('.chat-msg.actions-open').forEach(el => el.classList.remove('actions-open'));
      updateMessagesViewInPlace();
    }

    const replyCommentBtn = e.target.closest('[data-reply-comment]');
    if (replyCommentBtn) {
      const postId = replyCommentBtn.getAttribute('data-post-id');
      const commentId = replyCommentBtn.getAttribute('data-reply-comment');
      const author = replyCommentBtn.getAttribute('data-comment-author') || 'Member';
      const card = replyCommentBtn.closest('.post-card');
      state.expandedComments.add(postId);
      const cList = card ? card.querySelector('.comment-list') : null;
      if (cList) cList.classList.remove('hidden');
      const form = card ? card.querySelector(`[data-comment-form="${CSS.escape(postId)}"]`) : null;
      const bar = card ? card.querySelector(`[data-replying-bar="${CSS.escape(postId)}"]`) : null;
      if (form && bar) {
        form.dataset.replyParentId = commentId;
        form.dataset.replyAuthor = author;
        const span = bar.querySelector('span');
        if (span) span.textContent = `Replying to ${author}`;
        bar.classList.remove('hidden');
        const inp = form.querySelector('input');
        if (inp) {
          inp.placeholder = `Reply to ${author}…`;
          inp.focus();
        }
      }
      return;
    }

    const likeCommentBtn = e.target.closest('[data-like-comment]');
    if (likeCommentBtn && state.user) {
      const commentId = likeCommentBtn.getAttribute('data-like-comment');
      const postId = likeCommentBtn.getAttribute('data-post-id');
      const lockKey = `like_comment:${postId}:${commentId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      const uid = state.user.id;
      const lists = [state.posts, state.savedPosts, state.searchResults.posts, state.viewingProfilePosts];
      const updateCommentLikeUi = (likesArr) => {
        const likedNow = likesArr.includes(uid);
        document.querySelectorAll(`[data-like-comment="${CSS.escape(commentId)}"][data-post-id="${CSS.escape(postId)}"]`).forEach(btn => {
          btn.classList.toggle('liked', likedNow);
          btn.innerHTML = `${likedNow ? '♥' : '♡'} <span>${likesArr.length}</span>`;
        });
      };
      try {
        const targetPost = lists.map(a => (a || []).find(x => x.id === postId)).find(Boolean);
        const targetComment = targetPost && Array.isArray(targetPost.comments)
          ? targetPost.comments.find(c => c.id === commentId)
          : null;
        const prevLikes = targetComment ? [...(targetComment.likes || [])] : null;
        if (targetComment) {
          const idx = prevLikes.indexOf(uid);
          const nextLikes = [...prevLikes];
          if (idx >= 0) nextLikes.splice(idx, 1);
          else nextLikes.push(uid);
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            const c = p && Array.isArray(p.comments) ? p.comments.find(cm => cm.id === commentId) : null;
            if (c) c.likes = nextLikes;
          });
          updateCommentLikeUi(nextLikes);
        }
        const res = await api('/api/posts.php?action=like_comment', {
          method: 'POST',
          body: { postId, commentId }
        });
        if (res.ok && Array.isArray(res.likes)) {
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            const c = p && Array.isArray(p.comments) ? p.comments.find(cm => cm.id === commentId) : null;
            if (c) c.likes = res.likes;
          });
          updateCommentLikeUi(res.likes);
        } else if (prevLikes) {
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            const c = p && Array.isArray(p.comments) ? p.comments.find(cm => cm.id === commentId) : null;
            if (c) c.likes = prevLikes;
          });
          updateCommentLikeUi(prevLikes);
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    const delCommentBtn = e.target.closest('[data-delete-comment]');
    if (delCommentBtn && state.user) {
      const commentId = delCommentBtn.getAttribute('data-delete-comment');
      const postId = delCommentBtn.getAttribute('data-post-id');
      const lockKey = `del_comment:${postId}:${commentId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      delCommentBtn.disabled = true;
      try {
        const res = await api('/api/posts.php?action=delete_comment', {
          method: 'POST',
          body: { postId, commentId }
        });
        if (res.ok) {
          const removedSet = new Set(Array.isArray(res.deletedIds) && res.deletedIds.length ? res.deletedIds : [commentId]);
          const lists = [state.posts, state.savedPosts, state.searchResults.posts, state.viewingProfilePosts];
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p && Array.isArray(p.comments)) {
              p.comments = p.comments.filter(c => !removedSet.has(c.id));
            }
          });
          document.querySelectorAll(`.post-card[data-post-id="${CSS.escape(postId)}"] .comment-list`).forEach(listEl => {
            removedSet.forEach(rid => {
              listEl.querySelectorAll(`.comment-row[data-comment-id="${CSS.escape(rid)}"]`).forEach(n => n.remove());
            });
            if (!listEl.querySelector('.comment-row')) {
              listEl.classList.add('empty');
            }
          });
          updateSinglePostCardInPlace(postId);
          toast('Comment deleted');
        } else {
          toast(res.error || 'Could not delete comment');
        }
      } finally {
        inFlightActions.delete(lockKey);
        delCommentBtn.disabled = false;
      }
      return;
    }

    const cancelReplyBtn = e.target.closest('[data-cancel-reply]');
    if (cancelReplyBtn) {
      const postId = cancelReplyBtn.getAttribute('data-cancel-reply');
      const card = cancelReplyBtn.closest('.post-card');
      const form = card ? card.querySelector(`[data-comment-form="${CSS.escape(postId)}"]`) : null;
      const bar = card ? card.querySelector(`[data-replying-bar="${CSS.escape(postId)}"]`) : null;
      if (form) {
        delete form.dataset.replyParentId;
        delete form.dataset.replyAuthor;
        const inp = form.querySelector('input');
        if (inp) inp.placeholder = t('reply_placeholder', 'Write a thoughtful reply…');
      }
      if (bar) bar.classList.add('hidden');
      return;
    }

    const likeMsgBtn = e.target.closest('[data-like-msg]');
    if (likeMsgBtn && state.user) {
      const messageId = likeMsgBtn.getAttribute('data-like-msg');
      state.activeMsgMenuId = null;
      const lockKey = `like_msg:${messageId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      try {
        const msg = state.dmMessages.find(m => m.id === messageId);
        const uid = state.user.id;
        const prevLikes = msg ? [...(msg.likes || [])] : null;
        if (msg) {
          const next = Array.isArray(msg.likes) ? [...msg.likes] : [];
          const idx = next.indexOf(uid);
          if (idx >= 0) next.splice(idx, 1);
          else next.push(uid);
          msg.likes = next;
          updateMessagesViewInPlace();
        }
        const res = await api('/api/social.php?action=like_message', {
          method: 'POST',
          body: { messageId }
        });
        if (res.ok && msg) {
          msg.likes = res.likes || [];
          updateMessagesViewInPlace();
        } else if (!res.ok && msg && prevLikes) {
          msg.likes = prevLikes;
          updateMessagesViewInPlace();
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    const forwardMsgBtn = e.target.closest('[data-forward-msg]');
    if (forwardMsgBtn) {
      const messageId = forwardMsgBtn.getAttribute('data-forward-msg');
      state.activeMsgMenuId = null;
      const msg = state.dmMessages.find(m => m.id === messageId);
      if (msg) {
        state.forwardingMessage = msg;
        state.modal = 'forward_message';
        renderModal();
      }
      return;
    }

    const forwardPeerBtn = e.target.closest('[data-forward-to-peer]');
    if (forwardPeerBtn && state.forwardingMessage) {
      const peerId = forwardPeerBtn.getAttribute('data-forward-to-peer');
      const messageId = state.forwardingMessage.id;
      const lockKey = `fwd:${messageId}:${peerId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      forwardPeerBtn.disabled = true;
      forwardPeerBtn.textContent = 'Sending…';
      try {
        const res = await api('/api/social.php?action=forward_message', {
          method: 'POST',
          body: { messageId, peerId }
        });
        if (res.ok) {
          if (Array.isArray(res.threads)) state.dmThreads = res.threads;
          if (state.activePeerId === peerId && res.message) {
            state.dmMessages.push(res.message);
            updateMessagesViewInPlace();
          }
          state.forwardingMessage = null;
          state.modal = null;
          renderModal();
          toast('Message forwarded!');
        } else {
          toast(res.error || 'Could not forward message');
          forwardPeerBtn.disabled = false;
          forwardPeerBtn.textContent = 'Send';
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    const unsendMsgBtn = e.target.closest('[data-unsend-msg]');
    if (unsendMsgBtn) {
      const messageId = unsendMsgBtn.getAttribute('data-unsend-msg');
      state.activeMsgMenuId = null;
      const lockKey = `unsend:${messageId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      unsendMsgBtn.disabled = true;
      try {
        const res = await api('/api/social.php?action=unsend_message', {
          method: 'POST',
          body: { messageId }
        });
        if (res.ok) {
          state.dmMessages = state.dmMessages.filter(m => m.id !== messageId);
          if (Array.isArray(res.threads)) state.dmThreads = res.threads;
          toast('Message unsent');
          updateMessagesViewInPlace();
        } else {
          toast(res.error || 'Could not unsend message');
          unsendMsgBtn.disabled = false;
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    if (e.target.closest('#toggleMuteDmBtn')) {
      const btn = e.target.closest('#toggleMuteDmBtn');
      const peerId = btn.getAttribute('data-peer-id');
      const muted = toggleMuteDm(peerId);
      toast(muted ? 'Chat notifications muted' : 'Chat notifications unmuted');
      updateMessagesViewInPlace();
      return;
    }

    const msgUserBtn = e.target.closest('[data-message-user]');
    if (msgUserBtn) {
      state.activePeerId = msgUserBtn.getAttribute('data-message-user');
      state.dmSearch = '';
      state.dmMessages = [];
      state.route = 'messages';
      stopRoomPolling();
      render();
      await Promise.all([loadDmThreads(), loadMessages(state.activePeerId)]);
      startDmPolling();
      return;
    }

    if (e.target.closest('#dmBackBtn')) {
      state.activePeerId = null;
      state.dmMessages = [];
      render();
      loadDmThreads({ silent: true });
      startDmPolling();
      return;
    }

    if (e.target.closest('#focusDmSearchBtn')) {
      const inp = document.getElementById('dmSearchInput');
      if (inp) inp.focus();
      return;
    }

    const routeBtn = e.target.closest('[data-route]');
    if (routeBtn) {
      const nextRoute = routeBtn.getAttribute('data-route');
      state.route = nextRoute;
      if (nextRoute !== 'rooms') stopRoomPolling();
      if (nextRoute !== 'messages') stopDmPolling();
      if (nextRoute !== 'home') stopFeedPolling();

      if (nextRoute === 'messages') {
        state.activePeerId = null;
        state.dmMessages = [];
        state.dmSearch = '';
        render();
        await loadDmThreads();
        startDmPolling();
      } else if (nextRoute === 'bookmarks') {
        render();
        await loadSavedPosts();
      } else if (nextRoute === 'circles') {
        state.activeCircleId = null;
        render();
      } else if (nextRoute === 'rooms' && state.activeRoomId) {
        render();
        await syncRoomState(state.activeRoomId, true);
        startRoomPolling();
      } else {
        render();
        if (nextRoute === 'home') startFeedPolling();
      }
      return;
    }

    if (e.target.closest('#clearGlobalSearchBtn')) {
      const inp = document.getElementById('globalSearchInput');
      if (inp) inp.value = '';
      await runGlobalSearch('');
      return;
    }

    if (e.target.closest('#shareAppBtn, #shareAppTopBtn')) {
      await copyShareLink(window.location.origin + '/', 'Baithak link');
      return;
    }

    const shareRoomBtn = e.target.closest('[data-share-room]');
    if (shareRoomBtn) {
      const rId = shareRoomBtn.getAttribute('data-share-room');
      await copyShareLink(window.location.origin + '/?room=' + encodeURIComponent(rId), 'Room link');
      return;
    }

    const sharePostBtn = e.target.closest('[data-share-post]');
    if (sharePostBtn) {
      const pId = sharePostBtn.getAttribute('data-share-post');
      await copyShareLink(window.location.origin + '/?post=' + encodeURIComponent(pId), 'Post link');
      return;
    }

    if (e.target.closest('#toggleThemeBtn, #toggleThemeTopBtn, #settingsThemeBtn')) {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      render();
      return;
    }

    if (e.target.closest('#toggleLangBtn, #settingsLangBtn')) {
      state.lang = state.lang === 'en' ? 'ur' : 'en';
      localStorage.setItem('baithak_lang', state.lang);
      render();
      return;
    }

    if (e.target.closest('#logoutBtn, #settingsLogoutBtn')) {
      state.modal = 'confirm_logout';
      renderModal();
      return;
    }

    if (e.target.closest('#confirmLogoutBtn')) {
      await api('/api/auth.php?action=logout', { method: 'POST' });
      const audio = document.getElementById('spotifyAudioPlayer');
      if (audio) audio.pause();
      if (spotifyPlayer) {
        try { spotifyPlayer.disconnect(); } catch (_) {}
        spotifyPlayer = null;
        spotifyDeviceId = '';
        spotifySdkReady = false;
      }
      destroyYtPlayer();
      stopAllPollers();
      stopProgressTicker();
      state.nowPlaying = null;
      state.nowPlayingRoomTitle = '';
      state.isPlaying = false;
      state.autoplayBlocked = false;
      state.spotifyAuth = { connected: false, isPremium: false, product: '', displayName: '', redirectUri: state.spotifyAuth.redirectUri || '' };
      state.modal = null;
      state.followModal = null;
      state.posts = [];
      state.activePeerId = null;
      state.dmThreads = [];
      state.dmMessages = [];
      state.dmSearch = '';
      state.notifications = [];
      state.search = '';
      state.viewingProfile = null;
      state.viewingProfilePosts = [];
      state.user = null;
      state.loggedOut = true;
      state.authTab = 'login';
      state.authError = '';
      state.authSuccess = '';
      state.pendingEmail = '';
      state.forgotEmail = '';
      state.route = 'home';
      toast('Logged out');
      render();
      return;
    }

    const authTabBtn = e.target.closest('[data-auth-tab]');
    if (authTabBtn) {
      state.authTab = authTabBtn.getAttribute('data-auth-tab');
      state.authError = '';
      state.authSuccess = '';
      render();
      return;
    }

    if (e.target.closest('#openForgotBtn')) {
      state.authTab = 'forgot';
      state.authError = '';
      state.authSuccess = '';
      state.forgotEmail = '';
      render();
      return;
    }

    if (e.target.closest('#cancelForgotBtn')) {
      state.forgotEmail = '';
      state.authError = '';
      state.authSuccess = '';
      render();
      return;
    }

    if (e.target.closest('#resendResetBtn')) {
      if (!state.forgotEmail) return;
      const res = await api('/api/auth.php?action=forgot_password', {
        method: 'POST',
        body: { email: state.forgotEmail }
      });
      if (res.ok) toast('New reset code sent!');
      else toast(res.error || 'Could not resend reset code');
      return;
    }

    if (e.target.closest('#cancelVerifyBtn')) {
      state.pendingEmail = '';
      state.authError = '';
      render();
      return;
    }

    if (e.target.closest('#resendCodeBtn')) {
      if (!state.pendingEmail) return;
      const res = await api('/api/auth.php?action=resend_code', {
        method: 'POST',
        body: { email: state.pendingEmail }
      });
      if (res.ok) toast('New verification code sent!');
      else toast(res.error || 'Could not resend code');
      return;
    }

    const colorSwatch = e.target.closest('[data-pick-color]');
    if (colorSwatch) {
      const col = colorSwatch.getAttribute('data-pick-color');
      const hiddenInput = document.getElementById('profileColorInput');
      if (hiddenInput) hiddenInput.value = col;
      document.querySelectorAll('.color-swatch').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-pick-color') === col);
      });
      return;
    }

    if (e.target.closest('#openComposerBtn, #qcTriggerBtn, #qcPhotoBtn, #qcPostBtn')) {
      const clickedPhoto = !!e.target.closest('#qcPhotoBtn');
      state.modal = 'composer';
      state.selectedTrack = null;
      clearComposerPhotoState();
      state.spotifyQuery = '';
      state.spotifyError = '';
      renderModal();
      if (clickedPhoto) {
        const photoLbl = document.getElementById('postPhotoLabel');
        if (photoLbl) photoLbl.style.borderColor = 'var(--teal)';
      }
      return;
    }

    if (e.target.closest('#openSpotifySearchBtn, #qcSpotifyBtn')) {
      state.modal = 'spotify';
      state.selectedTrack = null;
      state.spotifyQuery = '';
      state.spotifyError = '';
      renderModal();
      searchSpotify('Taimour Baig');
      return;
    }

    if (e.target.closest('#roomQueueSpotifyBtn')) {
      state.modal = 'room_spotify';
      state.selectedTrack = null;
      state.spotifyQuery = '';
      state.spotifyError = '';
      renderModal();
      searchSpotify('Taimour Baig');
      return;
    }

    if (e.target.closest('#tapToSyncAudioBtn')) {
      state.autoplayBlocked = false;
      if (state.route === 'rooms' && state.activeRoomId) {
        await syncRoomState(state.activeRoomId, true);
        const room = state.rooms.find(r => r.id === state.activeRoomId);
        if (room && room.playback && room.playback.isPlaying) {
          resumeActivePlayer();
        } else {
          toast('Synced with room (paused by admin)');
        }
      } else {
        resumeActivePlayer();
      }
      return;
    }

    if (e.target.closest('#roomSyncToggleBtn')) {
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (!room || !room.nowPlaying) return;
      const currentlyPlaying = room.playback ? !!room.playback.isPlaying : false;
      const curPos = (activeEngine && state.nowPlaying)
        ? getActivePositionSec()
        : Number(room.playback ? (room.playback.positionSec || 0) : 0);
      const res = await api('/api/social.php?action=room_playback', {
        method: 'POST',
        body: {
          roomId: room.id,
          track: room.nowPlaying,
          isPlaying: !currentlyPlaying,
          positionSec: curPos
        }
      });
      if (res.ok) {
        await syncRoomState(room.id, true);
      } else {
        toast(res.error || 'Unable to control room playback');
      }
      return;
    }

    const permBtn = e.target.closest('[data-room-perm]');
    if (permBtn) {
      const perm = permBtn.getAttribute('data-room-perm');
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (!room) return;
      const res = await api('/api/social.php?action=room_settings', {
        method: 'POST',
        body: { roomId: room.id, musicPermission: perm, moderators: room.moderators || [] }
      });
      if (res.ok) {
        room.musicPermission = res.musicPermission;
        room.moderators = res.moderators;
        toast('Room music permissions updated');
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Only the room admin can change permissions');
      }
      return;
    }

    const modChip = e.target.closest('[data-toggle-room-mod]');
    if (modChip) {
      const modId = modChip.getAttribute('data-toggle-room-mod');
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (!room) return;
      const currentMods = Array.isArray(room.moderators) ? [...room.moderators] : [];
      const idx = currentMods.indexOf(modId);
      if (idx >= 0) currentMods.splice(idx, 1);
      else currentMods.push(modId);
      const res = await api('/api/social.php?action=room_settings', {
        method: 'POST',
        body: { roomId: room.id, musicPermission: room.musicPermission || 'moderators', moderators: currentMods }
      });
      if (res.ok) {
        room.moderators = res.moderators;
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Could not update moderators');
      }
      return;
    }

    if (e.target.closest('#openCreateCircleBtn')) {
      state.modal = 'create_circle';
      renderModal();
      return;
    }

    const openCircleBtn = e.target.closest('[data-open-circle]');
    if (openCircleBtn) {
      state.activeCircleId = openCircleBtn.getAttribute('data-open-circle');
      state.route = 'circles';
      stopAllPollers();
      render();
      return;
    }

    if (e.target.closest('#backToCirclesBtn')) {
      state.activeCircleId = null;
      render();
      return;
    }

    if (e.target.closest('#backToRoomsBtn')) {
      state.activeRoomId = null;
      stopRoomPolling();
      render();
      return;
    }

    if (e.target.closest('#openCircleComposerBtn')) {
      state.modal = 'composer';
      state.selectedTrack = null;
      clearComposerPhotoState();
      state.spotifyQuery = '';
      state.spotifyError = '';
      renderModal();
      return;
    }

    if (e.target.closest('#openCreateRoomBtn')) {
      state.modal = 'create_room';
      renderModal();
      return;
    }

    if (e.target.closest('#addStoryTrigger')) {
      state.modal = 'create_story';
      renderModal();
      return;
    }

    const storyUserBtn = e.target.closest('[data-view-story-user]');
    if (storyUserBtn) {
      const targetUid = storyUserBtn.getAttribute('data-view-story-user');
      const group = getGroupedStories().find(g => g.userId === targetUid);
      if (group && group.firstUnseen) {
        state.viewingStoryId = group.firstUnseen.id;
        state.showStoryViewers = false;
        state.modal = 'view_story';
        renderModal();
        markStoryViewed(state.viewingStoryId);
      }
      return;
    }

    const jumpStoryBtn = e.target.closest('[data-jump-story]');
    if (jumpStoryBtn) {
      const targetSid = jumpStoryBtn.getAttribute('data-jump-story');
      if (targetSid) {
        state.viewingStoryId = targetSid;
        state.showStoryViewers = false;
        renderModal();
        markStoryViewed(targetSid);
      }
      return;
    }

    const storyBtn = e.target.closest('[data-view-story]');
    if (storyBtn) {
      state.viewingStoryId = storyBtn.getAttribute('data-view-story');
      state.showStoryViewers = false;
      state.modal = 'view_story';
      renderModal();
      markStoryViewed(state.viewingStoryId);
      return;
    }

    if (e.target.closest('#prevStoryBtn') || e.target.closest('#nextStoryBtn')) {
      const orderedStories = getOrderedStoriesForNavigation();
      const idx = orderedStories.findIndex(x => x.id === state.viewingStoryId);
      const dir = e.target.closest('#nextStoryBtn') ? 1 : -1;
      const next = orderedStories[idx + dir];
      if (next) {
        state.viewingStoryId = next.id;
        state.showStoryViewers = false;
        renderModal();
        markStoryViewed(next.id);
      }
      return;
    }

    if (e.target.closest('#toggleStoryViewersBtn')) {
      const s = (state.stories || []).find(x => x.id === state.viewingStoryId);
      if (s && state.user && s.userId === state.user.id) {
        state.showStoryViewers = !state.showStoryViewers;
        renderModal();
      }
      return;
    }

    if (e.target.closest('#removeAvatarBtn')) {
      const res = await api('/api/auth.php?action=update_profile', {
        method: 'POST',
        body: { avatar: '' }
      });
      if (res.ok && res.user) {
        syncLocalUser(res.user);
        toast('Profile photo removed');
        render();
      } else {
        toast(res.error || 'Could not remove photo');
      }
      return;
    }

    if (e.target.closest('#openAdjustAvatarBtn') && state.user && state.user.avatar) {
      const img = new Image();
      img.onload = () => {
        state.avatarCrop = {
          imgEl: img,
          zoom: 1,
          panX: 0,
          panY: 0
        };
        state.modal = 'avatar_crop';
        renderModal();
      };
      img.onerror = () => toast('Could not load current photo for framing');
      img.src = safeUrl(state.user.avatar);
      return;
    }

    if (e.target.closest('#resetAvatarCropBtn') && state.avatarCrop) {
      state.avatarCrop.zoom = 1;
      state.avatarCrop.panX = 0;
      state.avatarCrop.panY = 0;
      const zIn = document.getElementById('avatarZoomInput');
      const zLbl = document.getElementById('cropZoomLabel');
      if (zIn) zIn.value = '1';
      if (zLbl) zLbl.textContent = '1.0x';
      drawAvatarCropCanvas();
      return;
    }

    if (e.target.closest('#closeModalBtn2')) {
      closeActiveModal();
      return;
    }

    if (e.target.closest('#saveAvatarCropBtn') && state.avatarCrop) {
      const btn = e.target.closest('#saveAvatarCropBtn');
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        const blob = await renderCroppedAvatarBlob(state.avatarCrop);
        if (!blob) {
          toast('Could not process cropped image');
          return;
        }
        const fd = new FormData();
        fd.append('file', blob, 'avatar.jpg');
        const up = await api('/api/social.php?action=upload', { method: 'POST', body: fd });
        if (!up.ok || !up.url) {
          toast(up.error || 'Photo upload failed');
          return;
        }
        const res = await api('/api/auth.php?action=update_profile', {
          method: 'POST',
          body: { avatar: up.url, avatarRatio: 'circle' }
        });
        if (res.ok && res.user) {
          syncLocalUser(res.user);
          if (state.avatarCrop.objectUrl) {
            try { URL.revokeObjectURL(state.avatarCrop.objectUrl); } catch (_) {}
          }
          state.avatarCrop = null;
          state.modal = null;
          toast('Profile picture updated!');
          render();
        } else {
          toast(res.error || 'Could not save profile picture');
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Profile Photo';
      }
      return;
    }

    if (e.target.closest('#resetPostCropBtn') && state.postCrop) {
      state.postCrop.crop = { x: 0, y: 0, w: 1, h: 1 };
      updateFreeCropBoxDom();
      return;
    }

    if (e.target.closest('#clearPostPhotoBtn')) {
      const fileEl = document.getElementById('postImageFile');
      if (fileEl) fileEl.value = '';
      clearComposerPhotoState();
      renderComposerPhotoPreview();
      return;
    }

    const likeStoryBtn = e.target.closest('[data-like-story]');
    if (likeStoryBtn && state.user) {
      const storyId = likeStoryBtn.getAttribute('data-like-story');
      const uId = state.user.id;
      const s = state.stories.find(x => x.id === storyId);
      const updateStoryLikeUi = (likesArr) => {
        const likedNow = likesArr.includes(uId);
        document.querySelectorAll(`[data-like-story="${CSS.escape(storyId)}"]`).forEach(btn => {
          btn.classList.toggle('liked', likedNow);
          btn.innerHTML = `${likedNow ? '♥' : '♡'} <span>${likesArr.length}</span>`;
        });
      };
      if (s) {
        s.likes = Array.isArray(s.likes) ? [...s.likes] : [];
        const lIdx = s.likes.indexOf(uId);
        if (lIdx >= 0) s.likes.splice(lIdx, 1);
        else s.likes.push(uId);
        updateStoryLikeUi(s.likes);
      }
      const res = await api('/api/social.php?action=like_story', {
        method: 'POST',
        body: { storyId }
      });
      if (res.ok && res.story) {
        const idx = state.stories.findIndex(x => x.id === storyId);
        if (idx >= 0) state.stories[idx] = res.story;
        updateStoryLikeUi(Array.isArray(res.story.likes) ? res.story.likes : []);
      }
      return;
    }

    const delStoryBtn = e.target.closest('#deleteStoryBtn');
    if (delStoryBtn) {
      state.deletingStoryId = delStoryBtn.getAttribute('data-story-id');
      state.modal = 'confirm_delete_story';
      renderModal();
      return;
    }

    if (e.target.closest('#cancelDeleteStoryBtn')) {
      state.deletingStoryId = null;
      if (state.viewingStoryId) {
        state.modal = 'view_story';
        renderModal();
      } else {
        closeActiveModal();
      }
      return;
    }

    if (e.target.closest('#confirmDeleteStoryBtn') && state.deletingStoryId) {
      const btn = e.target.closest('#confirmDeleteStoryBtn');
      const storyId = state.deletingStoryId;
      const lockKey = `delete_story:${storyId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      btn.disabled = true;
      try {
        const res = await api('/api/social.php?action=delete_story', {
          method: 'POST',
          body: { storyId }
        });
        state.deletingStoryId = null;
        if (res.ok) {
          state.stories = state.stories.filter(x => x.id !== storyId);
          state.modal = null;
          lastFeedSig = buildFeedSig(state.posts, state.stories, state.notifications);
          toast('Story deleted');
          render();
        } else {
          state.modal = null;
          toast(res.error || 'Could not delete story');
          renderModal();
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    if (e.target.id === 'closeModalBackdrop') {
      if (justFinishedCropDrag) return;
      closeActiveModal();
      return;
    }
    if (e.target.closest('#closeModalBtn, #cancelLogoutModalBtn')) {
      closeActiveModal();
      return;
    }

    if (e.target.closest('#runSpotifySearchBtn')) {
      const q = document.getElementById('spotifyQueryInput')?.value || '';
      searchSpotify(q);
      return;
    }

    if (e.target.closest('#clearSelectedTrackBtn')) {
      state.selectedTrack = null;
      renderSpotifyModalParts();
      if (!isRoomQueue) renderComposerPhotoPreview();
      return;
    }

    const presetBtn = e.target.closest('[data-clip-preset]');
    if (presetBtn && state.selectedTrack) {
      const preset = presetBtn.getAttribute('data-clip-preset');
      const maxDur = getTrackDurationSec(state.selectedTrack);
      const s = Number(state.selectedTrack.startSec || 0);
      if (preset === 'full') {
        state.selectedTrack.startSec = 0;
        state.selectedTrack.endSec = maxDur;
      } else {
        const len = Number(preset) || 30;
        const clampedStart = Math.max(0, Math.min(s, maxDur - Math.min(len, maxDur)));
        state.selectedTrack.startSec = clampedStart;
        state.selectedTrack.endSec = Math.min(maxDur, clampedStart + len);
      }
      updateClipUiFromSelectedTrack();
      return;
    }

    if (e.target.closest('#previewSelectedClipBtn') && state.selectedTrack) {
      await playTrack(state.selectedTrack, {
        seekSec: Number(state.selectedTrack.startSec || 0),
        shouldPlay: true
      });
      return;
    }

    if (e.target.closest('#connectSpotifyBtn')) {
      window.location.href = '/api/spotify/login.php';
      return;
    }

    if (e.target.closest('#disconnectSpotifyBtn')) {
      const res = await api('/api/spotify/token.php?action=disconnect', { method: 'POST' });
      if (res && res.ok) {
        if (spotifyPlayer) {
          try { spotifyPlayer.disconnect(); } catch (_) {}
          spotifyPlayer = null;
          spotifyDeviceId = '';
          spotifySdkReady = false;
        }
        state.spotifyAuth = {
          connected: false,
          isPremium: false,
          product: '',
          displayName: '',
          redirectUri: res.redirectUri || state.spotifyAuth.redirectUri || ''
        };
        toast('Spotify account disconnected');
        render();
      }
      return;
    }

    const pickSourceBtn = e.target.closest('[data-pick-source]');
    if (pickSourceBtn && state.selectedTrack) {
      const src = pickSourceBtn.getAttribute('data-pick-source');
      if (src === 'spotify' && !state.spotifyAuth.isPremium) {
        toast('Link a Spotify Premium account to post/play via Spotify SDK — using YouTube for Free users.');
        return;
      }
      state.selectedTrack.source = src;
      renderSpotifyModalParts();
      if (state.modal !== 'room_spotify') renderComposerPhotoPreview();
      return;
    }

    const pickBtn = e.target.closest('[data-pick-track]');
    if (pickBtn) {
      const idx = Number(pickBtn.getAttribute('data-pick-track'));
      const baseTrack = state.spotifyResults[idx];
      if (!baseTrack) return;
      const maxDur = getTrackDurationSec(baseTrack);
      state.selectedTrack = {
        ...baseTrack,
        source: state.spotifyAuth.isPremium ? 'spotify' : 'youtube',
        startSec: 0,
        endSec: state.modal === 'room_spotify' ? null : Math.min(30, maxDur)
      };
      renderSpotifyModalParts();
      if (state.modal !== 'room_spotify') renderComposerPhotoPreview();

      // Background-resolve full YouTube + preview URL so clip preview/duration is ready
      const pickedId = baseTrack.id;
      resolveTrackMedia(baseTrack).then((media) => {
        if (state.selectedTrack && state.selectedTrack.id === pickedId) {
          if (media.previewUrl) state.selectedTrack.previewUrl = media.previewUrl;
          if (media.youtubeId) state.selectedTrack.youtubeId = media.youtubeId;
          if (media.youtubeCandidates) state.selectedTrack.youtubeCandidates = media.youtubeCandidates;
          if (media.youtubeDurationSec && !state.selectedTrack.durationMs) {
            state.selectedTrack.durationMs = media.youtubeDurationSec * 1000;
          }
          if (state.modal !== 'room_spotify') {
            updateClipUiFromSelectedTrack();
          }
        }
      });
      return;
    }

    if (e.target.closest('#submitPostBtn')) {
      if (isSubmittingAction) return;
      const btn = e.target.closest('#submitPostBtn');
        const text = document.getElementById('postTextInput')?.value || '';
        const mood = document.getElementById('postMoodSelect')?.value || 'Chill';
        const circle = document.getElementById('postCircleSelect')?.value || 'General Baithak';
        const anonymous = !!document.getElementById('postAnonymousCheck')?.checked;
        const fileInput = document.getElementById('postImageFile');
      isSubmittingAction = true;
      if (btn) btn.disabled = true;
      try {
        let images = [];
        const pc = state.postCrop;
        if (pc && pc.imgEl) {
          const c = pc.crop || { x: 0, y: 0, w: 1, h: 1 };
          const isCropped = c.x > 0.004 || c.y > 0.004 || c.w < 0.996 || c.h < 0.996;
          const fd = new FormData();
          if (isCropped) {
            const croppedBlob = await renderCroppedPostBlob(pc);
            if (!croppedBlob) {
              toast('Could not process cropped photo');
              return;
            }
            fd.append('file', croppedBlob, 'post-cropped.jpg');
          } else if (pc.file) {
            fd.append('file', pc.file);
          }
          const up = await api('/api/social.php?action=upload', { method: 'POST', body: fd });
          if (!up.ok || !up.url) {
            toast(up.error || 'Image upload failed');
            return;
          }
          images.push(up.url);
        } else if (fileInput && fileInput.files && fileInput.files[0]) {
          const fd = new FormData();
          fd.append('file', fileInput.files[0]);
          const up = await api('/api/social.php?action=upload', { method: 'POST', body: fd });
          if (!up.ok || !up.url) {
            toast(up.error || 'Image upload failed');
            return;
          }
          images.push(up.url);
        }
        let trackToPost = state.selectedTrack ? { ...state.selectedTrack } : null;
        if (trackToPost && !trackToPost.youtubeId && !trackToPost.previewUrl) {
          const media = await resolveTrackMedia(trackToPost);
          if (media.previewUrl) trackToPost.previewUrl = media.previewUrl;
          if (media.youtubeId) trackToPost.youtubeId = media.youtubeId;
          if (media.youtubeCandidates) trackToPost.youtubeCandidates = media.youtubeCandidates;
        }
        const res = await api('/api/posts.php?action=create', {
          method: 'POST',
          body: {
            text,
            mood,
            circle,
            track: trackToPost,
            images,
            imageRatio: 'auto',
            imageFocus: 'center',
            anonymous
          }
        });
        if (res.ok) {
          state.modal = null;
          state.selectedTrack = null;
          clearComposerPhotoState();
          if (res.post) state.posts.unshift(res.post);
          toast('Published to Baithak!');
          render();
        } else {
          toast(res.error || 'Could not publish post');
        }
      } finally {
        isSubmittingAction = false;
        if (btn) btn.disabled = false;
      }
      return;
    }

    if (e.target.closest('#submitRoomTrackBtn')) {
      if (isSubmittingAction || !state.selectedTrack || !state.activeRoomId) return;
      const btn = e.target.closest('#submitRoomTrackBtn');
      isSubmittingAction = true;
      if (btn) btn.disabled = true;
      try {
        const trackWithAudio = { ...state.selectedTrack, startSec: null, endSec: null };
        const media = await resolveTrackMedia(trackWithAudio);
        if (media.previewUrl) trackWithAudio.previewUrl = media.previewUrl;
        if (media.youtubeId) trackWithAudio.youtubeId = media.youtubeId;
        if (media.youtubeCandidates) trackWithAudio.youtubeCandidates = media.youtubeCandidates;
        if (media.youtubeDurationSec && !trackWithAudio.durationMs) {
          trackWithAudio.durationMs = media.youtubeDurationSec * 1000;
        }

        const res = await api('/api/social.php?action=room_playback', {
          method: 'POST',
          body: { roomId: state.activeRoomId, track: trackWithAudio, isPlaying: true, positionSec: 0, announce: true }
        });
        if (res.ok) {
          state.modal = null;
          renderModal();
          await syncRoomState(state.activeRoomId, true);
        } else {
          toast(res.error || 'Unable to change room song');
        }
      } finally {
        isSubmittingAction = false;
        if (btn) btn.disabled = false;
      }
      return;
    }

    const toggleMuteBtn = e.target.closest('[data-toggle-post-mute]');
    if (toggleMuteBtn) {
      const postId = toggleMuteBtn.getAttribute('data-toggle-post-mute');
      if (state.nowPlayingPostId !== postId) {
        const post = state.posts.find(p => p.id === postId)
          || state.searchResults.posts.find(p => p.id === postId)
          || state.viewingProfilePosts.find(p => p.id === postId)
          || state.savedPosts.find(p => p.id === postId);
        state.postAudioMuted = false;
        if (post && post.track) {
          await playTrack(post.track, { inlinePostId: postId });
        }
      } else {
        state.postAudioMuted = !state.postAudioMuted;
        applyAudioMuteState();
        if (!state.postAudioMuted && !state.isPlaying) {
          resumeActivePlayer();
        }
      }
      return;
    }

    const playBtn = e.target.closest('[data-play-track]');
    if (playBtn) {
      const track = JSON.parse(playBtn.getAttribute('data-play-track'));
      const inRoomStage = !!playBtn.closest('#roomNowPlayingWrap');
      const postCard = playBtn.closest('.post-card[data-post-id]');
      if (inRoomStage) {
        const room = state.rooms.find(r => r.id === state.activeRoomId);
        if (room && state.activeRoomAccess.canControlMusic) {
          const fullTrack = { ...track, startSec: null, endSec: null };
          const media = await resolveTrackMedia(fullTrack);
          if (media.previewUrl) fullTrack.previewUrl = media.previewUrl;
          if (media.youtubeId) fullTrack.youtubeId = media.youtubeId;
          if (media.youtubeCandidates) fullTrack.youtubeCandidates = media.youtubeCandidates;
          if (media.youtubeDurationSec && !fullTrack.durationMs) fullTrack.durationMs = media.youtubeDurationSec * 1000;
          await api('/api/social.php?action=room_playback', {
            method: 'POST',
            body: { roomId: room.id, track: fullTrack, isPlaying: true, positionSec: 0 }
          });
          await syncRoomState(room.id, true);
        } else {
          await playTrack(track, { roomTitle: room ? room.title : 'Room' });
        }
      } else if (postCard) {
        await playTrack(track, { inlinePostId: postCard.getAttribute('data-post-id') });
      } else {
        await playTrack(track);
      }
      return;
    }

    if (e.target.closest('#globalTogglePlayBtn')) {
      toggleAudio();
      return;
    }

    if (e.target.closest('#globalLoopBtn')) {
      state.loopAudio = !state.loopAudio;
      const audio = document.getElementById('spotifyAudioPlayer');
      if (audio) audio.loop = state.loopAudio && !state.nowPlayingRoomTitle && !(state.nowPlaying && state.nowPlaying.endSec != null);
      updateGlobalPlayerButtons();
      return;
    }

    const progTrack = e.target.closest('#playerProgressTrack');
    if (progTrack && state.nowPlaying) {
      const rect = progTrack.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const isRoom = !!state.nowPlayingRoomTitle;
      const t = state.nowPlaying;
      const clipStart = (!isRoom && t.startSec != null) ? Number(t.startSec) : 0;
      const clipEnd = (!isRoom && t.endSec != null && Number(t.endSec) > clipStart) ? Number(t.endSec) : 0;
      const targetSec = clipEnd > clipStart
        ? clipStart + ratio * (clipEnd - clipStart)
        : ratio * getActiveDurationSec();
      seekActivePlayer(targetSec);
      if (isRoom && state.activeRoomId && state.activeRoomAccess.canControlMusic) {
        api('/api/social.php?action=room_playback', {
          method: 'POST',
          body: { roomId: state.activeRoomId, track: t, isPlaying: state.isPlaying, positionSec: targetSec }
        });
      }
      return;
    }

    if (e.target.closest('#globalMinimizeBtn')) {
      playerMinimized = !playerMinimized;
      const gp = document.querySelector('.global-player');
      const minBtn = document.getElementById('globalMinimizeBtn');
      if (gp) gp.classList.toggle('minimized', playerMinimized);
      if (minBtn) {
        minBtn.textContent = playerMinimized ? '▴' : '▾';
        minBtn.title = playerMinimized ? 'Expand player' : 'Minimize player';
      }
      return;
    }

    if (e.target.closest('#closeGlobalPlayerBtn')) {
      stopGlobalPlayer();
      return;
    }

    const focusCommentBtn = e.target.closest('[data-focus-comment]');
    if (focusCommentBtn) {
      const postId = focusCommentBtn.getAttribute('data-focus-comment');
      const card = focusCommentBtn.closest('.post-card') || document.querySelector(`.post-card[data-post-id="${CSS.escape(postId)}"]`);
      const list = card ? card.querySelector('.comment-list') : null;
      const isExpanded = state.expandedComments.has(postId);
      if (isExpanded) {
        state.expandedComments.delete(postId);
        if (list) list.classList.add('hidden');
      } else {
        state.expandedComments.add(postId);
        if (list) list.classList.remove('hidden');
        const input = card ? card.querySelector('.comment-input-row input') : null;
        if (input) {
          input.scrollIntoView({ behavior: 'smooth', block: 'center' });
          input.focus();
        }
      }
      return;
    }

    const likeBtn = e.target.closest('[data-like-post]');
    if (likeBtn && state.user) {
      const postId = likeBtn.getAttribute('data-like-post');
      const lockKey = `like:${postId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      try {
        const uid = state.user.id;
        const lists = [state.posts, state.savedPosts, state.searchResults.posts, state.viewingProfilePosts];
        const targetPost = lists.map(a => (a || []).find(x => x.id === postId)).find(Boolean);
        const prevLikes = targetPost ? [...(targetPost.likes || [])] : null;
        if (targetPost) {
          const idx = targetPost.likes.indexOf(uid);
          const nextLikes = [...targetPost.likes];
          if (idx >= 0) nextLikes.splice(idx, 1);
          else nextLikes.push(uid);
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p) p.likes = nextLikes;
          });
          updateSinglePostCardInPlace(postId);
        }
        const res = await api('/api/posts.php?action=like', { method: 'POST', body: { postId } });
        if (res.ok) {
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p) p.likes = res.likes;
          });
          if (!updateSinglePostCardInPlace(postId)) render();
        } else if (prevLikes) {
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p) p.likes = prevLikes;
          });
          updateSinglePostCardInPlace(postId);
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-post]');
    if (deleteBtn) {
      state.deletingPostId = deleteBtn.getAttribute('data-delete-post');
      state.modal = 'confirm_delete_post';
      renderModal();
      return;
    }

    if (e.target.closest('#cancelDeletePostBtn')) {
      state.deletingPostId = null;
      closeActiveModal();
      return;
    }

    if (e.target.closest('#confirmDeletePostBtn') && state.deletingPostId) {
      const btn = e.target.closest('#confirmDeletePostBtn');
      const postId = state.deletingPostId;
      const lockKey = `delete:${postId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      btn.disabled = true;
      try {
        const res = await api('/api/posts.php?action=delete', { method: 'POST', body: { postId } });
        state.deletingPostId = null;
        state.modal = null;
        if (res.ok) {
          toast('Post deleted');
          state.posts = state.posts.filter(p => p.id !== postId);
          state.savedPosts = state.savedPosts.filter(p => p.id !== postId);
          state.viewingProfilePosts = state.viewingProfilePosts.filter(p => p.id !== postId);
          state.searchResults.posts = state.searchResults.posts.filter(p => p.id !== postId);
          lastFeedSig = buildFeedSig(state.posts, state.stories, state.notifications);
          render();
        } else {
          toast(res.error || 'Could not delete post');
          renderModal();
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    const saveBtn = e.target.closest('[data-save-post]');
    if (saveBtn && state.user) {
      const postId = saveBtn.getAttribute('data-save-post');
      const lockKey = `save:${postId}`;
      if (inFlightActions.has(lockKey)) return;
      inFlightActions.add(lockKey);
      try {
        const uid = state.user.id;
        const lists = [state.posts, state.savedPosts, state.searchResults.posts, state.viewingProfilePosts];
        const targetPost = lists.map(a => (a || []).find(x => x.id === postId)).find(Boolean);
        const prevSaved = targetPost ? [...(targetPost.savedBy || [])] : null;
        if (targetPost) {
          const idx = targetPost.savedBy.indexOf(uid);
          const nextSaved = [...targetPost.savedBy];
          if (idx >= 0) nextSaved.splice(idx, 1);
          else nextSaved.push(uid);
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p) p.savedBy = nextSaved;
          });
          updateSinglePostCardInPlace(postId);
        }
        const res = await api('/api/posts.php?action=save', { method: 'POST', body: { postId } });
        if (res.ok) {
          toast(res.saved ? 'Saved to bookmarks' : 'Removed from bookmarks');
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p && res.savedBy) p.savedBy = res.savedBy;
          });
          if (!res.saved && state.route === 'bookmarks') {
            state.savedPosts = state.savedPosts.filter(p => p.id !== postId);
            render();
          } else if (!updateSinglePostCardInPlace(postId)) {
            render();
          }
        } else if (prevSaved) {
          lists.forEach(arr => {
            const p = (arr || []).find(x => x.id === postId);
            if (p) p.savedBy = prevSaved;
          });
          updateSinglePostCardInPlace(postId);
        }
      } finally {
        inFlightActions.delete(lockKey);
      }
      return;
    }

    const tagChip = e.target.closest('[data-tag]');
    if (tagChip) {
      await runGlobalSearch('#' + tagChip.getAttribute('data-tag'));
      return;
    }

    const moodBtn = e.target.closest('[data-mood]');
    if (moodBtn) {
      state.mood = moodBtn.getAttribute('data-mood');
      document.querySelectorAll('.mood-tabs button').forEach(b => {
        b.classList.toggle('selected', b.getAttribute('data-mood') === state.mood);
      });
      await loadPosts();
      return;
    }

    const circleBtn = e.target.closest('[data-toggle-circle]');
    if (circleBtn && state.user) {
      const circleId = circleBtn.getAttribute('data-toggle-circle');
      const uid = state.user.id;
      const circle = state.circles.find(c => c.id === circleId);
      if (circle) {
        const members = Array.isArray(circle.members) ? [...circle.members] : [];
        const idx = members.indexOf(uid);
        if (idx >= 0) members.splice(idx, 1);
        else members.push(uid);
        circle.members = members;
        render();
      }
      const res = await api('/api/social.php?action=toggle_circle', { method: 'POST', body: { circleId } });
      if (res.ok) {
        toast(res.joined ? 'Joined circle!' : 'Left circle');
      }
      return;
    }

    const openRoomBtn = e.target.closest('[data-open-room]');
    if (openRoomBtn) {
      stopDmPolling();
      state.activeRoomId = openRoomBtn.getAttribute('data-open-room');
      state.route = 'rooms';
      render();
      await syncRoomState(state.activeRoomId, true);
      startRoomPolling();
      return;
    }

    const joinRoomBtn = e.target.closest('[data-join-room]');
    if (joinRoomBtn) {
      const roomId = joinRoomBtn.getAttribute('data-join-room');
      stopDmPolling();
      const res = await api('/api/social.php?action=join_room', {
        method: 'POST',
        body: { roomId }
      });
      if (!res.ok) {
        toast(res.error || 'Could not join room');
        if (res.expired) {
          state.rooms = state.rooms.filter(r => r.id !== roomId);
          render();
        }
        return;
      }
      if (res.room) {
        const idx = state.rooms.findIndex(r => r.id === roomId);
        if (idx >= 0) state.rooms[idx] = res.room;
        else state.rooms.unshift(res.room);
      }
      if (res.pendingApproval) {
        toast('Join request sent — waiting for host approval');
        render();
      } else if (res.requestCancelled) {
        toast('Room join request cancelled');
        render();
      } else {
        state.activeRoomId = roomId;
        state.route = 'rooms';
        render();
        await syncRoomState(state.activeRoomId, true);
        startRoomPolling();
        toast('Joined room!');
      }
      return;
    }

    const leaveRoomBtn = e.target.closest('[data-leave-room]');
    if (leaveRoomBtn) {
      const roomId = leaveRoomBtn.getAttribute('data-leave-room');
      const res = await api('/api/social.php?action=leave_room', {
        method: 'POST',
        body: { roomId }
      });
      if (res.ok && res.room) {
        const idx = state.rooms.findIndex(r => r.id === roomId);
        if (idx >= 0) state.rooms[idx] = res.room;
        if (state.nowPlayingRoomTitle === res.room.title) {
          stopGlobalPlayer();
        }
      } else {
        stopGlobalPlayer();
      }
      if (state.activeRoomId === roomId) {
        state.activeRoomId = null;
        state.activeRoomAccess = { isHost: false, canControlMusic: false, isJoined: false };
      }
      stopRoomPolling();
      toast('Left room');
      render();
      return;
    }

    const deleteRoomBtn = e.target.closest('[data-delete-room]');
    if (deleteRoomBtn) {
      state.deletingRoomId = deleteRoomBtn.getAttribute('data-delete-room');
      state.modal = 'confirm_delete_room';
      renderModal();
      return;
    }

    if (e.target.closest('#confirmDeleteRoomBtn') && state.deletingRoomId) {
      const roomId = state.deletingRoomId;
      const res = await api('/api/social.php?action=delete_room', {
        method: 'POST',
        body: { roomId }
      });
      state.modal = null;
      state.deletingRoomId = null;
      if (res.ok) {
        const removed = state.rooms.find(r => r.id === roomId);
        state.rooms = state.rooms.filter(r => r.id !== roomId);
        if (state.activeRoomId === roomId) {
          state.activeRoomId = null;
          state.activeRoomAccess = { isHost: false, canControlMusic: false, isJoined: false };
          stopRoomPolling();
        }
        if (removed && state.nowPlayingRoomTitle === removed.title) {
          stopGlobalPlayer();
        }
        toast('Room deleted');
        render();
      } else {
        toast(res.error || 'Could not delete room');
      }
      return;
    }

    if (e.target.closest('#toggleRoomApprovalBtn')) {
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (!room) return;
      const nextApproval = !room.requireApproval;
      const res = await api('/api/social.php?action=room_settings', {
        method: 'POST',
        body: {
          roomId: room.id,
          musicPermission: room.musicPermission || 'host_only',
          moderators: room.moderators || [],
          requireApproval: nextApproval
        }
      });
      if (res.ok && res.room) {
        const idx = state.rooms.findIndex(r => r.id === room.id);
        if (idx >= 0) state.rooms[idx] = res.room;
        toast(nextApproval ? 'Admin approval enabled' : 'Room is now open to join');
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Could not update room approval');
      }
      return;
    }

    const roomDecisionBtn = e.target.closest('[data-room-decision]');
    if (roomDecisionBtn && state.activeRoomId) {
      const decision = roomDecisionBtn.getAttribute('data-room-decision');
      const targetUserId = roomDecisionBtn.getAttribute('data-target-user');
      const res = await api('/api/social.php?action=room_join_decision', {
        method: 'POST',
        body: { roomId: state.activeRoomId, targetUserId, decision }
      });
      if (res.ok && res.room) {
        const idx = state.rooms.findIndex(r => r.id === state.activeRoomId);
        if (idx >= 0) state.rooms[idx] = res.room;
        toast(decision === 'approve' ? 'Member approved!' : 'Request declined');
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Could not update join request');
      }
      return;
    }

    const kickBtn = e.target.closest('[data-kick-member]');
    if (kickBtn && state.activeRoomId) {
      const targetUserId = kickBtn.getAttribute('data-kick-member');
      const res = await api('/api/social.php?action=room_manage_member', {
        method: 'POST',
        body: { roomId: state.activeRoomId, targetUserId, mode: 'kick' }
      });
      if (res.ok && res.room) {
        const idx = state.rooms.findIndex(r => r.id === state.activeRoomId);
        if (idx >= 0) state.rooms[idx] = res.room;
        toast('Member removed from room');
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Could not remove member');
      }
      return;
    }

    if (e.target.closest('#addRoomMemberBtn') && state.activeRoomId) {
      const sel = document.getElementById('addRoomMemberSelect');
      const targetUserId = sel ? sel.value : '';
      if (!targetUserId) {
        toast('Select a member to add');
        return;
      }
      const res = await api('/api/social.php?action=room_manage_member', {
        method: 'POST',
        body: { roomId: state.activeRoomId, targetUserId, mode: 'add' }
      });
      if (res.ok && res.room) {
        const idx = state.rooms.findIndex(r => r.id === state.activeRoomId);
        if (idx >= 0) state.rooms[idx] = res.room;
        toast('Member added to room!');
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Could not add member');
      }
      return;
    }

    const peerBtn = e.target.closest('[data-select-peer]');
    if (peerBtn) {
      const peerId = peerBtn.getAttribute('data-select-peer');
      state.activePeerId = peerId;
      state.dmSearch = '';
      state.dmMessages = [];
      render();
      await loadMessages(peerId);
      startDmPolling();
      return;
    }

    if (e.target.closest('#markReadBtn')) {
      state.notifications.forEach(n => { n.unread = false; });
      render();
      api('/api/social.php?action=mark_notifications_read', { method: 'POST' });
      return;
    }
  });

  // Double-tap post card to like
  document.addEventListener('dblclick', async (e) => {
    const card = e.target.closest('.post-card');
    if (!card || e.target.closest('button, input, textarea, a, [data-tag], [data-view-user], .comment-list, .track-card')) return;
    const burst = document.createElement('div');
    burst.className = 'heart-burst';
    burst.textContent = '❤️';
    card.appendChild(burst);
    setTimeout(() => burst.remove(), 800);
    const postId = card.getAttribute('data-post-id');
    const res = await api('/api/posts.php?action=like', { method: 'POST', body: { postId } });
    if (res.ok) {
      [state.posts, state.searchResults.posts, state.viewingProfilePosts].forEach(arr => {
        const p = (arr || []).find(x => x.id === postId);
        if (p) p.likes = res.likes;
      });
      if (!updateSinglePostCardInPlace(postId)) render();
    }
  });

  // Form submissions
  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    const commentForm = e.target.closest('[data-comment-form]');
    if (commentForm) {
      if (commentForm.dataset.submitting === '1') return;
      const postId = commentForm.getAttribute('data-comment-form');
      const input = commentForm.querySelector('input');
      const submitBtn = commentForm.querySelector('button[type="submit"]');
      const text = input.value.trim();
      if (!text) return;
      commentForm.dataset.submitting = '1';
      if (submitBtn) submitBtn.disabled = true;
      const parentCommentId = commentForm.dataset.replyParentId || '';
      let res;
      try {
        res = await api('/api/posts.php?action=comment', {
          method: 'POST',
          body: parentCommentId ? { postId, text, parentCommentId } : { postId, text }
        });
      } finally {
        delete commentForm.dataset.submitting;
        if (submitBtn) submitBtn.disabled = false;
      }
      if (res.ok) {
        [state.posts, state.searchResults.posts, state.viewingProfilePosts].forEach(arr => {
          const p = (arr || []).find(x => x.id === postId);
          if (p) p.comments.push(res.comment);
        });
        input.value = '';
        delete commentForm.dataset.replyParentId;
        delete commentForm.dataset.replyAuthor;
        input.placeholder = t('reply_placeholder', 'Write a thoughtful reply…');
        state.expandedComments.add(postId);
        const list = commentForm.closest('.comment-list');
        if (list) {
          list.classList.remove('hidden');
          const bar = list.querySelector(`[data-replying-bar="${CSS.escape(postId)}"]`);
          if (bar) bar.classList.add('hidden');
          list.classList.remove('empty');
          const row = document.createElement('div');
          const isReply = !!res.comment.parentId;
          row.className = `comment-row ${isReply ? 'comment-reply-row' : ''}`;
          row.setAttribute('data-comment-id', res.comment.id || '');
          if (isReply) row.setAttribute('data-parent-id', res.comment.parentId);
          row.innerHTML = `
            <div class="bubble">
              ${res.comment.userId ? `<button type="button" class="author-link" data-view-user="${esc(res.comment.userId)}"><strong>${esc(res.comment.userName)}</strong></button>` : `<strong>${esc(res.comment.userName)}</strong>`}
              <span style="color:var(--muted);font-size:11px"> ${esc(res.comment.time)}</span>
              <p style="margin:3px 0 0">${esc(res.comment.text)}</p>
              <div class="comment-actions-row">
                <button type="button" class="comment-like-btn" data-like-comment="${esc(res.comment.id)}" data-post-id="${esc(postId)}">♡ <span>0</span></button>
                <button type="button" class="comment-reply-btn" data-reply-comment="${esc(res.comment.id)}" data-post-id="${esc(postId)}" data-comment-author="${esc(res.comment.userName || 'Member')}">Reply</button>
                <button type="button" class="comment-delete-btn" data-delete-comment="${esc(res.comment.id)}" data-post-id="${esc(postId)}">Delete</button>
              </div>
            </div>
          `;
          if (isReply) {
            const parentRow = list.querySelector(`.comment-row[data-comment-id="${CSS.escape(res.comment.parentId)}"]`);
            const existingReplies = list.querySelectorAll(`.comment-row[data-parent-id="${CSS.escape(res.comment.parentId)}"]`);
            const afterNode = existingReplies.length ? existingReplies[existingReplies.length - 1] : parentRow;
            if (afterNode && afterNode.parentNode === list) {
              list.insertBefore(row, afterNode.nextSibling);
            } else {
              list.insertBefore(row, bar || commentForm);
            }
            updateSinglePostCardInPlace(postId);
          } else {
            const insertAnchor = bar || commentForm;
            list.insertBefore(row, insertAnchor);
            updateSinglePostCardInPlace(postId);
          }
        } else {
          render();
        }
      } else {
        toast(res.error || 'Could not post comment');
      }
      return;
    }

    if (e.target.id === 'roomChatForm') {
      const input = document.getElementById('roomChatInput');
      const text = input.value.trim();
      if (!text || !state.activeRoomId) return;
      const res = await api('/api/social.php?action=room_message', {
        method: 'POST',
        body: { roomId: state.activeRoomId, text }
      });
      if (res.ok) {
        input.value = '';
        await syncRoomState(state.activeRoomId, false);
        input.focus();
      } else {
        toast(res.error || 'Could not send message');
      }
      return;
    }

    if (e.target.id === 'dmForm') {
      const input = document.getElementById('dmInput');
      const text = input.value.trim();
      if (!text || !state.activePeerId) return;
      const res = await api('/api/social.php?action=send_message', {
        method: 'POST',
        body: { peerId: state.activePeerId, text }
      });
      if (res.ok) {
        input.value = '';
        if (Array.isArray(res.threads)) {
          state.dmThreads = res.threads;
        }
        await loadMessages(state.activePeerId);
        input.focus();
      } else {
        toast(res.error || 'Could not send direct message');
      }
      return;
    }

    if (e.target.id === 'createRoomForm') {
      const fd = new FormData(e.target);
      const res = await api('/api/social.php?action=create_room', {
        method: 'POST',
        body: {
          title: fd.get('title'),
          topic: fd.get('topic'),
          requireApproval: fd.get('requireApproval') === '1',
          durationMinutes: Number(fd.get('durationMinutes') || 0),
          musicPermission: fd.get('musicPermission') || 'host_only'
        }
      });
      if (res.ok && res.room) {
        state.modal = null;
        state.rooms.unshift(res.room);
        state.activeRoomId = res.room.id;
        state.route = 'rooms';
        stopDmPolling();
        render();
        await syncRoomState(state.activeRoomId, true);
        startRoomPolling();
      } else {
        toast(res.error || 'Could not create room');
      }
      return;
    }

    if (e.target.id === 'createCircleForm') {
      const fd = new FormData(e.target);
      const res = await api('/api/social.php?action=create_circle', {
        method: 'POST',
        body: {
          name: fd.get('name'),
          icon: fd.get('icon') || '✨',
          description: fd.get('description') || ''
        }
      });
      if (res.ok && res.circle) {
        state.modal = null;
        state.circles.push(res.circle);
        state.activeCircleId = res.circle.id;
        state.route = 'circles';
        toast('Circle created!');
        render();
      } else {
        toast(res.error || 'Could not create circle');
      }
      return;
    }

    if (e.target.id === 'manageAccountForm') {
      const fd = new FormData(e.target);
      const mode = String(fd.get('mode') || 'deactivate');
      const password = String(fd.get('password') || '');
      state.accountActionError = '';
      const endpoint = mode === 'delete' ? '/api/auth.php?action=delete_account' : '/api/auth.php?action=deactivate_account';
      const res = await api(endpoint, {
        method: 'POST',
        body: { password }
      });
      if (res.ok) {
        stopAllPollers();
        stopGlobalPlayer();
        state.modal = null;
        state.user = null;
        state.posts = [];
        state.savedPosts = [];
        state.dmThreads = [];
        state.dmMessages = [];
        state.activePeerId = null;
        state.activeRoomId = null;
        state.loggedOut = true;
        state.authTab = 'login';
        state.authSuccess = mode === 'delete'
          ? 'Your account has been permanently deleted.'
          : 'Account deactivated. Sign in anytime to reactivate it.';
        render();
      } else {
        state.accountActionError = res.error || 'Action failed';
        renderModal();
      }
      return;
    }

    if (e.target.id === 'createStoryForm') {
      if (e.target.dataset.submitting === '1') return;
      e.target.dataset.submitting = '1';
      const submitBtn = e.target.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const fd = new FormData(e.target);
        const caption = String(fd.get('caption') || '').trim();
        const fileInput = document.getElementById('storyImageFile');
        let image = '';
        if (fileInput && fileInput.files && fileInput.files[0]) {
          const upFd = new FormData();
          upFd.append('file', fileInput.files[0]);
          const up = await api('/api/social.php?action=upload', { method: 'POST', body: upFd });
          if (!up.ok || !up.url) {
            toast(up.error || 'Story image upload failed');
            return;
          }
          image = up.url;
        }
        const res = await api('/api/social.php?action=create_story', {
          method: 'POST',
          body: { caption, image }
        });
        if (res.ok) {
          state.modal = null;
          closeActiveModal();
          if (res.story) state.stories.unshift(res.story);
          lastFeedSig = buildFeedSig(state.posts, state.stories, state.notifications);
          toast('Story shared for 24 hours!');
          const storiesRow = document.querySelector('.stories-row');
          if (storiesRow && res.story) {
            const st = res.story;
            const item = document.createElement('div');
            item.className = 'story-item';
            item.setAttribute('data-view-story', st.id);
            item.innerHTML = `
              <div class="story-ring">
                <span class="init" style="background:${esc(st.userColor || '#0E8A8C')}">${esc((st.userName || 'S')[0])}</span>
                <b></b>
              </div>
              <span>${esc(st.userName)}</span>
            `;
            const addTrigger = document.getElementById('addStoryTrigger');
            if (addTrigger && addTrigger.nextSibling) {
              storiesRow.insertBefore(item, addTrigger.nextSibling);
            } else {
              storiesRow.appendChild(item);
            }
          } else {
            render();
          }
        } else {
          toast(res.error || 'Could not share story');
        }
      } finally {
        delete e.target.dataset.submitting;
        if (submitBtn) submitBtn.disabled = false;
      }
      return;
    }

    if (e.target.id === 'replyStoryForm') {
      if (e.target.dataset.submitting === '1') return;
      const storyId = e.target.getAttribute('data-story-id');
      const input = document.getElementById('storyReplyInput');
      const text = input ? input.value.trim() : '';
      if (!storyId || !text) return;
      e.target.dataset.submitting = '1';
      try {
        const res = await api('/api/social.php?action=reply_story', {
          method: 'POST',
          body: { storyId, text }
        });
        if (res.ok && res.story) {
          const idx = state.stories.findIndex(x => x.id === storyId);
          if (idx >= 0) state.stories[idx] = res.story;
          if (input) input.value = '';
          const repliesEl = document.getElementById('storyRepliesList');
          const repliesArr = Array.isArray(res.story.replies) ? res.story.replies : [];
          if (repliesEl) {
            const latest = repliesArr[repliesArr.length - 1];
            if (latest) {
              const row = document.createElement('div');
              row.className = 'comment-row';
              row.style.padding = '3px 0';
              row.innerHTML = `
                <div class="bubble">
                  ${latest.userId ? `<button type="button" class="author-link" data-view-user="${esc(latest.userId)}"><strong>${esc(latest.userName)}</strong></button>` : `<strong>${esc(latest.userName)}</strong>`}
                  <span style="color:var(--muted);font-size:10.5px">${esc(formatLocalTime(latest.createdAt, latest.time))}</span>
                  <p style="margin:2px 0 0">${esc(latest.text)}</p>
                </div>
              `;
              repliesEl.appendChild(row);
              repliesEl.scrollTop = repliesEl.scrollHeight;
            }
          }
          const countEl = document.querySelector('.story-actions-bar span.story-action-btn span');
          if (countEl) countEl.textContent = String(repliesArr.length);
          if (input) input.focus();
          toast('Reply sent!');
        } else {
          toast(res.error || 'Could not send story reply');
        }
      } finally {
        delete e.target.dataset.submitting;
      }
      return;
    }

    if (e.target.id === 'loginForm') {
      const fd = new FormData(e.target);
      state.authError = '';
      state.authSuccess = '';
      const res = await api('/api/auth.php?action=login', {
        method: 'POST',
        body: { email: fd.get('email'), password: fd.get('password') }
      });
      if (res.ok) {
        state.loggedOut = false;
        state.pendingEmail = '';
        state.forgotEmail = '';
        toast('Welcome back!');
        await loadBootstrap();
      } else {
        state.authError = res.error || 'Invalid credentials';
        render();
      }
      return;
    }

    if (e.target.id === 'forgotPasswordForm') {
      const fd = new FormData(e.target);
      state.authError = '';
      state.authSuccess = '';
      const res = await api('/api/auth.php?action=forgot_password', {
        method: 'POST',
        body: { email: fd.get('email') }
      });
      if (res.ok) {
        state.forgotEmail = res.email;
        state.forgotDelivery = res.delivery || 'outbox';
        toast('Password reset code sent!');
        render();
      } else {
        state.authError = res.error || 'Could not send reset code';
        render();
      }
      return;
    }

    if (e.target.id === 'resetPasswordForm') {
      const fd = new FormData(e.target);
      state.authError = '';
      state.authSuccess = '';
      const newPassword = String(fd.get('newPassword') || '');
      const confirmPassword = String(fd.get('confirmPassword') || '');
      if (newPassword !== confirmPassword) {
        state.authError = 'Passwords do not match.';
        render();
        return;
      }
      const res = await api('/api/auth.php?action=reset_password', {
        method: 'POST',
        body: {
          email: state.forgotEmail,
          code: fd.get('code'),
          newPassword
        }
      });
      if (res.ok) {
        state.forgotEmail = '';
        state.authTab = 'login';
        state.authSuccess = res.message || 'Password updated! You can now sign in.';
        toast('Password reset successfully!');
        render();
      } else {
        state.authError = res.error || 'Could not reset password';
        render();
      }
      return;
    }

    if (e.target.id === 'requestEmailChangeForm') {
      const fd = new FormData(e.target);
      state.emailChangeError = '';
      const res = await api('/api/auth.php?action=request_email_change', {
        method: 'POST',
        body: { newEmail: fd.get('newEmail'), password: fd.get('password') }
      });
      if (res.ok) {
        state.emailChangePending = res.newEmail;
        state.emailChangeDelivery = res.delivery || 'outbox';
        toast('Verification code sent to your new email!');
        renderModal();
      } else {
        state.emailChangeError = res.error || 'Could not send verification code';
        renderModal();
      }
      return;
    }

    if (e.target.id === 'verifyEmailChangeForm') {
      const fd = new FormData(e.target);
      state.emailChangeError = '';
      const res = await api('/api/auth.php?action=verify_email_change', {
        method: 'POST',
        body: { code: fd.get('code') }
      });
      if (res.ok) {
        state.user = res.user;
        state.emailChangePending = '';
        state.emailChangeError = '';
        state.modal = null;
        toast('Email address updated!');
        render();
      } else {
        state.emailChangeError = res.error || 'Invalid verification code';
        renderModal();
      }
      return;
    }

    if (e.target.id === 'registerForm') {
      const fd = new FormData(e.target);
      state.authError = '';
      const res = await api('/api/auth.php?action=register', {
        method: 'POST',
        body: {
          name: fd.get('name'),
          handle: fd.get('handle'),
          email: fd.get('email'),
          password: fd.get('password')
        }
      });
      if (res.ok && res.requiresVerification) {
        state.pendingEmail = res.email;
        state.pendingDelivery = res.delivery || 'outbox';
        toast('Verification code sent!');
        render();
      } else {
        state.authError = res.error || 'Could not register';
        render();
      }
      return;
    }

    if (e.target.id === 'verifyEmailForm') {
      const fd = new FormData(e.target);
      state.authError = '';
      const res = await api('/api/auth.php?action=verify_email', {
        method: 'POST',
        body: { email: state.pendingEmail, code: fd.get('code') }
      });
      if (res.ok) {
        state.loggedOut = false;
        state.pendingEmail = '';
        toast('Email verified — welcome to Baithak!');
        await loadBootstrap();
      } else {
        state.authError = res.error || 'Verification failed';
        render();
      }
      return;
    }

    if (e.target.id === 'profileForm') {
      const fd = new FormData(e.target);
      const res = await api('/api/auth.php?action=update_profile', {
        method: 'POST',
        body: { name: fd.get('name'), bio: fd.get('bio'), color: fd.get('color') }
      });
      if (res.ok) {
        syncLocalUser(res.user);
        toast('Profile settings saved!');
        render();
      } else {
        toast(res.error || 'Could not update profile');
      }
    }
  });

  // Inputs & File change handlers
  let searchTimer = null;
  document.addEventListener('input', (e) => {
    if (e.target.id === 'globalSearchInput') {
      const val = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runGlobalSearch(val), 250);
    } else if (e.target.id === 'dmSearchInput') {
      state.dmSearch = e.target.value;
      const itemsEl = document.getElementById('dmThreadItems');
      if (itemsEl) itemsEl.innerHTML = renderDmThreadItemsHtml();
    } else if (e.target.id === 'spotifyQueryInput') {
      const q = e.target.value;
      state.spotifyQuery = q;
      clearTimeout(spotifyDebounce);
      if (q.trim().length >= 2) {
        spotifyDebounce = setTimeout(() => searchSpotify(q), 250);
      }
    } else if (e.target.id === 'clipStartInput' && state.selectedTrack) {
      const maxDur = getTrackDurationSec(state.selectedTrack);
      let s = Math.max(0, Math.min(maxDur - 3, Number(e.target.value || 0)));
      let end = Number(state.selectedTrack.endSec ?? Math.min(30, maxDur));
      if (end < s + 3) end = Math.min(maxDur, s + 3);
      state.selectedTrack.startSec = s;
      state.selectedTrack.endSec = end;
      updateClipUiFromSelectedTrack();
    } else if (e.target.id === 'clipEndInput' && state.selectedTrack) {
      const maxDur = getTrackDurationSec(state.selectedTrack);
      let end = Math.max(3, Math.min(maxDur, Number(e.target.value || 30)));
      let s = Number(state.selectedTrack.startSec ?? 0);
      if (s > end - 3) s = Math.max(0, end - 3);
      state.selectedTrack.startSec = s;
      state.selectedTrack.endSec = end;
      updateClipUiFromSelectedTrack();
    } else if (e.target.id === 'avatarZoomInput' && state.avatarCrop) {
      state.avatarCrop.zoom = Number(e.target.value || 1);
      const lbl = document.getElementById('cropZoomLabel');
      if (lbl) lbl.textContent = `${state.avatarCrop.zoom.toFixed(1)}x`;
      drawAvatarCropCanvas();
    }
  });

  // Pointer drag & wheel interactions for Avatar Cropper (Facebook/WhatsApp style) and Free-Hand Post Cropper
  let activeCropDrag = null;
  let justFinishedCropDrag = false;
  let dmLongPressTimer = null;
  let dmLongPressStart = null;

  function clearDmLongPress() {
    if (dmLongPressTimer) {
      clearTimeout(dmLongPressTimer);
      dmLongPressTimer = null;
    }
    dmLongPressStart = null;
  }

  document.addEventListener('contextmenu', (e) => {
    const msgEl = e.target.closest('.chat-msg[data-msg-id]');
    if (msgEl && !e.target.closest('button')) {
      e.preventDefault();
      state.activeMsgMenuId = msgEl.getAttribute('data-msg-id');
      updateMessagesViewInPlace();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    const msgEl = e.target.closest('.chat-msg[data-msg-id]');
    if (msgEl && !e.target.closest('button') && (e.button === 0 || e.button === undefined)) {
      clearDmLongPress();
      const msgId = msgEl.getAttribute('data-msg-id');
      dmLongPressStart = { x: e.clientX, y: e.clientY };
      dmLongPressTimer = setTimeout(() => {
        dmLongPressTimer = null;
        dmLongPressStart = null;
        state.activeMsgMenuId = msgId;
        updateMessagesViewInPlace();
      }, 420);
    }
    const avCanvas = e.target.closest('#avatarCropCanvas');
    if (avCanvas && state.avatarCrop) {
      e.preventDefault();
      avCanvas.classList.add('dragging');
      activeCropDrag = {
        kind: 'avatar',
        el: avCanvas,
        startX: e.clientX,
        startY: e.clientY,
        origPanX: Number(state.avatarCrop.panX || 0),
        origPanY: Number(state.avatarCrop.panY || 0),
        rect: avCanvas.getBoundingClientRect()
      };
      if (avCanvas.setPointerCapture && e.pointerId != null) {
        try { avCanvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
      return;
    }

    const handleEl = e.target.closest('#freeCropStage [data-crop-handle]');
    const stageEl = document.getElementById('freeCropStage');
    if (handleEl && stageEl && state.postCrop) {
      e.preventDefault();
      const handle = handleEl.getAttribute('data-crop-handle') || 'move';
      activeCropDrag = {
        kind: 'post',
        el: handleEl,
        handle,
        startX: e.clientX,
        startY: e.clientY,
        origCrop: { ...(state.postCrop.crop || { x: 0, y: 0, w: 1, h: 1 }) },
        rect: stageEl.getBoundingClientRect()
      };
      if (handleEl.setPointerCapture && e.pointerId != null) {
        try { handleEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
    }
  });

  document.addEventListener('pointermove', (e) => {
    if (dmLongPressStart) {
      if (Math.hypot(e.clientX - dmLongPressStart.x, e.clientY - dmLongPressStart.y) > 10) {
        clearDmLongPress();
      }
    }
    if (!activeCropDrag) return;
    if (activeCropDrag.kind === 'avatar' && state.avatarCrop) {
      const r = activeCropDrag.rect;
      if (!r || !r.width) return;
      const scaleFactor = 600 / r.width;
      state.avatarCrop.panX = activeCropDrag.origPanX + (e.clientX - activeCropDrag.startX) * scaleFactor;
      state.avatarCrop.panY = activeCropDrag.origPanY + (e.clientY - activeCropDrag.startY) * scaleFactor;
      drawAvatarCropCanvas();
      return;
    }

    if (activeCropDrag.kind === 'post' && state.postCrop) {
      const r = activeCropDrag.rect;
      if (!r || !r.width || !r.height) return;
      const dx = (e.clientX - activeCropDrag.startX) / r.width;
      const dy = (e.clientY - activeCropDrag.startY) / r.height;
      const o = activeCropDrag.origCrop;
      const h = activeCropDrag.handle;
      const minF = 0.08;

      if (h === 'move') {
        const nx = Math.max(0, Math.min(1 - o.w, o.x + dx));
        const ny = Math.max(0, Math.min(1 - o.h, o.y + dy));
        state.postCrop.crop = { x: nx, y: ny, w: o.w, h: o.h };
      } else {
        let left = o.x;
        let top = o.y;
        let right = o.x + o.w;
        let bottom = o.y + o.h;
        if (h.includes('w')) left = Math.max(0, Math.min(right - minF, o.x + dx));
        if (h.includes('e')) right = Math.min(1, Math.max(left + minF, o.x + o.w + dx));
        if (h.includes('n')) top = Math.max(0, Math.min(bottom - minF, o.y + dy));
        if (h.includes('s')) bottom = Math.min(1, Math.max(top + minF, o.y + o.h + dy));
        state.postCrop.crop = { x: left, y: top, w: right - left, h: bottom - top };
      }
      updateFreeCropBoxDom();
    }
  });

  function stopActiveCropDrag(e) {
    if (!activeCropDrag) return;
    if (activeCropDrag.kind === 'avatar' && activeCropDrag.el) {
      activeCropDrag.el.classList.remove('dragging');
    }
    if (activeCropDrag.el && activeCropDrag.el.releasePointerCapture && e && e.pointerId != null) {
      try { activeCropDrag.el.releasePointerCapture(e.pointerId); } catch (_) {}
    }
    activeCropDrag = null;
    justFinishedCropDrag = true;
    setTimeout(() => { justFinishedCropDrag = false; }, 140);
  }

  document.addEventListener('pointerup', (e) => { clearDmLongPress(); stopActiveCropDrag(e); });
  document.addEventListener('pointercancel', (e) => { clearDmLongPress(); stopActiveCropDrag(e); });

  document.addEventListener('wheel', (e) => {
    const avCanvas = e.target.closest('#avatarCropCanvas');
    if (avCanvas && state.avatarCrop) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      const nextZoom = Math.max(1, Math.min(3.5, Number(state.avatarCrop.zoom || 1) + delta));
      state.avatarCrop.zoom = nextZoom;
      const zIn = document.getElementById('avatarZoomInput');
      const zLbl = document.getElementById('cropZoomLabel');
      if (zIn) zIn.value = String(nextZoom);
      if (zLbl) zLbl.textContent = `${nextZoom.toFixed(1)}x`;
      drawAvatarCropCanvas();
    }
  }, { passive: false });

  document.addEventListener('change', async (e) => {
    if (e.target && e.target.id === 'postImageFile') {
      const file = e.target.files && e.target.files[0];
      if (!file) {
        clearComposerPhotoState();
        renderComposerPhotoPreview();
        return;
      }
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        clearComposerPhotoState();
        state.selectedPhotoName = file.name;
        state.selectedPhotoPreviewUrl = objUrl;
        state.postCrop = {
          objectUrl: objUrl,
          file,
          imgEl: img,
          naturalW: img.naturalWidth || img.width || 1,
          naturalH: img.naturalHeight || img.height || 1,
          crop: { x: 0, y: 0, w: 1, h: 1 }
        };
        renderComposerPhotoPreview();
      };
      img.onerror = () => {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
        toast('Could not load selected photo');
      };
      img.src = objUrl;
    } else if (e.target && e.target.id === 'profileAvatarFile') {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (state.avatarCrop && state.avatarCrop.objectUrl) {
          try { URL.revokeObjectURL(state.avatarCrop.objectUrl); } catch (_) {}
        }
        state.avatarCrop = {
          objectUrl: objUrl,
          imgEl: img,
          zoom: 1,
          panX: 0,
          panY: 0
        };
        state.modal = 'avatar_crop';
        renderModal();
      };
      img.onerror = () => {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
        toast('Could not read selected image');
      };
      img.src = objUrl;
      e.target.value = '';
    } else if (e.target && e.target.id === 'roomDurationSelect' && state.activeRoomId) {
      const room = state.rooms.find(r => r.id === state.activeRoomId);
      if (!room) return;
      const dur = Number(e.target.value || 0);
      const res = await api('/api/social.php?action=room_settings', {
        method: 'POST',
        body: {
          roomId: room.id,
          musicPermission: room.musicPermission || 'host_only',
          moderators: room.moderators || [],
          durationMinutes: dur
        }
      });
      if (res.ok && res.room) {
        const idx = state.rooms.findIndex(r => r.id === room.id);
        if (idx >= 0) state.rooms[idx] = res.room;
        toast(dur > 0 ? `Room timer set to ${dur} min` : 'Room timer removed');
        updateRoomViewInPlace();
      } else {
        toast(res.error || 'Could not update room timer');
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modal) {
      closeActiveModal();
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'spotifyQueryInput') {
      e.preventDefault();
      clearTimeout(spotifyDebounce);
      searchSpotify(e.target.value);
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'globalSearchInput') {
      e.preventDefault();
      clearTimeout(searchTimer);
      runGlobalSearch(e.target.value);
    }
  });

  loadBootstrap();
})();
