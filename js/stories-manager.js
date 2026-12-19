/**
 * BUDDY - stories-manager.js (v207)
 * Feature 1 (Inspired by WAF): 24-Hour Ephemeral Moments & Stories
 * 
 * Capabilities:
 * - 24-Hour Auto-Expiring Stories (Photo / Video / Text Moments)
 * - Instagram / WhatsApp style Horizontal Stories Rail above Chats
 * - Gradient Glowing Avatar Rings (Unseen vs Seen status)
 * - Full-Screen Segmented Progress Story Viewer with Tap Left/Right & Hold-to-Pause
 * - Quick Direct Message & Emoji Reaction Replies to 1-on-1 BUDDY Chat
 * - Offline LocalStorage Cache + Cloud Supabase Realtime Sync (100% Free ₹0)
 */

const StoriesManager = (() => {
  const STORAGE_KEY = 'buddy_stories_store_v1';
  const SEEN_KEY = 'buddy_stories_seen_v1';

  const GRADIENTS = [
    { id: 'sunset', name: 'Sunset Romance', val: 'linear-gradient(135deg, #f43f5e 0%, #fb7185 50%, #f59e0b 100%)' },
    { id: 'neon', name: 'Neon Dream', val: 'linear-gradient(135deg, #8b5cf6 0%, #ec4899 50%, #f43f5e 100%)' },
    { id: 'ocean', name: 'Ocean Breeze', val: 'linear-gradient(135deg, #0ea5e9 0%, #3b82f6 50%, #6366f1 100%)' },
    { id: 'emerald', name: 'Emerald Vibe', val: 'linear-gradient(135deg, #10b981 0%, #059669 50%, #047857 100%)' },
    { id: 'luxe', name: 'Midnight Luxe', val: 'linear-gradient(135deg, #27272a 0%, #18181b 50%, #09090b 100%)' },
    { id: 'amber', name: 'Warm Amber', val: 'linear-gradient(135deg, #d97706 0%, #f59e0b 50%, #fbbf24 100%)' }
  ];

  let state = {
    stories: [], // Array of story objects
    activeUserStories: [], // Stories of current viewing user
    activeUserIndex: 0,
    currentStoryIndex: 0,
    isPaused: false,
    storyTimer: null,
    progressInterval: null,
    progressPercent: 0,
    selectedGradient: GRADIENTS[0].val,
    addStoryType: 'text', // 'text' | 'photo'
    isHighlightViewer: false,
    activeHighlight: null
  };

  // ── Helper: Stories Archive & Highlights Storage ──
  function _archiveStory(story) {
    if (!story || !story.user_id) return;
    try {
      const key = 'buddy_story_archive_' + story.user_id;
      const existing = JSON.parse(localStorage.getItem(key) || '[]');
      const idx = existing.findIndex(s => s.id === story.id);
      if (idx === -1) {
        existing.unshift(story);
      } else {
        existing[idx] = { ...existing[idx], ...story };
      }
      localStorage.setItem(key, JSON.stringify(existing.slice(0, 100)));
    } catch (e) {}
  }

  function getStoryArchive(userId) {
    try {
      const uid = userId || _getCurrentUser().id;
      const key = 'buddy_story_archive_' + uid;
      let archive = JSON.parse(localStorage.getItem(key) || '[]');
      const activeStories = _loadLocalStories().filter(s => s.user_id === uid);
      activeStories.forEach(s => {
        if (!archive.some(a => a.id === s.id)) archive.unshift(s);
      });
      return archive;
    } catch (e) {
      return [];
    }
  }

  // ── Helper: Get Current User ──
  function _getCurrentUser() {
    if (window.ChatManager && typeof window.ChatManager.getCurrentUser === 'function') {
      const u = window.ChatManager.getCurrentUser();
      if (u && (u.id || u.username)) return u;
    }
    try {
      const raw = localStorage.getItem('buddy-session');
      if (raw) {
        const parsed = JSON.parse(raw);
        const u = (parsed && parsed.user) ? parsed.user : parsed;
        if (u && (u.id || u.username)) return u;
      }
    } catch (e) {}
    try {
      const rawProf = localStorage.getItem('user_profile');
      if (rawProf) {
        const u = JSON.parse(rawProf);
        if (u && (u.id || u.username)) return u;
      }
    } catch (e) {}
    return { id: 'guest', name: 'You', username: '@you', color: '#f43f5e' };
  }

  let _memoryStoriesFallback = null;

  // ── Helper: Load & Clean Expired Stories (Older than 24h) ──
  function _loadLocalStories() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return Array.isArray(_memoryStoriesFallback) ? _memoryStoriesFallback.slice() : [];
      const list = JSON.parse(raw);
      const now = Date.now();
      const valid = [];
      list.forEach(s => {
        const time = new Date(s.created_at).getTime();
        if ((now - time) < 24 * 60 * 60 * 1000) {
          valid.push(s);
        } else {
          // 24h expired: ensure story is moved into Stories Archive
          _archiveStory(s);
        }
      });
      if (valid.length !== list.length) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(valid)); } catch (e) {}
      }
      if (Array.isArray(_memoryStoriesFallback)) {
        _memoryStoriesFallback.forEach(ms => {
          if (ms && ms.id && !valid.some(v => v.id === ms.id)) valid.push(ms);
        });
      }
      return valid;
    } catch (e) {
      return Array.isArray(_memoryStoriesFallback) ? _memoryStoriesFallback.slice() : [];
    }
  }

  function _saveLocalStories(list) {
    _memoryStoriesFallback = Array.isArray(list) ? list.slice() : [];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      console.warn('[BUDDY Stories] localStorage quota full, keeping in memory:', e);
    }
  }

  function _getSeenMap() {
    try {
      const raw = localStorage.getItem(SEEN_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function _markStorySeen(storyId) {
    try {
      const map = _getSeenMap();
      map[storyId] = Date.now();
      localStorage.setItem(SEEN_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  // ── Cloud & Server Synchronization ──
  async function _syncCloudStories() {
    const mergedMap = new Map();
    _loadLocalStories().forEach(s => { if (s && s.id) mergedMap.set(s.id, s); });

    // 1. Sync from local/Vercel server API
    try {
      const sResp = await fetch('/api/users/stories');
      if (sResp.ok) {
        const sData = await sResp.json();
        if (sData && sData.success && Array.isArray(sData.stories)) {
          sData.stories.forEach(s => { if (s && s.id) mergedMap.set(s.id, s); });
        }
      }
    } catch (e) { }

    // 2. Sync from Supabase if table exists
    if (window.BuddySupabase) {
      try {
        const client = window.BuddySupabase.getClient ? window.BuddySupabase.getClient() : null;
        if (client) {
          const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
          const { data, error } = await client
            .from('stories')
            .select('*')
            .gt('created_at', cutoff24h)
            .order('created_at', { ascending: true });

          if (!error && Array.isArray(data)) {
            data.forEach(s => { if (s && s.id) mergedMap.set(s.id, s); });
          }
        }
      } catch (e) { }
    }

    state.stories = Array.from(mergedMap.values());
    _saveLocalStories(state.stories);
    renderRail();
  }

  // ── 1. RENDER STORIES HORIZONTAL RAIL ──
  function renderRail() {
    const rail = document.getElementById('stories-rail');
    if (!rail) return;

    state.stories = _loadLocalStories();
    const currentUser = _getCurrentUser();
    const seenMap = _getSeenMap();

    // Group stories by user_id
    const userMap = new Map();
    state.stories.forEach(s => {
      if (!userMap.has(s.user_id)) {
        userMap.set(s.user_id, {
          user_id: s.user_id,
          user_name: s.user_name || 'Friend',
          user_avatar: s.user_avatar || '',
          user_color: s.user_color || '#6366F1',
          stories: []
        });
      }
      userMap.get(s.user_id).stories.push(s);
    });

    const myStories = getUserActiveStories(currentUser.id, currentUser.username);
    const myIds = new Set(myStories.map(s => s.id));

    // Filter other friends' stories
    const friendGroups = Array.from(userMap.values()).filter(g =>
      g.user_id !== currentUser.id && !g.stories.every(s => myIds.has(s.id))
    );

    let html = '';

    // ITEM 1: YOUR STORY
    const hasMyStory = myStories.length > 0;
    const initial = (currentUser.name || 'U').charAt(0).toUpperCase();

    html += `
      <div class="story-rail-item ${hasMyStory ? 'has-story' : 'add-story'}" id="story-my-item">
        <div class="story-avatar-wrap ${hasMyStory ? 'active-ring' : ''}">
          <div class="story-avatar-circle" style="background: ${currentUser.color || '#f43f5e'};">
            ${currentUser.avatar ? `<img src="${currentUser.avatar}" alt="You" />` : initial}
          </div>
          <button type="button" class="story-add-badge-btn" id="btn-open-add-story" title="Add to Story">
            +
          </button>
        </div>
        <span class="story-user-name">${hasMyStory ? 'Your Story' : 'Add Story'}</span>
      </div>
    `;

    // ITEMS 2..N: FRIENDS' STORIES
    friendGroups.forEach(group => {
      const allSeen = group.stories.every(s => !!seenMap[s.id]);
      const fInitial = (group.user_name || 'F').charAt(0).toUpperCase();
      const displayName = group.user_name.split(' ')[0].slice(0, 9);

      html += `
        <div class="story-rail-item friend-story-item" data-user-id="${group.user_id}">
          <div class="story-avatar-wrap ${allSeen ? 'seen-ring' : 'active-ring'}">
            <div class="story-avatar-circle" style="background: ${group.user_color || '#8b5cf6'};">
              ${group.user_avatar ? `<img src="${group.user_avatar}" alt="${group.user_name}" />` : fInitial}
            </div>
          </div>
          <span class="story-user-name">${displayName}</span>
        </div>
      `;
    });

    rail.innerHTML = html;
    _bindRailEvents(userMap, myStories, currentUser);
  }

  function _bindRailEvents(userMap, myStories, currentUser) {
    // Add Story Button click
    const addBtn = document.getElementById('btn-open-add-story');
    if (addBtn) {
      addBtn.onclick = (e) => {
        e.stopPropagation();
        openAddStoryModal();
      };
    }

    // My Story Avatar click
    const myItem = document.getElementById('story-my-item');
    if (myItem) {
      myItem.onclick = (e) => {
        if (e.target.closest('#btn-open-add-story')) return;
        if (myStories.length > 0) {
          openStoryViewer(currentUser.id, 0);
        } else {
          openAddStoryModal();
        }
      };
    }

    // Friend Story Avatars click
    document.querySelectorAll('.friend-story-item').forEach(item => {
      item.onclick = () => {
        const uid = item.dataset.userId;
        if (uid && userMap.has(uid)) {
          openStoryViewer(uid, 0);
        }
      };
    });
  }

  // ── 2. ADD STORY MODAL (Photo & Text Thoughts) ──
  function openAddStoryModal() {
    const modal = document.getElementById('add-story-modal-overlay');
    if (modal) {
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      _renderAddStoryModal();
    }
  }

  function closeAddStoryModal() {
    const modal = document.getElementById('add-story-modal-overlay');
    if (modal) {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  }

  function _renderAddStoryModal() {
    const container = document.getElementById('add-story-content-wrap');
    if (!container) return;

    container.innerHTML = `
      <div class="add-story-sheet">
        <div class="add-story-header">
          <div class="add-story-title">
            <span>✨</span> Create Story
          </div>
          <button type="button" class="add-story-close-btn" id="btn-close-add-story">✕</button>
        </div>

        <!-- Mode Tabs: Text vs Photo -->
        <div class="add-story-tabs">
          <button type="button" class="as-tab-btn ${state.addStoryType === 'text' ? 'active' : ''}" id="as-tab-text">
            ✍️ Text Story
          </button>
          <button type="button" class="as-tab-btn ${state.addStoryType === 'photo' ? 'active' : ''}" id="as-tab-photo">
            📸 Photo / Video
          </button>
        </div>

        ${state.addStoryType === 'text' ? `
          <!-- Text Story View -->
          <div class="as-text-preview-card" style="background: ${state.selectedGradient};">
            <textarea 
              id="as-text-input" 
              class="as-text-textarea" 
              placeholder="What's on your mind? Share a thought, feeling, or lyric..." 
              maxlength="280"
              rows="4"
            ></textarea>
          </div>

          <!-- Color Gradient Picker -->
          <div class="as-palette-label">Choose Theme Background:</div>
          <div class="as-palette-row">
            ${GRADIENTS.map(g => `
              <button 
                type="button" 
                class="as-gradient-pill ${state.selectedGradient === g.val ? 'selected' : ''}" 
                style="background: ${g.val};" 
                data-grad="${g.val}"
                title="${g.name}"
              ></button>
            `).join('')}
          </div>
        ` : `
          <!-- Photo / Video View -->
          <div class="as-photo-dropzone" id="as-photo-zone">
            <input type="file" id="as-file-input" accept="image/*,video/*" class="hidden" />
            <div id="as-photo-preview-box">
              <span class="as-upload-icon">🖼️</span>
              <p class="as-upload-hint">Tap to select photo from gallery or take a picture</p>
              <button type="button" class="as-upload-btn" id="as-btn-pick-file">Choose Media</button>
            </div>
          </div>

          <div class="as-caption-box">
            <input type="text" id="as-photo-caption" placeholder="Add a sweet caption..." maxlength="120" />
          </div>
        `}

        <!-- Submit Button -->
        <button type="button" class="as-submit-btn" id="as-btn-publish">
          Share to Story 🚀
        </button>
      </div>
    `;

    _bindAddStoryEvents();
  }

  function _bindAddStoryEvents() {
    const closeBtn = document.getElementById('btn-close-add-story');
    if (closeBtn) closeBtn.onclick = () => closeAddStoryModal();

    const tabText = document.getElementById('as-tab-text');
    const tabPhoto = document.getElementById('as-tab-photo');

    if (tabText) {
      tabText.onclick = () => {
        state.addStoryType = 'text';
        _renderAddStoryModal();
      };
    }
    if (tabPhoto) {
      tabPhoto.onclick = () => {
        state.addStoryType = 'photo';
        _renderAddStoryModal();
      };
    }

    // Palette gradient clicks
    document.querySelectorAll('.as-gradient-pill').forEach(pill => {
      pill.onclick = () => {
        state.selectedGradient = pill.dataset.grad;
        const preview = document.querySelector('.as-text-preview-card');
        if (preview) preview.style.background = state.selectedGradient;
        document.querySelectorAll('.as-gradient-pill').forEach(p => p.classList.remove('selected'));
        pill.classList.add('selected');
      };
    });

    // File picker
    const fileInput = document.getElementById('as-file-input');
    const pickBtn = document.getElementById('as-btn-pick-file');
    const photoZone = document.getElementById('as-photo-zone');

    if (pickBtn && fileInput) pickBtn.onclick = () => fileInput.click();
    if (photoZone && fileInput) {
      photoZone.onclick = (e) => {
        if (!e.target.closest('#as-file-input')) fileInput.click();
      };
    }

    let loadedMediaData = null;
    let loadedMediaType = 'photo';

    function _compressStoryImage(dataUrl, maxDim = 1080, quality = 0.82) {
      return new Promise((resolve) => {
        try {
          const img = new Image();
          img.onload = () => {
            try {
              let w = img.naturalWidth || img.width;
              let h = img.naturalHeight || img.height;
              if (!w || !h) return resolve(dataUrl);
              if (w > maxDim || h > maxDim) {
                const ratio = Math.min(maxDim / w, maxDim / h);
                w = Math.round(w * ratio);
                h = Math.round(h * ratio);
              }
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) return resolve(dataUrl);
              ctx.drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL('image/jpeg', quality));
            } catch (err) {
              resolve(dataUrl);
            }
          };
          img.onerror = () => resolve(dataUrl);
          img.src = dataUrl;
        } catch (err) {
          resolve(dataUrl);
        }
      });
    }

    if (fileInput) {
      fileInput.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        loadedMediaType = file.type.startsWith('video') ? 'video' : 'photo';
        const reader = new FileReader();
        reader.onload = async (loadEvt) => {
          const rawUrl = loadEvt.target.result;
          loadedMediaData = loadedMediaType === 'photo'
            ? await _compressStoryImage(rawUrl, 1080, 0.82)
            : rawUrl;
          const previewBox = document.getElementById('as-photo-preview-box');
          if (previewBox) {
            if (loadedMediaType === 'video') {
              previewBox.innerHTML = `
                <video src="${loadedMediaData}" autoplay muted loop class="as-preview-media"></video>
                <button type="button" class="as-change-media-btn" id="as-btn-repick">Change 🔄</button>
              `;
            } else {
              previewBox.innerHTML = `
                <img src="${loadedMediaData}" alt="Story Preview" class="as-preview-media" />
                <button type="button" class="as-change-media-btn" id="as-btn-repick">Change 🔄</button>
              `;
            }
            const repick = document.getElementById('as-btn-repick');
            if (repick) repick.onclick = (re) => { re.stopPropagation(); fileInput.click(); };
          }
        };
        reader.readAsDataURL(file);
      };
    }

    // Publish Story
    const publishBtn = document.getElementById('as-btn-publish');
    if (publishBtn) {
      publishBtn.onclick = async () => {
        const currentUser = _getCurrentUser();
        publishBtn.disabled = true;
        publishBtn.textContent = 'Publishing... ⏳';

        let storyObj = null;
        if (state.addStoryType === 'text') {
          const textEl = document.getElementById('as-text-input');
          const text = (textEl && textEl.value ? textEl.value.trim() : '');
          if (!text) {
            if (typeof window.showToast === 'function') window.showToast('⚠️ Please write something in your story!');
            publishBtn.disabled = false;
            publishBtn.textContent = 'Share to Story 🚀';
            return;
          }

          storyObj = {
            id: 'story_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            user_id: currentUser.id,
            user_name: currentUser.name || 'User',
            user_username: currentUser.username || '',
            user_avatar: currentUser.avatar || '',
            user_color: currentUser.color || '#6366F1',
            type: 'text',
            text_content: text,
            bg_gradient: state.selectedGradient,
            caption: '',
            created_at: new Date().toISOString()
          };
        } else {
          if (!loadedMediaData) {
            if (typeof window.showToast === 'function') window.showToast('⚠️ Please choose a photo or video to share!');
            publishBtn.disabled = false;
            publishBtn.textContent = 'Share to Story 🚀';
            return;
          }

          const capEl = document.getElementById('as-photo-caption');
          storyObj = {
            id: 'story_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            user_id: currentUser.id,
            user_name: currentUser.name || 'User',
            user_username: currentUser.username || '',
            user_avatar: currentUser.avatar || '',
            user_color: currentUser.color || '#6366F1',
            type: loadedMediaType,
            media_url: loadedMediaData,
            text_content: '',
            caption: capEl && capEl.value ? capEl.value.trim() : '',
            created_at: new Date().toISOString()
          };
        }

        // Save locally, on server & archive for Highlights
        const currentList = _loadLocalStories();
        currentList.push(storyObj);
        _saveLocalStories(currentList);
        _archiveStory(storyObj);

        fetch('/api/users/stories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ story: storyObj })
        }).catch(() => { });

        closeAddStoryModal();
        renderRail();
        if (typeof window.showToast === 'function') {
          window.showToast('✨ Story published successfully!');
        }

        // Upload to Supabase in background if authenticated
        if (window.BuddySupabase && currentUser.id !== 'guest') {
          try {
            const client = window.BuddySupabase.getClient();
            if (client) {
              client.from('stories').insert({
                id: storyObj.id,
                user_id: storyObj.user_id,
                user_name: storyObj.user_name,
                user_username: storyObj.user_username,
                user_avatar: storyObj.user_avatar,
                user_color: storyObj.user_color,
                type: storyObj.type,
                media_url: storyObj.media_url,
                text_content: storyObj.text_content,
                bg_gradient: storyObj.bg_gradient,
                caption: storyObj.caption,
                created_at: storyObj.created_at
              }).catch(() => {});
            }
          } catch (err) { }
        }
      };
    }
  }

  function getUserActiveStories(userId, username) {
    const list = _loadLocalStories();
    const me = _getCurrentUser();
    const cleanId = String(userId || '').trim();
    const cleanUname = String(username || (cleanId === me.id ? me.username : '') || '').replace(/^@/, '').toLowerCase().trim();
    const cleanMeName = String(me.name || '').toLowerCase().trim();
    const isMe = Boolean(cleanId && (cleanId === me.id || cleanId === 'me'));
    return list.filter(s => {
      if (!s) return false;
      if (cleanId && s.user_id === cleanId) return true;
      const sUname = String(s.user_username || s.user_name || '').replace(/^@/, '').toLowerCase().trim();
      if (cleanUname && sUname === cleanUname) return true;
      if (isMe && cleanMeName && sUname === cleanMeName) return true;
      if (isMe && (s.user_id === 'current_user' || s.user_id === 'guest' || s.user_id === me.id)) return true;
      return false;
    });
  }

  // ── 3. FULLSCREEN STORY VIEWER ──
  function openStoryViewer(userId, startIndex = 0) {
    const userStories = getUserActiveStories(userId);
    if (userStories.length === 0) return;

    state.activeUserStories = userStories;
    state.currentStoryIndex = Math.min(Math.max(0, startIndex), userStories.length - 1);

    const modal = document.getElementById('story-viewer-modal-overlay');
    if (modal) {
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      _renderCurrentStorySlide();
    }
  }

  function closeStoryViewer() {
    _clearStoryTimers();
    try {
      const vid = document.getElementById('sv-video-el');
      if (vid) {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      }
      const content = document.getElementById('story-viewer-content');
      if (content) content.innerHTML = '';
    } catch (e) {}
    state.isHighlightViewer = false;
    state.activeHighlight = null;
    const modal = document.getElementById('story-viewer-modal-overlay');
    if (modal) {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  }

  function _clearStoryTimers() {
    clearTimeout(state.storyTimer);
    clearInterval(state.progressInterval);
    state.progressPercent = 0;
  }

  function _renderCurrentStorySlide() {
    _clearStoryTimers();
    const story = state.activeUserStories[state.currentStoryIndex];
    if (!story) {
      closeStoryViewer();
      return;
    }

    _markStorySeen(story.id);

    const currentUser = _getCurrentUser();
    const isMyStory = story.user_id === currentUser.id;
    if (!isMyStory) {
      _recordStoryViewer(story);
    }
    const container = document.getElementById('story-viewer-content');
    if (!container) return;

    // Relative time format (e.g., 2h ago)
    const timeAgo = _formatRelativeTime(story.created_at);
    const initial = (story.user_name || 'U').charAt(0).toUpperCase();

    container.innerHTML = `
      <div class="sv-slide-container" id="sv-slide-box">
        <!-- Segmented Top Progress Bars -->
        <div class="sv-progress-row">
          ${state.activeUserStories.map((_, i) => `
            <div class="sv-progress-track">
              <div class="sv-progress-fill" id="sv-prog-${i}" style="width: ${i < state.currentStoryIndex ? '100%' : (i === state.currentStoryIndex ? '0%' : '0%')};"></div>
            </div>
          `).join('')}
        </div>

        <!-- Top Header (Author & Close) -->
        <div class="sv-top-header">
          <div class="sv-author-meta">
            <div class="sv-avatar" style="background: ${story.user_color || '#6366F1'};">
              ${story.user_avatar ? `<img src="${story.user_avatar}" alt="${story.user_name}" />` : initial}
            </div>
            <div>
              <div class="sv-author-name">
                ${story.user_name}
                ${state.isHighlightViewer && state.activeHighlight ? ` • <span style="font-weight:800; color:#F58529;">${_escapeHtml(state.activeHighlight.title)}</span>` : ''}
              </div>
              <div class="sv-timestamp">${timeAgo}</div>
            </div>
          </div>
          <div class="sv-header-actions">
            ${state.isHighlightViewer && isMyStory ? `
              <button type="button" class="sv-delete-btn" id="sv-btn-hl-options" title="Highlight Options" style="font-size:16px; padding:4px 8px;">•••</button>
            ` : (isMyStory ? `
              <button type="button" class="sv-delete-btn" id="sv-btn-delete-story" title="Delete Story">
                🗑️
              </button>
            ` : '')}
            <button type="button" class="sv-close-btn" id="sv-btn-close-viewer" title="Close">✕</button>
          </div>
        </div>

        <!-- Touch Zones for Navigation -->
        <div class="sv-touch-zone left" id="sv-touch-prev" title="Tap for previous slide"></div>
        <div class="sv-touch-zone right" id="sv-touch-next" title="Tap for next slide"></div>

        <!-- Main Slide Body -->
        <div class="sv-body-content">
          ${story.type === 'text' ? `
            <div class="sv-text-card" style="background: ${story.bg_gradient || 'linear-gradient(135deg, #f43f5e, #8b5cf6)'};">
              <p class="sv-text-body">${_escapeHtml(story.text_content)}</p>
            </div>
          ` : (story.type === 'video' ? `
            <video src="${story.media_url}" autoplay playsinline class="sv-media-asset" id="sv-video-el"></video>
            ${story.caption ? `<div class="sv-caption-pill">${_escapeHtml(story.caption)}</div>` : ''}
          ` : `
            <img src="${story.media_url}" alt="Story" class="sv-media-asset" />
            ${story.caption ? `<div class="sv-caption-pill">${_escapeHtml(story.caption)}</div>` : ''}
          `)}
        </div>

        <!-- Bottom Bar: Own Story Actions (Highlight & More) or Reply Bar -->
        ${isMyStory && !state.isHighlightViewer ? `
          <div class="sv-bottom-own-bar">
            <div class="sv-own-views" id="sv-btn-open-viewers" onclick="StoriesManager.openStoryViewersSheet()" style="cursor:pointer;" title="Viewers list">
              <span class="sv-eye-icon">👁️</span>
              <span class="sv-views-count">${(story.views && story.views.length) || 0}</span>
            </div>
            <div class="sv-own-actions">
              <button type="button" class="sv-btn-highlight" id="sv-btn-highlight" title="Add to Highlights">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                  <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" />
                </svg>
                <span>Highlight</span>
              </button>
              <button type="button" class="sv-btn-more" id="sv-btn-delete-story" title="Delete Story">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
              </button>
            </div>
          </div>
                </svg>
                <span>Highlight</span>
              </button>
              <button type="button" class="sv-btn-more" id="sv-btn-delete-story" title="Delete Story">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
              </button>
            </div>
          </div>
        ` : (!isMyStory ? `
          <div class="sv-bottom-reply-bar">
            <div class="sv-reply-input-wrap">
              <input 
                type="text" 
                id="sv-reply-input" 
                placeholder="Reply to ${story.user_name.split(' ')[0]}..." 
                autocomplete="off"
              />
              <button type="button" class="sv-btn-send-reply" id="sv-btn-send-reply">➤</button>
            </div>
            <!-- Quick Emoji Reactions -->
            <div class="sv-quick-reactions">
              <span class="sv-rx" data-rx="❤️">❤️</span>
              <span class="sv-rx" data-rx="😂">😂</span>
              <span class="sv-rx" data-rx="🔥">🔥</span>
              <span class="sv-rx" data-rx="👏">👏</span>
              <span class="sv-rx" data-rx="😮">😮</span>
            </div>
          </div>
        ` : '')}
      </div>
    `;

    _bindViewerEvents(story, isMyStory);
    _startStoryProgressTimer();
  }

  function _bindViewerEvents(story, isMyStory) {
    const closeBtn = document.getElementById('sv-btn-close-viewer');
    if (closeBtn) closeBtn.onclick = () => closeStoryViewer();

    // Viewers list button (when viewing own active story)
    const viewsBtn = document.getElementById('sv-btn-open-viewers');
    if (viewsBtn) {
      viewsBtn.onclick = () => openStoryViewersSheet(story);
    }

    // Swipe up on story slide to view story activity / seen list
    const slideBox = document.getElementById('sv-slide-box');
    if (slideBox && isMyStory) {
      let touchStartY = 0;
      slideBox.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches[0]) touchStartY = e.touches[0].clientY;
      }, { passive: true });
      slideBox.addEventListener('touchend', (e) => {
        if (e.changedTouches && e.changedTouches[0]) {
          const deltaY = touchStartY - e.changedTouches[0].clientY;
          if (deltaY > 45) { // Swiped up!
            openStoryViewersSheet(story);
          }
        }
      }, { passive: true });
    }

    // Highlight button (when viewing own active story)
    const hlBtn = document.getElementById('sv-btn-highlight');
    if (hlBtn) {
      hlBtn.onclick = () => openAddToHighlightSheet(story);
    }

    // Highlight Options button (when viewing own highlight)
    const hlOptBtn = document.getElementById('sv-btn-hl-options');
    if (hlOptBtn) {
      hlOptBtn.onclick = () => openHighlightOptionsSheet();
    }

    // Delete own story
    const deleteBtn = document.getElementById('sv-btn-delete-story');
    if (deleteBtn) {
      deleteBtn.onclick = async () => {
        if (!confirm('Delete this story?')) return;
        const list = _loadLocalStories().filter(s => s.id !== story.id);
        _saveLocalStories(list);

        if (window.BuddySupabase) {
          try {
            const client = window.BuddySupabase.getClient();
            if (client) await client.from('stories').delete().eq('id', story.id);
          } catch (e) {}
        }

        renderRail();
        closeStoryViewer();
        if (typeof window.showToast === 'function') window.showToast('🗑️ Story deleted');
      };
    }

    // Tap Left -> Previous Slide
    const leftZone = document.getElementById('sv-touch-prev');
    if (leftZone) {
      leftZone.onclick = () => {
        if (state.currentStoryIndex > 0) {
          state.currentStoryIndex--;
          _renderCurrentStorySlide();
        } else {
          closeStoryViewer();
        }
      };
    }

    // Tap Right -> Next Slide
    const rightZone = document.getElementById('sv-touch-next');
    if (rightZone) {
      rightZone.onclick = () => {
        if (state.currentStoryIndex < state.activeUserStories.length - 1) {
          state.currentStoryIndex++;
          _renderCurrentStorySlide();
        } else {
          closeStoryViewer();
        }
      };
    }

    // Hold to Pause (Touch & Mouse)
    if (slideBox) {
      const onHoldStart = (e) => {
        if (e.target.closest('.sv-bottom-reply-bar') || e.target.closest('.sv-top-header')) return;
        state.isPaused = true;
        const v = document.getElementById('sv-video-el');
        if (v) v.pause();
      };
      const onHoldEnd = () => {
        state.isPaused = false;
        const v = document.getElementById('sv-video-el');
        if (v) v.play();
      };

      slideBox.addEventListener('touchstart', onHoldStart, { passive: true });
      slideBox.addEventListener('touchend', onHoldEnd);
      slideBox.addEventListener('mousedown', onHoldStart);
      slideBox.addEventListener('mouseup', onHoldEnd);
    }

    // Reply & Reactions to 1-on-1 BUDDY Chat
    if (!isMyStory) {
      const sendBtn = document.getElementById('sv-btn-send-reply');
      const input = document.getElementById('sv-reply-input');

      const handleSendReply = (customText) => {
        const text = customText || (input ? input.value.trim() : '');
        if (!text) return;

        const replyMsg = `📸 Replied to your story: "${text}"`;
        if (window.ChatManager && typeof window.ChatManager.sendDirectTextMessageToUser === 'function') {
          window.ChatManager.sendDirectTextMessageToUser({ id: story.user_id, name: story.user_name }, replyMsg);
        }

        if (input) input.value = '';
        if (typeof window.showToast === 'function') {
          window.showToast(`✉️ Replied to ${story.user_name}!`);
        }
      };

      if (sendBtn) sendBtn.onclick = () => handleSendReply();
      if (input) {
        input.onkeydown = (e) => {
          if (e.key === 'Enter') handleSendReply();
        };
      }

      // Quick Emoji Reactions
      document.querySelectorAll('.sv-rx').forEach(rx => {
        rx.onclick = () => {
          const emoji = rx.dataset.rx;
          handleSendReply(`Reacted ${emoji} to your story`);
          if (emoji === '❤️') {
            _recordStoryLike(story);
          }
          if (navigator.vibrate) navigator.vibrate(20);
        };
      });
    }
  }

  // ── Auto Progress Segment Timer (Full Video Duration or 5s for Photo/Text) ──
  function _startStoryProgressTimer() {
    const INTERVAL = 50;
    const fillBar = document.getElementById(`sv-prog-${state.currentStoryIndex}`);
    const videoEl = document.getElementById('sv-video-el');

    const advanceSlide = () => {
      clearInterval(state.progressInterval);
      if (state.currentStoryIndex < state.activeUserStories.length - 1) {
        state.currentStoryIndex++;
        _renderCurrentStorySlide();
      } else {
        closeStoryViewer();
        renderRail();
      }
    };

    if (videoEl) {
      videoEl.onended = advanceSlide;
      state.progressInterval = setInterval(() => {
        if (state.isPaused) return;
        const dur = videoEl.duration;
        if (dur && isFinite(dur) && dur > 0) {
          const pct = Math.min(100, (videoEl.currentTime / dur) * 100);
          if (fillBar) fillBar.style.width = pct + '%';
          if (videoEl.ended || videoEl.currentTime >= dur - 0.08) {
            advanceSlide();
          }
        }
      }, INTERVAL);
      return;
    }

    const DURATION = 5000;
    const totalTicks = DURATION / INTERVAL;
    let ticks = 0;

    state.progressInterval = setInterval(() => {
      if (state.isPaused) return;

      ticks++;
      const pct = Math.min(100, (ticks / totalTicks) * 100);
      if (fillBar) fillBar.style.width = pct + '%';

      if (ticks >= totalTicks) {
        advanceSlide();
      }
    }, INTERVAL);
  }

  function _formatRelativeTime(isoString) {
    if (!isoString) return 'Just now';
    const diff = Date.now() - new Date(isoString).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return '1d ago';
  }

  function _escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // ── Initialization ──
  function init() {
    console.log('📸 [BUDDY Stories] Initializing 24h Moments & Status Engine...');
    renderRail();
    _syncCloudStories();

    // Check periodically for expired stories
    setInterval(() => {
      _loadLocalStories();
      renderRail();
    }, 60000);
  }

  function addStoryWithMedia(mediaData) {
    if (!mediaData) return null;
    const currentUser = _getCurrentUser();
    const storyObj = {
      id: 'story_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      user_id: currentUser.id,
      user_name: currentUser.name || 'User',
      user_username: currentUser.username || '',
      user_avatar: currentUser.avatar || '',
      user_color: currentUser.color || '#6366F1',
      type: mediaData.type || 'video',
      media_url: mediaData.media_url,
      caption: mediaData.caption || '',
      linked_tape_id: mediaData.linked_tape_id || null,
      created_at: new Date().toISOString()
    };
    state.stories = _loadLocalStories();
    state.stories.push(storyObj);
    _saveLocalStories(state.stories);
    _archiveStory(storyObj);
    renderRail();
    return storyObj;
  }

  // ── Highlight Management Actions ──
  function openHighlightViewer(highlight) {
    if (!highlight) return;
    const stories = Array.isArray(highlight.stories) ? highlight.stories.filter(Boolean) : [];
    if (stories.length === 0) {
      if (typeof window.showToast === 'function') {
        window.showToast(`📂 "${highlight.title || 'Highlight'}" abhi empty hai — pehle isme story add karein.`);
      }
      return;
    }

    state.isHighlightViewer = true;
    state.activeHighlight = highlight;
    state.activeUserStories = stories;
    state.currentStoryIndex = 0;

    const modal = document.getElementById('story-viewer-modal-overlay');
    if (modal) {
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      _renderCurrentStorySlide();
    }
  }

  let _storyForHighlight = null;
  function openAddToHighlightSheet(story) {
    _storyForHighlight = story || state.activeUserStories[state.currentStoryIndex];
    if (!_storyForHighlight) return;
    state.isPaused = true;
    const v = document.getElementById('sv-video-el');
    if (v) v.pause();

    const overlay = document.getElementById('insta-add-highlight-overlay');
    const body = document.getElementById('insta-add-hl-body');
    if (!overlay || !body) return;

    const me = _getCurrentUser();
    const highlights = (window.ProfileManager && typeof window.ProfileManager.getUserHighlights === 'function')
      ? window.ProfileManager.getUserHighlights(me.id)
      : JSON.parse(localStorage.getItem('buddy_highlights_' + me.id) || '[]');

    const previewThumb = _storyForHighlight.media_url
      ? (_storyForHighlight.type === 'video'
          ? `<video src="${_storyForHighlight.media_url}" muted playsinline style="width:42px;height:42px;border-radius:10px;object-fit:cover;flex-shrink:0;"></video>`
          : `<img src="${_storyForHighlight.media_url}" alt="Story" style="width:42px;height:42px;border-radius:10px;object-fit:cover;flex-shrink:0;" />`)
      : `<div style="width:42px;height:42px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;background:${_storyForHighlight.bg_gradient || 'linear-gradient(135deg,#f43f5e,#f59e0b)'};">✨</div>`;

    const _renderSmallHlCover = (h) => {
      const first = Array.isArray(h.stories) && h.stories[0] ? h.stories[0] : null;
      const cov = (h.cover && h.cover !== '✨') ? h.cover : (first && first.media_url ? first.media_url : '');
      if (cov && (cov.startsWith('data:video/') || /\.(mp4|webm|mov)(\?|$)/i.test(cov))) {
        return `<video src="${cov}" muted playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover;border-radius:50%;"></video>`;
      }
      if (cov && (cov.startsWith('http') || cov.startsWith('data:'))) {
        return `<img src="${cov}" alt="${_escapeHtml(h.title)}" />`;
      }
      if (first && first.type === 'text' && first.text_content) {
        const bg = first.bg_gradient || 'linear-gradient(135deg,#f43f5e,#f59e0b)';
        return `<div style="width:100%;height:100%;border-radius:50%;background:${bg};display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:#fff;padding:4px;text-align:center;line-height:1.1;overflow:hidden;">${_escapeHtml(first.text_content.slice(0, 18))}</div>`;
      }
      return `<span>${h.cover || '✨'}</span>`;
    };

    body.innerHTML = `
      <div class="ia-hl-rail">
        <div class="ia-hl-item" id="ia-btn-new-hl" title="Create New Highlight">
          <div class="ia-hl-circle new">+</div>
          <span class="ia-hl-label">New</span>
        </div>
        ${highlights.map(h => `
          <div class="ia-hl-item" onclick="StoriesManager.addCurrentStoryToExistingHighlight('${h.id}')" title="Add to ${h.title}">
            <div class="ia-hl-circle">
              ${_renderSmallHlCover(h)}
            </div>
            <span class="ia-hl-label">${_escapeHtml(h.title)}</span>
          </div>
        `).join('')}
      </div>
      <div id="ia-new-hl-form-container" class="${highlights.length === 0 ? '' : 'hidden'}">
        <form class="ia-new-form" onsubmit="event.preventDefault(); StoriesManager.submitNewHighlightFromStory();">
          ${previewThumb}
          <input type="text" id="ia-new-hl-title" placeholder="Highlights" maxlength="20" autocomplete="off" />
          <button type="submit" class="ia-btn-add" onclick="event.preventDefault(); StoriesManager.submitNewHighlightFromStory();">Add</button>
        </form>
      </div>
    `;

    document.getElementById('ia-btn-new-hl')?.addEventListener('click', () => {
      const form = document.getElementById('ia-new-hl-form-container');
      if (form) {
        form.classList.remove('hidden');
        document.getElementById('ia-new-hl-title')?.focus();
      }
    });

    overlay.classList.remove('hidden');
    overlay.style.display = 'flex';
    if (highlights.length === 0) {
      setTimeout(() => document.getElementById('ia-new-hl-title')?.focus(), 120);
    }
  }

  function closeAddToHighlightSheet() {
    const overlay = document.getElementById('insta-add-highlight-overlay');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.style.display = 'none';
    }
    _storyForHighlight = null;
    state.isPaused = false;
    const v = document.getElementById('sv-video-el');
    if (v) v.play().catch(() => {});
  }

  function addCurrentStoryToExistingHighlight(hlId) {
    if (!_storyForHighlight) return;
    const storyCopy = { ..._storyForHighlight };
    if (window.ProfileManager && typeof window.ProfileManager.addStoryToHighlight === 'function') {
      window.ProfileManager.addStoryToHighlight(hlId, storyCopy);
    }
    closeAddToHighlightSheet();
    if (typeof window.showToast === 'function') window.showToast('💖 Added to Highlight!');
  }

  function submitNewHighlightFromStory() {
    if (!_storyForHighlight) return;
    const input = document.getElementById('ia-new-hl-title');
    const title = input ? input.value.trim() : '';
    if (!title) {
      if (typeof window.showToast === 'function') window.showToast('Please enter a Highlight name');
      if (input) input.focus();
      return;
    }

    const storyCopy = { ..._storyForHighlight };
    if (window.ProfileManager && typeof window.ProfileManager.createHighlightWithStory === 'function') {
      window.ProfileManager.createHighlightWithStory(title, storyCopy);
    }
    closeAddToHighlightSheet();
    if (typeof window.showToast === 'function') window.showToast(`✨ Highlight "${title}" created!`);
  }

  function openHighlightOptionsSheet() {
    state.isPaused = true;
    const v = document.getElementById('sv-video-el');
    if (v) v.pause();

    const overlay = document.getElementById('insta-highlight-options-overlay');
    const titleEl = document.getElementById('iho-highlight-title');
    if (titleEl && state.activeHighlight) {
      titleEl.textContent = `"${state.activeHighlight.title}" Options`;
    }
    const editBtn = document.getElementById('iho-btn-edit-hl');
    if (editBtn) {
      editBtn.onclick = () => {
        const hlId = state.activeHighlight?.id;
        closeHighlightOptionsSheet();
        closeStoryViewer();
        if (hlId && window.ProfileManager && typeof window.ProfileManager.openEditHighlightModal === 'function') {
          window.ProfileManager.openEditHighlightModal(hlId);
        }
      };
    }
    const delBtn = document.getElementById('iho-btn-delete-hl');
    if (delBtn) {
      delBtn.onclick = () => {
        if (!confirm(`Delete highlight "${state.activeHighlight?.title}"?`)) return;
        if (window.ProfileManager && typeof window.ProfileManager.deleteHighlight === 'function') {
          window.ProfileManager.deleteHighlight(state.activeHighlight.id);
        }
        closeHighlightOptionsSheet();
        closeStoryViewer();
        if (typeof window.showToast === 'function') window.showToast('🗑️ Highlight deleted');
      };
    }
    const remBtn = document.getElementById('iho-btn-remove-slide');
    if (remBtn) {
      remBtn.onclick = () => {
        const currentStory = state.activeUserStories[state.currentStoryIndex];
        if (window.ProfileManager && typeof window.ProfileManager.removeStoryFromHighlight === 'function' && currentStory) {
          window.ProfileManager.removeStoryFromHighlight(state.activeHighlight.id, currentStory.id);
        }
        closeHighlightOptionsSheet();
        closeStoryViewer();
        if (typeof window.showToast === 'function') window.showToast('Removed from Highlight');
      };
    }
    if (overlay) {
      overlay.classList.remove('hidden');
      overlay.style.display = 'flex';
    }
  }

  function closeHighlightOptionsSheet() {
    const overlay = document.getElementById('insta-highlight-options-overlay');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.style.display = 'none';
    }
    state.isPaused = false;
    const v = document.getElementById('sv-video-el');
    if (v) v.play().catch(() => {});
  }

  // ── Record Story Viewer Profile ──
  function _recordStoryViewer(story) {
    if (!story) return;
    try {
      const me = _getCurrentUser();
      if (story.user_id === me.id) return; // Don't record own view

      if (!Array.isArray(story.views)) story.views = [];
      const cleanUname = (me.username || '').replace(/^@/, '').toLowerCase();
      let viewer = story.views.find(v => v.user_id === me.id || (v.user_username && v.user_username.replace(/^@/, '').toLowerCase() === cleanUname));
      if (viewer) {
        viewer.seen_at = Date.now();
      } else {
        viewer = {
          user_id: me.id,
          user_name: me.name || me.username || 'User',
          user_username: (me.username || 'user').replace(/^@/, ''),
          user_avatar: me.avatar || '',
          user_color: me.avatar_color || me.color || '#6366F1',
          seen_at: Date.now(),
          liked: false
        };
        story.views.push(viewer);
      }

      // Update in local stories
      const all = _loadLocalStories();
      const target = all.find(s => s.id === story.id);
      if (target) {
        target.views = story.views;
        _saveLocalStories(all);
      }

      // Sync to cloud if available
      if (window.BuddySupabase) {
        const client = window.BuddySupabase.getClient ? window.BuddySupabase.getClient() : null;
        if (client) {
          client.from('stories').update({ views: story.views }).eq('id', story.id).then(() => {}).catch(() => {});
        }
      }
    } catch (e) {}
  }

  // ── Record Story Like Activity ──
  function _recordStoryLike(story) {
    if (!story) return;
    try {
      const me = _getCurrentUser();
      if (!Array.isArray(story.views)) story.views = [];
      const cleanUname = (me.username || '').replace(/^@/, '').toLowerCase();
      let viewer = story.views.find(v => v.user_id === me.id || (v.user_username && v.user_username.replace(/^@/, '').toLowerCase() === cleanUname));
      if (viewer) {
        viewer.liked = true;
      } else {
        story.views.push({
          user_id: me.id,
          user_name: me.name || me.username || 'User',
          user_username: (me.username || 'user').replace(/^@/, ''),
          user_avatar: me.avatar || '',
          user_color: me.avatar_color || me.color || '#6366F1',
          seen_at: Date.now(),
          liked: true
        });
      }

      const all = _loadLocalStories();
      const target = all.find(s => s.id === story.id);
      if (target) {
        target.views = story.views;
        _saveLocalStories(all);
      }

      if (window.BuddySupabase) {
        const client = window.BuddySupabase.getClient ? window.BuddySupabase.getClient() : null;
        if (client) {
          client.from('stories').update({ views: story.views }).eq('id', story.id).then(() => {}).catch(() => {});
        }
      }
    } catch (e) {}
  }

  // ── Open / Close Story Viewers Activity Sheet ──
  function openStoryViewersSheet(story) {
    const activeStory = story || (state.activeUserStories && state.activeUserStories[state.currentStoryIndex]);
    if (!activeStory) return;

    state.isPaused = true;
    const v = document.getElementById('sv-video-el');
    if (v) v.pause();

    const overlay = document.getElementById('insta-story-viewers-overlay');
    const listContainer = document.getElementById('isv-viewers-list');
    const countEl = document.getElementById('isv-count-num');
    if (!overlay || !listContainer) return;

    const views = Array.isArray(activeStory.views) ? activeStory.views : [];
    if (countEl) countEl.textContent = views.length;

    if (views.length === 0) {
      listContainer.innerHTML = `
        <div style="text-align:center; padding:36px 16px; color:rgba(255,255,255,0.6);">
          <span style="font-size:38px; display:block; margin-bottom:10px;">👁️</span>
          <div style="font-weight:700; font-size:14.5px; color:#ffffff;">No views yet</div>
          <div style="font-size:12px; margin-top:5px; line-height:1.4;">When your buddies view this story, their profiles will appear here.</div>
        </div>
      `;
    } else {
      listContainer.innerHTML = views.map(v => {
        const initial = (v.user_name || v.user_username || 'U').charAt(0).toUpperCase();
        const displayUname = (v.user_username || v.user_name || 'user').replace(/^@/, '');
        const timeAgo = _formatRelativeTime(v.seen_at || Date.now());
        return `
          <div class="isv-item" onclick="StoriesManager.openViewerProfile('${v.user_id}', '${_escapeHtml(displayUname)}')">
            <div class="isv-user-meta">
              <div class="isv-avatar" style="background:${v.user_color || '#6366F1'};">
                ${v.user_avatar ? `<img src="${v.user_avatar}" alt="${displayUname}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />` : initial}
              </div>
              <div class="isv-names">
                <div class="isv-name">@${_escapeHtml(displayUname)}</div>
                <div class="isv-sub">${_escapeHtml(v.user_name || displayUname)} • ${timeAgo}</div>
              </div>
            </div>
            ${v.liked ? `<span class="isv-liked-badge" title="Liked this story">❤️</span>` : ''}
          </div>
        `;
      }).join('');
    }

    overlay.classList.remove('hidden');
    overlay.style.display = 'flex';
  }

  function closeStoryViewersSheet() {
    const overlay = document.getElementById('insta-story-viewers-overlay');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.style.display = 'none';
    }
    state.isPaused = false;
    const v = document.getElementById('sv-video-el');
    if (v) v.play().catch(() => {});
  }

  function openViewerProfile(userId, username) {
    closeStoryViewersSheet();
    closeStoryViewer();
    if (window.ProfileManager && typeof window.ProfileManager.openUserProfile === 'function') {
      window.ProfileManager.openUserProfile(userId, { id: userId, username: username });
    }
  }

  return {
    init,
    renderRail,
    openAddStoryModal,
    closeAddStoryModal,
    addStoryWithMedia,
    getUserActiveStories,
    syncFromServer: _syncCloudStories,
    openStoryViewer,
    closeStoryViewer,
    openHighlightViewer,
    getStoryArchive,
    openAddToHighlightSheet,
    closeAddToHighlightSheet,
    addCurrentStoryToExistingHighlight,
    submitNewHighlightFromStory,
    openHighlightOptionsSheet,
    closeHighlightOptionsSheet,
    openStoryViewersSheet,
    closeStoryViewersSheet,
    openViewerProfile
  };
})();

if (typeof window !== 'undefined') {
  window.StoriesManager = StoriesManager;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => StoriesManager.init());
  } else {
    setTimeout(() => StoriesManager.init(), 60);
  }
}
