/**
 * BUDDY - radar-manager.js (v211)
 * Feature 4 (Inspired by WAF): Community Radar 🌐 (World As Family Discover)
 * 
 * Strict User Requirements:
 * 1. ONLY users who are currently ONLINE are displayed on the Radar.
 * 2. Any user with a PRIVATE account (is_private === true) is EXCLUDED.
 * 3. Only users with PUBLIC accounts AND currently ONLINE appear on the Radar.
 * 4. Current logged-in user is never shown on their own radar.
 * 5. Clean vibe & bio without duplicated text.
 * 6. Live periodic sync (every 7 seconds) while radar is visible.
 */

const RadarManager = (() => {
  const WAVED_KEY = 'buddy_radar_waved_v1';
  const FAKE_BUDDY_IDS = new Set([
    'usr_kevaldesai', 'usr_keyur', 'usr_brandify',
    'buddy_ananya', 'buddy_rohan', 'buddy_dev', 'buddy_simran',
    'dev-kapoor', 'ananya-sharma', 'rohan-meera', 'aarav-patel'
  ]);

  let state = {
    buddies: [],
    activeFilter: 'all',
    wavedMap: {},
    isBroadcasting: true,
    myVibe: '☕ Chilling & Open for Chat'
  };

  let radarScanInterval = null;

  function _escapeHtml(text) {
    if (!text) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function _getCurrentUser() {
    if (window.ChatManager && typeof window.ChatManager.getCurrentUser === 'function') {
      const u = window.ChatManager.getCurrentUser();
      if (u) return u;
    }
    try {
      const sess = localStorage.getItem('buddy-session');
      if (sess) return JSON.parse(sess);
    } catch (e) {}
    try {
      const usr = localStorage.getItem('buddy_user');
      if (usr) return JSON.parse(usr);
    } catch (e) {}
    return { id: 'guest', name: 'Guest', username: 'guest' };
  }

  function _loadWavedMap() {
    try {
      const raw = localStorage.getItem(WAVED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function _saveWavedMap(m) {
    try {
      localStorage.setItem(WAVED_KEY, JSON.stringify(m));
    } catch (e) {}
  }

  function _isSameUser(userA, userB) {
    if (!userA || !userB) return false;
    const idA = String(userA.id || userA.userId || '').toLowerCase().trim();
    const idB = String(userB.id || userB.userId || '').toLowerCase().trim();
    if (idA && idB && (idA === idB || idA.replace(/^usr_/, '') === idB.replace(/^usr_/, ''))) return true;

    const unA = String(userA.username || '').replace(/^@/, '').toLowerCase().trim();
    const unB = String(userB.username || '').replace(/^@/, '').toLowerCase().trim();
    if (unA && unB && unA === unB) return true;

    return false;
  }

  function _isUserPrivate(user) {
    if (!user) return false;
    if (user.is_private === true || user.is_private === 'true') return true;
    const uid = user.id || user.userId;
    if (uid && localStorage.getItem('buddy_user_privacy_' + uid) === 'private') return true;
    return false;
  }

  function _isBuddyOnline(user, onlineKeys) {
    if (!user) return false;
    const uid = String(user.id || user.userId || '').toLowerCase().trim();
    const cleanUname = String(user.username || user.name || '').replace(/^@/, '').toLowerCase().trim();

    // 1. Check live presence keys set from server
    if (onlineKeys && onlineKeys.size > 0) {
      if (uid && (onlineKeys.has(uid) || onlineKeys.has(uid.replace(/^usr_/, '')))) return true;
      if (cleanUname && (onlineKeys.has(cleanUname) || onlineKeys.has('@' + cleanUname))) return true;
    }

    // 2. Check BuddySupabase realtime presence helper
    if (window.BuddySupabase && typeof window.BuddySupabase.isUserOnline === 'function') {
      if (window.BuddySupabase.isUserOnline(uid, cleanUname)) return true;
    }

    return false;
  }

  function renderRadar() {
    const listContainer = document.getElementById('radar-buddies-list');
    const blipsContainer = document.getElementById('radar-blips-container');
    if (!listContainer) return;

    state.wavedMap = _loadWavedMap();
    if (!state.buddies) {
      state.buddies = [];
    }

    // Filter
    let filtered = state.buddies;
    if (state.activeFilter === 'nearby') {
      filtered = state.buddies.filter(b => parseFloat(b.distance) < 3.0);
    } else if (state.activeFilter !== 'all') {
      filtered = state.buddies.filter(b => b.category === state.activeFilter);
    }

    if (!filtered || filtered.length === 0) {
      if (blipsContainer) blipsContainer.innerHTML = '';
      listContainer.innerHTML = `
        <div style="padding:44px 20px; text-align:center; color:var(--text-3); font-size:13px; line-height:1.6;">
          <div style="font-size:40px; margin-bottom:12px; filter: drop-shadow(0 2px 8px rgba(56,189,248,0.4));">🌐</div>
          <strong style="color:var(--text); font-size:16px;">Scanning for Online Public Buddies</strong><br/>
          <span style="font-size:12.5px; opacity:0.85; display:inline-block; max-width:340px; margin-top:6px;">
            Radar strictly displays <strong>Online</strong> buddies with <strong>Public accounts</strong>.<br/>
            Currently no other public buddies are online nearby.
          </span>
          <div style="margin-top:16px; display:flex; justify-content:center; gap:10px;">
            <button type="button" class="btn-primary" onclick="RadarManager.syncRealBuddies()" style="padding:7px 18px; font-size:12.5px; border-radius:20px;">
              🔄 Scan Again
            </button>
          </div>
        </div>
      `;
      return;
    }

    // Render Blips on the Radar Dish
    if (blipsContainer) {
      blipsContainer.innerHTML = filtered.map((b, idx) => {
        const angles = [35, 120, 210, 310, 75, 165, 255];
        const dists = [35, 55, 70, 85, 45, 65, 80];
        const angle = angles[idx % angles.length] * (Math.PI / 180);
        const dist = dists[idx % dists.length];
        const left = 50 + dist * 0.45 * Math.cos(angle);
        const top = 50 + dist * 0.45 * Math.sin(angle);

        return `
          <div class="radar-blip" style="left:${left}%; top:${top}%;" onclick="RadarManager.focusBuddy('${b.id}')" title="${_escapeHtml(b.name)} (Online)">
            <div class="blip-pulse"></div>
            <div class="blip-dot" style="background:${b.color || '#38bdf8'};"></div>
          </div>
        `;
      }).join('');
    }

    // Render Buddy Cards List
    listContainer.innerHTML = filtered.map(b => {
      const isWaved = !!state.wavedMap[b.id];
      const verifiedBadge = b.is_verified
        ? `<span class="verified-badge-pill" title="Verified Profile">
             <svg width="13" height="13" viewBox="0 0 24 24" fill="#38bdf8"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
           </span>`
        : '';

      const initial = (b.name || b.username || 'U').charAt(0).toUpperCase();

      return `
        <div class="radar-buddy-card" id="radar-card-${b.id}">
          <div class="rbc-avatar-wrap" style="cursor:pointer;" onclick="if(window.ProfileManager)ProfileManager.openUserProfile('${b.id}', { name: '${_escapeHtml(b.name)}', avatar: '${b.avatar||''}', color: '${b.color||''}' });">
            <div class="rbc-avatar" style="background:${b.color || '#6366f1'};">
              ${b.avatar && !b.avatar.includes('avatar-default.svg') ? `<img src="${b.avatar}" alt="${_escapeHtml(b.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />` : initial}
            </div>
            <span class="rbc-online-dot" title="Online now"></span>
          </div>

          <div class="rbc-body">
            <div class="rbc-header-row">
              <div class="rbc-name-wrap" style="cursor:pointer;" onclick="if(window.ProfileManager)ProfileManager.openUserProfile('${b.id}', { name: '${_escapeHtml(b.name)}', avatar: '${b.avatar||''}', color: '${b.color||''}' });">
                <span class="rbc-name">${_escapeHtml(b.name)}</span>
                ${verifiedBadge}
              </div>
              <span class="rbc-dist-tag">📍 ${b.distance}</span>
            </div>

            <div class="rbc-vibe-tag">${_escapeHtml(b.vibe)}</div>
            ${b.bio && b.bio !== b.vibe ? `<div class="rbc-bio">${_escapeHtml(b.bio)}</div>` : ''}

            <div class="rbc-actions-row">
              <button type="button" class="rbc-btn-wave ${isWaved ? 'waved' : ''}" id="btn-wave-${b.id}" onclick="RadarManager.sendWave('${b.id}', '${_escapeHtml(b.name)}')">
                <span>${isWaved ? 'Waved! 🌟' : 'Wave 👋'}</span>
              </button>
              <button type="button" class="btn-primary rbc-btn-chat" onclick="RadarManager.startChatWithBuddy('${b.id}', '${_escapeHtml(b.name)}')">
                <span>Message 💌</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function setFilter(filter) {
    state.activeFilter = filter;
    document.querySelectorAll('.radar-chip').forEach(c => {
      if (c.getAttribute('data-filter') === filter) c.classList.add('active');
      else c.classList.remove('active');
    });
    renderRadar();
  }

  function sendWave(buddyId, buddyName) {
    state.wavedMap[buddyId] = Date.now();
    _saveWavedMap(state.wavedMap);

    const btn = document.getElementById(`btn-wave-${buddyId}`);
    if (btn) {
      btn.classList.add('waved');
      btn.innerHTML = '<span>Waved! 🌟</span>';
    }

    // Trigger high-five wave floating emoji
    _triggerWaveAnimation();

    if (window.showToast) {
      window.showToast(`👋 You waved at ${buddyName}! Connecting in direct chat...`);
    } else {
      alert(`👋 You waved at ${buddyName}!`);
    }

    // Open chat with initial wave message
    setTimeout(() => {
      startChatWithBuddy(buddyId, buddyName, `Wave 👋 sent from Community Radar!`);
    }, 400);
  }

  async function startChatWithBuddy(buddyId, buddyName, initialMsgText) {
    const buddy = state.buddies.find(b => b.id === buddyId) || {
      id: buddyId,
      name: buddyName,
      color: '#6366F1',
      username: '@' + (buddyName || 'buddy').toLowerCase().replace(/\s+/g, '_')
    };

    if (window.ChatManager && typeof window.ChatManager.ensureAndOpenBuddyChat === 'function') {
      await window.ChatManager.ensureAndOpenBuddyChat(buddy, initialMsgText);
    } else if (window.ChatManager && typeof window.ChatManager.openChat === 'function') {
      window.ChatManager.openChat(buddyId);
    }

    // Switch view to Chats tab
    const tabChats = document.getElementById('tab-chats-btn');
    if (tabChats) tabChats.click();
  }

  async function syncRealBuddies() {
    const me = _getCurrentUser();
    const myId = String(me.id || 'guest').toLowerCase().trim();
    const myUname = String(me.username || '').replace(/^@/, '').toLowerCase().trim();

    // 1. Fetch live online keys from server presence API
    const onlineKeys = new Set();
    try {
      const pRes = await fetch('/api/presence');
      const pData = await pRes.json();
      if (pData && pData.success && Array.isArray(pData.online)) {
        pData.online.forEach(k => {
          if (k) {
            const s = String(k).toLowerCase().trim();
            onlineKeys.add(s);
            onlineKeys.add(s.replace(/^@/, ''));
          }
        });
      }
    } catch (e) {}

    // Add Supabase presence keys if available
    if (window.BuddySupabase && typeof window.BuddySupabase.getOnlineUserIds === 'function') {
      try {
        const sbKeys = window.BuddySupabase.getOnlineUserIds();
        if (Array.isArray(sbKeys)) {
          sbKeys.forEach(k => {
            if (k) {
              const s = String(k).toLowerCase().trim();
              onlineKeys.add(s);
              onlineKeys.add(s.replace(/^@/, ''));
            }
          });
        }
      } catch (e) {}
    }

    const candidateMap = new Map();

    // 2. Query /api/radar/buddies from server (already pre-filtered for online and public)
    try {
      const rRes = await fetch(`/api/radar/buddies?userId=${encodeURIComponent(myId)}&username=${encodeURIComponent(myUname)}`);
      const rData = await rRes.json();
      if (rData && rData.success && Array.isArray(rData.buddies)) {
        rData.buddies.forEach(b => {
          const key = (b.id || b.username || '').toLowerCase();
          if (key) candidateMap.set(key, b);
        });
      }
    } catch (e) {}

    // 3. Query Supabase profiles table
    if (window.BuddySupabase) {
      try {
        const client = (typeof window.BuddySupabase.from === 'function')
          ? window.BuddySupabase
          : (typeof window.BuddySupabase.getClient === 'function' ? window.BuddySupabase.getClient() : null);

        if (client) {
          const { data: profiles } = await client
            .from('profiles')
            .select('*')
            .neq('id', myId)
            .limit(30);

          if (Array.isArray(profiles)) {
            profiles.forEach(p => {
              const key = (p.id || p.username || '').toLowerCase();
              if (key && !candidateMap.has(key)) {
                candidateMap.set(key, {
                  id: p.id,
                  userId: p.id,
                  name: p.full_name || p.username,
                  username: p.username ? (p.username.startsWith('@') ? p.username : '@' + p.username) : '@buddy',
                  avatar: p.avatar_url || '',
                  color: p.avatar_color || '#6366f1',
                  bio: p.bio || '',
                  thought_note: p.thought_note || '',
                  is_private: p.is_private === true || p.is_private === 'true',
                  is_verified: !!p.is_verified,
                  category: 'chill'
                });
              }
            });
          }
        }
      } catch (err) {
        console.warn('Sync radar Supabase error:', err);
      }
    }

    // 4. Query registered users from localStorage
    try {
      const raw = localStorage.getItem('buddy_registered_users_v1');
      if (raw) {
        const localList = JSON.parse(raw);
        if (Array.isArray(localList)) {
          localList.forEach(u => {
            const key = (u.id || u.username || '').toLowerCase();
            if (key && !candidateMap.has(key)) {
              candidateMap.set(key, {
                id: u.id,
                userId: u.id,
                name: u.name || u.username,
                username: u.username,
                avatar: u.avatar || '',
                color: u.color || u.avatar_color || '#6366f1',
                bio: u.bio || '',
                thought_note: u.thought_note || '',
                is_private: u.is_private === true || u.is_private === 'true',
                is_verified: !!u.is_verified,
                category: 'chill'
              });
            }
          });
        }
      }
    } catch (e) {}

    // 5. STRICT FILTERING (Only PUBLIC accounts and only ONLINE users):
    const validBuddies = [];
    let idx = 0;

    for (const buddy of candidateMap.values()) {
      // 0. Skip fake / dummy / auto-generated IDs
      if (FAKE_BUDDY_IDS.has(buddy.id) || FAKE_BUDDY_IDS.has(buddy.userId) || FAKE_BUDDY_IDS.has(buddy.username)) continue;

      // 1. Skip yourself
      if (_isSameUser(buddy, me)) continue;

      // 2. STRICT PRIVACY FILTER: User must NOT be private! (Must be PUBLIC)
      if (_isUserPrivate(buddy)) continue;

      // 3. STRICT ONLINE FILTER: User must be currently ONLINE!
      const isOnline = _isBuddyOnline(buddy, onlineKeys);
      if (!isOnline) continue;

      // Clean vibe and bio so there's no duplicate repeating text
      let vibeText = buddy.vibe || buddy.thought_note || '☕ Open for Chat';
      let bioText = buddy.bio || '';
      if (vibeText === 'In my own private space ✨') {
        vibeText = (buddy.thought_note && buddy.thought_note !== 'In my own private space ✨') ? buddy.thought_note : '☕ Open for Chat';
      }
      if (bioText === 'In my own private space ✨' || bioText === vibeText) {
        bioText = '';
      }

      validBuddies.push({
        id: buddy.id,
        userId: buddy.userId || buddy.id,
        name: buddy.name || buddy.username || 'Buddy',
        username: buddy.username ? (buddy.username.startsWith('@') ? buddy.username : '@' + buddy.username) : '@buddy',
        avatar: buddy.avatar || '',
        color: buddy.color || buddy.avatar_color || '#6366f1',
        is_verified: !!buddy.is_verified,
        distance: `${(1.1 + ((idx * 0.7) % 3.4)).toFixed(1)} km away`,
        vibe: vibeText,
        bio: bioText,
        category: (idx % 2 === 0) ? 'chill' : 'couples',
        is_online: true,
        is_private: false
      });
      idx++;
    }

    state.buddies = validBuddies;
    renderRadar();
  }

  function focusBuddy(buddyId) {
    const card = document.getElementById(`radar-card-${buddyId}`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('highlighted');
      setTimeout(() => card.classList.remove('highlighted'), 1500);
    }
  }

  function _triggerWaveAnimation() {
    const waveEl = document.createElement('div');
    waveEl.className = 'floating-radar-wave';
    waveEl.innerHTML = '👋✨';
    document.body.appendChild(waveEl);
    setTimeout(() => waveEl.remove(), 1200);
  }

  function openBroadcastModal() {
    const overlay = document.getElementById('radar-broadcast-overlay');
    const container = document.getElementById('radar-broadcast-content');
    if (!overlay || !container) return;

    container.innerHTML = `
      <div class="radar-broadcast-sheet">
        <div class="rbs-head">
          <div class="rbs-title">Broadcast Your Vibe 📡</div>
          <button type="button" class="modal-x-btn" onclick="RadarManager.closeBroadcastModal()" aria-label="Close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <div class="rbs-body">
          <p style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">
            Let buddies and friends on the radar discover your presence and wave at you!
          </p>

          <div class="rbs-field">
            <label>Your Current Vibe</label>
            <input type="text" id="rbs-vibe-input" value="${_escapeHtml(state.myVibe)}" placeholder="e.g. Chilling with music 🎧" maxlength="60" />
          </div>

          <div class="rbs-presets">
            <button class="rbs-chip" onclick="document.getElementById('rbs-vibe-input').value='☕ Coffee & Good Convo'">☕ Coffee Talk</button>
            <button class="rbs-chip" onclick="document.getElementById('rbs-vibe-input').value='🌙 Late Night Deep Chats'">🌙 Late Night</button>
            <button class="rbs-chip" onclick="document.getElementById('rbs-vibe-input').value='🎮 Looking for Gaming Buddy'">🎮 Gaming</button>
            <button class="rbs-chip" onclick="document.getElementById('rbs-vibe-input').value='💑 Couple Connection & Fun'">💑 Couple Fun</button>
          </div>

          <button type="button" class="btn-primary rbs-save-btn" onclick="RadarManager.saveBroadcast()">
            <span>Update Radar Presence ✨</span>
          </button>
        </div>
      </div>
    `;

    overlay.classList.remove('hidden');
  }

  function closeBroadcastModal() {
    const overlay = document.getElementById('radar-broadcast-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  function saveBroadcast() {
    const input = document.getElementById('rbs-vibe-input');
    if (input) {
      state.myVibe = input.value.trim() || '☕ Chilling';
    }
    closeBroadcastModal();
    if (window.showToast) {
      window.showToast('📡 Radar Presence Updated Live!');
    } else {
      alert('📡 Radar Presence Updated Live!');
    }
  }

  function simulateIncomingRequest() {
    const list = (state.buddies && state.buddies.length > 0) ? state.buddies : [];
    if (list.length === 0) {
      if (window.showToast) window.showToast('⚠️ No other online public buddies available to simulate request.');
      return;
    }
    const randomBuddy = list[Math.floor(Math.random() * list.length)];
    const messages = [
      `Hey! 👋 Saw your profile on BUDDY Radar! Let's connect & share travel/music stories! ✨`,
      `Hi there! Loved your vibe on Radar 🌟 Would love to be friends and chat!`,
      `Hey! 👋 Up for a coffee convo or music chat sometime? Sent you a friend request!`
    ];
    const msg = messages[Math.floor(Math.random() * messages.length)];

    if (window.ChatManager && typeof window.ChatManager.receiveFriendRequest === 'function') {
      window.ChatManager.receiveFriendRequest(randomBuddy, msg);
    }

    if (window.showToast) {
      window.showToast(`📩 New request received from ${randomBuddy.name}! Check Chats.`);
    }
  }

  function init() {
    console.log('🌐 [BUDDY Radar] Initializing Live Community Discover Engine...');
    renderRadar();
    syncRealBuddies();

    if (radarScanInterval) clearInterval(radarScanInterval);
    // Auto-refresh radar every 7 seconds when Radar view is visible
    radarScanInterval = setInterval(() => {
      const radarHub = document.getElementById('radar-hub-view');
      if (radarHub && !radarHub.classList.contains('hidden')) {
        syncRealBuddies();
      }
    }, 7000);
  }

  return {
    init,
    renderRadar,
    syncRealBuddies,
    setFilter,
    sendWave,
    startChatWithBuddy,
    focusBuddy,
    openBroadcastModal,
    closeBroadcastModal,
    saveBroadcast,
    simulateIncomingRequest
  };
})();

if (typeof window !== 'undefined') {
  window.RadarManager = RadarManager;
}
