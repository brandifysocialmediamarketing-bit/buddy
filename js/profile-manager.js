/**
 * BUDDY 2.0 - Instagram-Style Profile & Posts System
 * Features:
 * - 100% Dynamic User Profiles (no hardcoded names or fake data)
 * - Real Photo & Video Uploading for Posts & Reels (so user & others can view them)
 * - 3-Column Square Post Grid + Vertical Reels Grid
 * - Real Instagram Empty State: "Share Photos and Videos" with "+ Share your first photo or video" button
 * - Instagram Post Detail Viewer (Media player, Heart burst double-tap, likes & real comments)
 * - Private Account vs Public Account setting (with 🔒 lock screen for unapproved viewers)
 * - Thought Note Bubble on Avatar (e.g. "Note... 💭", tap to edit)
 * - Story Highlights Rail
 * - Edit Profile with Name, Username, Bio, Website, Avatar Upload & Private Toggle
 * - Cross-User Discovery & Persistence (local cache + /api/posts server sync)
 */

(function () {
  'use strict';

  const STORAGE_KEY_POSTS = 'buddy_user_posts_v1';
  const STORAGE_KEY_FOLLOWS = 'buddy_user_follows_v1';
  const STORAGE_KEY_HIGHLIGHTS = 'buddy_user_highlights_v1';

  let currentViewedUserId = null;
  let currentViewedUserData = null;
  let activeTab = 'posts'; // 'posts' | 'reels' | 'tagged'

  // ── Helper: Get active authenticated user ──
  function _getCurrentUser() {
    let u = null;

    if (window.ChatManager && typeof window.ChatManager.getCurrentUser === 'function') {
      u = window.ChatManager.getCurrentUser();
    }
    if (!u && window.AppState && window.AppState.currentUser) {
      u = window.AppState.currentUser;
    }
    if (!u) {
      try {
        const sess = localStorage.getItem('buddy-session');
        if (sess) u = JSON.parse(sess);
      } catch (e) { }
    }
    if (!u) {
      try {
        const authUser = localStorage.getItem('buddy_auth_user');
        if (authUser) u = JSON.parse(authUser);
      } catch (e) { }
    }
    if (!u) {
      try {
        const localProfile = localStorage.getItem('user_profile');
        if (localProfile) u = JSON.parse(localProfile);
      } catch (e) { }
    }

    if (u) {
      const cleanUname = (u.username || '').replace(/^@/, '').trim() ||
        (u.name ? u.name.toLowerCase().replace(/\s+/g, '_') : 'user');
      return {
        id: u.id || 'usr_' + cleanUname,
        name: u.name || u.full_name || cleanUname,
        username: cleanUname,
        bio: u.bio !== undefined ? u.bio : '',
        avatar: u.avatar || u.avatar_url || '',
        avatar_color: u.avatar_color || u.color || '#F43F5E',
        is_verified: !!u.is_verified,
        is_private: u.is_private !== undefined ? u.is_private : false,
        thought_note: u.thought_note || '',
        website: u.website || ''
      };
    }

    return {
      id: 'current_user',
      name: 'User',
      username: 'user',
      bio: '',
      avatar: '',
      avatar_color: '#F43F5E',
      is_verified: false,
      is_private: false,
      thought_note: '',
      website: ''
    };
  }

  // ── Helper: Get Posts for User ──
  function _getPosts(userId, username) {
    try {
      const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
      const me = _getCurrentUser();
      const cleanTargetId = (userId || '').replace(/^c_/, '').trim();
      const cleanTargetUname = (username || '').replace(/^@/, '').toLowerCase().trim();
      const cleanMeUname = (me.username || '').replace(/^@/, '').toLowerCase().trim();
      const isMe = Boolean((cleanTargetId && cleanTargetId === me.id) || (cleanTargetUname && cleanTargetUname === cleanMeUname));

      return allPosts.filter(p => {
        if (!p) return false;
        const pUid = (p.user_id || '').replace(/^c_/, '').trim();
        const postUname = (p.user_username || '').replace(/^@/, '').toLowerCase().trim();
        if (cleanTargetId && pUid === cleanTargetId) return true;
        if (cleanTargetUname && postUname === cleanTargetUname) return true;
        if (isMe && (!pUid || pUid === 'current_user' || pUid === me.id)) return true;
        return false;
      });
    } catch (e) {
      return [];
    }
  }

  // ── Helper: Clean & Normalize User Key ──
  function _normalizeUserKey(u) {
    if (!u) return '';
    if (typeof u === 'string') return u.replace(/^@/, '').toLowerCase().trim();
    const uname = (u.username || '').replace(/^@/, '').toLowerCase().trim();
    return uname || String(u.id || '').toLowerCase().trim();
  }

  // ── Instagram Social Graph: Followers & Following System ──
  const STORAGE_KEY_SOCIAL_GRAPH = 'buddy_user_social_graph_v2';
  function _getSocialGraph() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SOCIAL_GRAPH);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          parsed.followers = parsed.followers || {};
          parsed.following = parsed.following || {};
          return parsed;
        }
      }
    } catch (e) { }
    return { followers: {}, following: {} };
  }

  function _saveSocialGraph(graph) {
    try {
      localStorage.setItem(STORAGE_KEY_SOCIAL_GRAPH, JSON.stringify(graph));
    } catch (e) { }
  }

  function _pickBestSocialList(map, keys) {
    let best = [];
    for (const k of keys) {
      if (k && Array.isArray(map[k]) && map[k].length > best.length) {
        best = map[k];
      }
    }
    return best;
  }

  function _getFollowers(user) {
    if (!user) return [];
    const graph = _getSocialGraph();
    const key = _normalizeUserKey(user);
    const idKey = (typeof user === 'object' && user.id) ? String(user.id).toLowerCase().trim() : '';
    const unameKey = (typeof user === 'object' && user.username) ? String(user.username).replace(/^@/, '').toLowerCase().trim() : '';

    let list = _pickBestSocialList(graph.followers || {}, [key, unameKey, idKey]).slice();
    if (list.length === 0 && typeof user === 'object' && Array.isArray(user.followers)) {
      list = user.followers.slice();
    }

    // Ensure bidirectional consistency: if current user follows this target, target's followers must include me
    const me = _getCurrentUser();
    const meKey = _normalizeUserKey(me);
    if (me && meKey && key && meKey !== key) {
      const myFollowing = _pickBestSocialList(graph.following || {}, [meKey, (me.id || '').toLowerCase().trim()]);
      const iFollowTarget = myFollowing.some(u => _isUserMatch(u, user)) ||
        (Array.isArray(me.following) && me.following.some(u => _isUserMatch(u, user)));
      if (iFollowTarget && !list.some(u => _isUserMatch(u, me))) {
        list.unshift({
          id: me.id,
          name: me.name || meKey,
          username: (me.username || meKey).replace(/^@/, ''),
          avatar: me.avatar || '',
          avatar_color: me.avatar_color || '#F43F5E',
          is_verified: !!me.is_verified
        });
      }
    }
    return list;
  }

  function _getFollowing(user) {
    if (!user) return [];
    const graph = _getSocialGraph();
    const key = _normalizeUserKey(user);
    const idKey = (typeof user === 'object' && user.id) ? String(user.id).toLowerCase().trim() : '';
    const unameKey = (typeof user === 'object' && user.username) ? String(user.username).replace(/^@/, '').toLowerCase().trim() : '';

    const list = _pickBestSocialList(graph.following || {}, [key, unameKey, idKey]);
    if (list.length > 0) return list;
    if (typeof user === 'object' && Array.isArray(user.following)) return user.following;
    return [];
  }

  function _isFollowing(followerUser, targetUser) {
    if (!followerUser || !targetUser) return false;
    const fKey = _normalizeUserKey(followerUser);
    const tKey = _normalizeUserKey(targetUser);
    if (fKey && tKey && fKey === tKey) return false;
    // Check followerUser's following list
    const following = _getFollowing(followerUser);
    if (Array.isArray(following) && following.some(u => _isUserMatch(u, targetUser))) {
      return true;
    }
    // Also check targetUser's followers list (handles cases where only target's followers were synced)
    const graph = _getSocialGraph();
    const tIdKey = (typeof targetUser === 'object' && targetUser.id) ? String(targetUser.id).toLowerCase().trim() : '';
    const tUnameKey = (typeof targetUser === 'object' && targetUser.username) ? String(targetUser.username).replace(/^@/, '').toLowerCase().trim() : '';
    const targetFollowers = _pickBestSocialList(graph.followers || {}, [tKey, tUnameKey, tIdKey]);
    if (Array.isArray(targetFollowers) && targetFollowers.some(u => _isUserMatch(u, followerUser))) {
      return true;
    }
    return false;
  }

  function _isUserMatch(u, target) {
    if (!u || !target) return false;
    const uKey = _normalizeUserKey(u);
    const tKey = _normalizeUserKey(target);
    if (uKey && tKey && uKey === tKey) return true;

    const uId = String((typeof u === 'object' ? u.id : u) || '').toLowerCase().trim();
    const tId = String((typeof target === 'object' ? target.id : target) || '').toLowerCase().trim();
    if (uId && tId && uId === tId) return true;

    const uUname = String((typeof u === 'object' ? u.username : u) || '').replace(/^@/, '').toLowerCase().trim();
    const tUname = String((typeof target === 'object' ? target.username : target) || '').replace(/^@/, '').toLowerCase().trim();
    if (uUname && tUname && uUname === tUname) return true;

    return false;
  }

  function _updateDomSocialStats(userKey) {
    if (!userKey) return;
    const graph = _getSocialGraph();
    const followers = graph.followers[userKey] || [];
    const following = graph.following[userKey] || [];

    // 1. Instantly update Profile Stats Row if this profile is open
    if (currentViewedUserData && _normalizeUserKey(currentViewedUserData) === userKey) {
      const statBoxes = document.querySelectorAll('.iph-stat-box');
      if (statBoxes && statBoxes.length >= 3) {
        const followersNum = statBoxes[1].querySelector('.iph-stat-num');
        const followingNum = statBoxes[2].querySelector('.iph-stat-num');
        if (followersNum) followersNum.textContent = followers.length;
        if (followingNum) followingNum.textContent = following.length;
      }
    }

    // 2. Instantly update Social Modal Tabs if open for this user
    if (currentSocialModalUserKey === userKey) {
      const tabBtns = document.querySelectorAll('.isl-tab');
      if (tabBtns && tabBtns.length >= 2) {
        tabBtns[0].textContent = `${followers.length} Followers`;
        tabBtns[1].textContent = `${following.length} Following`;
      }
    }
  }

  const _lastSocialMutationAt = {};

  // Sync social graph with server in background
  async function _syncUserSocial(userKey) {
    if (!userKey) return;
    const normKey = _normalizeUserKey(userKey);
    const syncStartedAt = Date.now();
    try {
      const res = await fetch('/api/users/social?user=' + encodeURIComponent(normKey));
      const data = await res.json();
      // Ignore stale GET responses or anything within 5s of a local follow/unfollow mutation
      const lastMut = Math.max(_lastSocialMutationAt[normKey] || 0, _lastSocialMutationAt[userKey] || 0);
      if (lastMut > syncStartedAt || (Date.now() - lastMut < 5000)) {
        return;
      }
      if (data && data.success) {
        const graph = _getSocialGraph();
        const canonicalKey = data.userKey || normKey;
        let serverFollowers = Array.isArray(data.followers) ? data.followers.slice() : [];
        let serverFollowing = Array.isArray(data.following) ? data.following.slice() : [];

        // If Supabase user_follows is NOT active yet (e.g. Vercel ephemeral /tmp), don't wipe non-empty local lists with []
        if (!data.supabaseSynced) {
          const existingF = graph.followers[canonicalKey] || graph.followers[normKey] || [];
          const existingG = graph.following[canonicalKey] || graph.following[normKey] || [];
          if (serverFollowers.length === 0 && existingF.length > 0) serverFollowers = existingF.slice();
          if (serverFollowing.length === 0 && existingG.length > 0) serverFollowing = existingG.slice();
        }

        // If me follows this user locally, auto-heal server & preserve me in followers
        const me = _getCurrentUser();
        const meKey = _normalizeUserKey(me);
        if (me && meKey && canonicalKey !== meKey) {
          const myFollowing = _pickBestSocialList(graph.following || {}, [meKey, (me.id || '').toLowerCase().trim()]);
          const iFollowTarget = myFollowing.some(u => _normalizeUserKey(u) === canonicalKey || _normalizeUserKey(u) === normKey);
          if (iFollowTarget && !serverFollowers.some(u => _isUserMatch(u, me)) && !(currentViewedUserData && currentViewedUserData.is_private)) {
            const meClean = {
              id: me.id,
              name: me.name || meKey,
              username: (me.username || meKey).replace(/^@/, ''),
              avatar: me.avatar || '',
              avatar_color: me.avatar_color || '#F43F5E',
              is_verified: !!me.is_verified
            };
            serverFollowers.unshift(meClean);
            // Auto-heal server graph in background
            fetch('/api/users/follow', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                followerUser: meClean,
                targetUser: currentViewedUserData || { id: canonicalKey, username: canonicalKey },
                action: 'follow'
              })
            }).catch(() => { });
          }
        }

        graph.followers[canonicalKey] = serverFollowers;
        graph.following[canonicalKey] = serverFollowing;
        if (normKey !== canonicalKey) {
          graph.followers[normKey] = serverFollowers;
          graph.following[normKey] = serverFollowing;
        }
        _saveSocialGraph(graph);

        // Instantly update stats row & Follow/Follow Back button in DOM if this profile is open
        if (currentViewedUserData && _normalizeUserKey(currentViewedUserData) === canonicalKey) {
          _renderProfileView(currentViewedUserData, true);
        }
        _updateDomSocialStats(canonicalKey);
        if (currentSocialModalUserKey === canonicalKey && typeof _renderSocialListRowsOnly === 'function') {
          _renderSocialListRowsOnly();
        }
      }
    } catch (e) { }
  }

  // Sync posts for target user from Supabase or server posts API
  async function _syncUserPosts(userId, username) {
    if (!userId && !username) return;
    const cleanId = (userId || '').replace(/^c_/, '').trim();
    const cleanUname = (username || '').replace(/^@/, '').trim();
    try {
      let remotePosts = [];
      // 1. Fetch from server posts API
      try {
        const qs = `userId=${encodeURIComponent(cleanId)}&username=${encodeURIComponent(cleanUname)}`;
        const resp = await fetch('/api/posts?' + qs);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.success && Array.isArray(data.posts)) {
            remotePosts = remotePosts.concat(data.posts);
          }
        }
      } catch (e) { }

      // 2. Also fetch from Supabase if available
      if (window.BuddySupabase && typeof window.BuddySupabase.getUserPosts === 'function') {
        try {
          const sbPosts = await window.BuddySupabase.getUserPosts(cleanId || cleanUname);
          if (Array.isArray(sbPosts)) {
            remotePosts = remotePosts.concat(sbPosts);
          }
        } catch (e) { }
      }

      if (remotePosts.length > 0) {
        const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
        let updated = false;
        remotePosts.forEach(rp => {
          if (!rp || !rp.id) return;
          const existingIdx = allPosts.findIndex(p => p.id === rp.id);
          if (existingIdx === -1) {
            allPosts.unshift(rp);
            updated = true;
          } else {
            const prev = allPosts[existingIdx];
            if ((prev.likes_count || 0) !== (rp.likes_count || 0) ||
                (prev.comments || []).length !== (rp.comments || []).length ||
                prev.caption !== rp.caption) {
              updated = true;
            }
            allPosts[existingIdx] = { ...prev, ...rp };
          }
        });
        if (updated) {
          try {
            localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(allPosts));
          } catch (e) { }
          if (currentViewedUserData && (
            currentViewedUserData.id === userId ||
            currentViewedUserId === userId ||
            (cleanUname && (currentViewedUserData.username || '').replace(/^@/, '').toLowerCase() === cleanUname.toLowerCase())
          )) {
            _renderProfileView(currentViewedUserData);
          }
        }
      }
    } catch (e) { }
  }

  // ── Open My Profile ──
  function openMyProfile() {
    const me = _getCurrentUser();
    openUserProfile(me.id, me);
  }

  // ── Open User Profile (Me or Other user) ──
  async function openUserProfile(userId, fallbackData) {
    const me = _getCurrentUser();
    currentViewedUserId = userId || me.id;

    let targetUser = null;
    if (currentViewedUserId === me.id || currentViewedUserId === 'me') {
      currentViewedUserId = me.id;
      targetUser = me;
    } else if (fallbackData && (fallbackData.name || fallbackData.username)) {
      targetUser = {
        id: fallbackData.id || currentViewedUserId,
        name: fallbackData.name || fallbackData.full_name || fallbackData.username || 'User',
        username: (fallbackData.username || '').replace(/^@/, '') ||
          (fallbackData.name ? fallbackData.name.toLowerCase().replace(/\s+/g, '_') : 'user'),
        bio: fallbackData.bio || '',
        avatar: fallbackData.avatar || fallbackData.avatar_url || '',
        avatar_color: fallbackData.avatar_color || fallbackData.color || '#6366F1',
        is_verified: !!fallbackData.is_verified,
        is_private: fallbackData.is_private !== undefined ? fallbackData.is_private : false,
        thought_note: fallbackData.thought_note || '',
        website: fallbackData.website || ''
      };
    } else {
      // Check active conversations list
      try {
        if (window.ChatManager && typeof window.ChatManager.getConversations === 'function') {
          const convs = window.ChatManager.getConversations();
          const match = convs.find(c => c.id === currentViewedUserId || c.userId === currentViewedUserId);
          if (match) {
            targetUser = {
              id: match.userId || match.id,
              name: match.name,
              username: (match.username || '').replace(/^@/, '') || match.name.toLowerCase().replace(/\s+/g, '_'),
              bio: match.status || match.bio || '',
              avatar: match.avatar || '',
              avatar_color: match.color || '#6366F1',
              is_verified: !!match.isVerified,
              is_private: match.is_private !== undefined ? match.is_private : false,
              thought_note: match.thought_note || '',
              website: match.website || ''
            };
          }
        }
      } catch (e) { }

      // Check registered users via server
      if (!targetUser) {
        try {
          const res = await fetch('/api/users/search?q=' + encodeURIComponent(currentViewedUserId));
          const data = await res.json();
          if (data && data.success && Array.isArray(data.users) && data.users.length > 0) {
            const found = data.users.find(u => u.id === currentViewedUserId || u.username === currentViewedUserId) || data.users[0];
            targetUser = {
              id: found.id,
              name: found.name,
              username: (found.username || '').replace(/^@/, ''),
              bio: found.bio || '',
              avatar: found.avatar || '',
              avatar_color: found.avatar_color || '#6366F1',
              is_verified: !!found.is_verified,
              is_private: found.is_private !== undefined ? found.is_private : false,
              thought_note: found.thought_note || '',
              website: found.website || ''
            };
          }
        } catch (e) { }
      }

      // Final fallback
      if (!targetUser) {
        targetUser = {
          id: currentViewedUserId,
          name: currentViewedUserId.replace(/^usr_|^@/, ''),
          username: currentViewedUserId.replace(/^usr_|^@/, '').toLowerCase(),
          bio: '',
          avatar: '',
          avatar_color: '#3B82F6',
          is_verified: false,
          is_private: false,
          thought_note: '',
          website: ''
        };
      }
    }

    currentViewedUserData = targetUser;
    const overlay = document.getElementById('insta-profile-overlay');
    if (!overlay) return;

    overlay.classList.remove('hidden');
    _renderProfileView(targetUser);

    // Sync posts for this profile
    _syncUserPosts(targetUser.id, targetUser.username);

    // Refresh full profile metadata (bio, category, note, website, privacy) from server for other users
    if (targetUser.id !== me.id) {
      (async () => {
        try {
          const q = (targetUser.username || targetUser.id || '').replace(/^c_/, '');
          const res = await fetch('/api/users/search?q=' + encodeURIComponent(q));
          const data = await res.json();
          if (data && data.success && Array.isArray(data.users) && data.users.length > 0) {
            const cleanTargetUname = (targetUser.username || '').replace(/^@/, '').toLowerCase();
            const cleanTargetId = (targetUser.id || '').replace(/^c_/, '');
            const found = data.users.find(u =>
              u.id === cleanTargetId ||
              (u.username && u.username.replace(/^@/, '').toLowerCase() === cleanTargetUname)
            );
            if (found) {
              const merged = {
                ...targetUser,
                id: found.id || targetUser.id,
                name: found.name || targetUser.name,
                username: (found.username || targetUser.username || '').replace(/^@/, ''),
                category: found.category !== undefined ? found.category : (targetUser.category || ''),
                bio: found.bio !== undefined ? found.bio : (targetUser.bio || ''),
                avatar: found.avatar || targetUser.avatar || '',
                avatar_color: found.avatar_color || targetUser.avatar_color || '#6366F1',
                is_verified: found.is_verified !== undefined ? !!found.is_verified : !!targetUser.is_verified,
                is_private: found.is_private !== undefined ? !!found.is_private : !!targetUser.is_private,
                thought_note: found.thought_note !== undefined ? found.thought_note : (targetUser.thought_note || ''),
                website: found.website !== undefined ? found.website : (targetUser.website || '')
              };
              if (currentViewedUserData && (currentViewedUserData.id === targetUser.id || currentViewedUserId === targetUser.id)) {
                currentViewedUserData = merged;
                _renderProfileView(merged);
              }
            }
          }
        } catch (e) { }
      })();
    }
  }

  // ── Close Profile ──
  function closeProfile() {
    const overlay = document.getElementById('insta-profile-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  // ── Render complete Instagram profile view ──
  function _renderProfileView(user, skipRemoteSync = false) {
    if (!user) return;
    const me = _getCurrentUser();
    const cleanUserUname = (user.username || '').replace(/^@/, '').toLowerCase();
    const cleanMeUname = (me.username || '').replace(/^@/, '').toLowerCase();
    const isMe = Boolean(user.id === me.id || (cleanUserUname && cleanUserUname === cleanMeUname));
    const posts = _getPosts(user.id, user.username);
    const followers = _getFollowers(user);
    const following = _getFollowing(user);
    const isFollowingTarget = _isFollowing(me, user);
    const isAcceptedFollower = isFollowingTarget || isMe;
    const isLockedPrivate = Boolean(user.is_private && !isAcceptedFollower);
    const isRequested = _isFollowRequested(me.id, user.id);

    // Sync social graph in background (target AND me so Follow Back is always accurate)
    if (!skipRemoteSync) {
      _syncUserSocial(cleanUserUname || user.id);
      if (!isMe && (cleanMeUname || me.id)) {
        _syncUserSocial(cleanMeUname || me.id);
      }
    }

    // 1. Top Bar
    const usernameEl = document.getElementById('ipn-username');
    const lockBadgeEl = document.getElementById('ipn-lock-badge');
    const verifiedBadgeEl = document.getElementById('ipn-verified-badge');
    const createBtnEl = document.getElementById('ipn-create-btn');

    if (usernameEl) usernameEl.textContent = user.username || 'user';
    if (lockBadgeEl) {
      if (user.is_private) {
        lockBadgeEl.classList.remove('hidden');
      } else {
        lockBadgeEl.classList.add('hidden');
      }
    }
    if (verifiedBadgeEl) {
      verifiedBadgeEl.innerHTML = user.is_verified
        ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="#0095F6" style="vertical-align:middle; margin-left:3px;"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>`
        : '';
    }
    if (createBtnEl) {
      createBtnEl.style.display = isMe ? 'flex' : 'none';
    }

    // Toggle Saved tab visibility (own profile only, like Instagram)
    const savedTabBtn = document.getElementById('iptab-saved');
    if (savedTabBtn) {
      savedTabBtn.style.display = isMe ? 'flex' : 'none';
      if (!isMe && activeTab === 'saved') activeTab = 'posts';
    }

    // 2. Profile Header (Authentic Instagram Screenshot Layout: Avatar + Note on left, Username/Stats/Category/Bio on right)
    const headerContainer = document.getElementById('insta-profile-header-container');
    if (headerContainer) {
      const initial = (user.name || user.username || 'U').charAt(0).toUpperCase();
      const rawBio = (user.bio || '').trim();
      const bioLines = rawBio.split('\n');
      const isLongBio = rawBio.length > 110 || bioLines.length > 3;

      headerContainer.innerHTML = `
        <div class="iph-top-row">
          <!-- Avatar with Thought Note & Story Ring -->
          <div class="iph-avatar-col">
            ${user.thought_note ? `
              <div class="iph-thought-bubble" onclick="${isMe ? 'ProfileManager.handleNoteBubbleClick()' : ''}" title="${isMe ? 'Tap to view note options' : ''}">
                <span>${_escapeHtml(user.thought_note)}</span>
              </div>
            ` : (isMe ? `
              <div class="iph-thought-bubble empty" onclick="ProfileManager.handleNoteBubbleClick()" title="Share a thought...">
                <span>Note...</span>
              </div>
            ` : '')}
            <div class="iph-avatar-ring" onclick="ProfileManager.handleAvatarClick('${user.id}')" style="cursor:pointer;" title="${isMe ? 'Story or profile photo' : 'View story'}">
              <div class="iph-avatar-circle" style="background:${user.avatar_color || '#f43f5e'};">
                ${user.avatar ? `<img src="${user.avatar}" alt="${user.name}" />` : initial}
              </div>
              ${isMe ? `<div class="iph-avatar-badge-add" onclick="event.stopPropagation(); ProfileManager.triggerAddStoryFromAvatar();" title="Add to Story">+</div>` : ''}
            </div>
          </div>

          <!-- Right Info Column (Instagram Desktop/App Profile Info) -->
          <div class="iph-info-col">
            <div class="iph-desktop-uname-row">
              <span class="iph-desktop-uname">${_escapeHtml(user.username || 'user')}</span>
              ${user.is_verified ? '<span class="verified-badge-pill" style="display:inline-flex;vertical-align:middle;"><svg width="16" height="16" viewBox="0 0 24 24" fill="#0095F6"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg></span>' : ''}
              ${isMe ? `<button type="button" class="iph-gear-btn" onclick="ProfileManager.openSettings()" title="Options & Settings" aria-label="Settings">⚙️</button>` : ''}
            </div>

            <div class="iph-display-name iph-desktop-name">
              ${_escapeHtml(user.name || user.username)}
            </div>

            <!-- Stats Row: Posts | Followers | Following -->
            <div class="iph-stats-row">
              <div class="iph-stat-box" onclick="ProfileManager.scrollToPosts()" title="View posts" role="button" tabindex="0">
                <span class="iph-stat-num">${posts.length}</span>
                <span class="iph-stat-lbl">posts</span>
              </div>
              <div class="iph-stat-box" onclick="ProfileManager.openFollowersModal('${_escapeHtml(user.username || user.id)}')" title="View followers" role="button" tabindex="0">
                <span class="iph-stat-num">${followers.length}</span>
                <span class="iph-stat-lbl">followers</span>
              </div>
              <div class="iph-stat-box" onclick="ProfileManager.openFollowingModal('${_escapeHtml(user.username || user.id)}')" title="View following" role="button" tabindex="0">
                <span class="iph-stat-num">${following.length}</span>
                <span class="iph-stat-lbl">following</span>
              </div>
            </div>

            <!-- Desktop Bio inside Right Column -->
            <div class="iph-meta-info iph-meta-desktop">
              ${user.category ? `<div class="iph-category-lbl">${_escapeHtml(user.category)}</div>` : ''}
              ${rawBio ? `
                <div class="iph-bio-text ${isLongBio ? 'clamped' : ''}" id="iph-bio-desktop">
                  ${_escapeHtml(rawBio).replace(/\n/g, '<br/>')}
                </div>
                ${isLongBio ? `<button type="button" class="iph-bio-more-btn" onclick="this.previousElementSibling.classList.remove('clamped'); this.remove();">... more</button>` : ''}
              ` : ''}
              ${user.website ? `
                <div class="iph-link-row">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                  <a href="https://${user.website.replace(/^https?:\/\//, '')}" target="_blank" rel="noopener">${_escapeHtml(user.website)}</a>
                </div>
              ` : ''}
            </div>
          </div>
        </div>

        <!-- Mobile Name & Bio Section (shown on <= 640px) -->
        <div class="iph-meta-info iph-meta-mobile">
          <div class="iph-display-name">
            ${_escapeHtml(user.name || user.username)}
            ${user.is_verified ? '<span class="verified-badge-pill" style="display:inline-flex;margin-left:4px;vertical-align:middle;"><svg width="14" height="14" viewBox="0 0 24 24" fill="#0095F6"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg></span>' : ''}
          </div>
          ${user.category ? `<div class="iph-category-lbl">${_escapeHtml(user.category)}</div>` : ''}
          ${rawBio ? `
            <div class="iph-bio-text ${isLongBio ? 'clamped' : ''}" id="iph-bio-mobile">
              ${_escapeHtml(rawBio).replace(/\n/g, '<br/>')}
            </div>
            ${isLongBio ? `<button type="button" class="iph-bio-more-btn" onclick="this.previousElementSibling.classList.remove('clamped'); this.remove();">... more</button>` : ''}
          ` : ''}
          ${user.website ? `
            <div class="iph-link-row">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
              <a href="https://${user.website.replace(/^https?:\/\//, '')}" target="_blank" rel="noopener">${_escapeHtml(user.website)}</a>
            </div>
          ` : ''}
        </div>

        <!-- Action Buttons Row (Edit profile | View archive like Instagram) -->
        <div class="iph-action-buttons">
          ${isMe ? `
            <button type="button" class="iph-btn-secondary" onclick="ProfileManager.openEditProfile()">Edit profile</button>
            <button type="button" class="iph-btn-secondary" onclick="ProfileManager.openArchiveModal()">View archive</button>
          ` : `
            ${isFollowingTarget ? `
              <button type="button" class="iph-btn-primary following" id="iph-btn-follow" onclick="ProfileManager.openUnfollowSheet('${_escapeHtml(user.id || user.username)}')">
                Following ▾
              </button>
            ` : (isRequested ? `
              <button type="button" class="iph-btn-primary requested" id="iph-btn-follow" onclick="ProfileManager.cancelFollowRequest('${_escapeHtml(user.id || user.username)}')">
                Requested
              </button>
            ` : `
              <button type="button" class="iph-btn-primary" id="iph-btn-follow" onclick="ProfileManager.toggleFollow('${_escapeHtml(user.id || user.username)}')">
                ${_isFollowing(user, me) ? 'Follow Back' : 'Follow'}
              </button>
            `)}
            <button type="button" class="iph-btn-secondary" onclick="ProfileManager.messageUser('${user.id}')">Message</button>
            <button type="button" class="iph-btn-icon" onclick="ProfileManager.shareProfile()" title="Share profile">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>
            </button>
          `}
        </div>
      `;
    }

    // 3. Highlights Row
    _renderHighlights(user, isMe, !skipRemoteSync);

    // 4. Content Grid (3-Col Posts / Reels or Private Lock)
    _renderContentGrid(user, isLockedPrivate);
  }

  // ── Render Story Highlights ──
  async function _syncUserHighlights(user) {
    if (!user) return;
    const key = _normalizeUserKey(user) || user.id;
    if (!key) return;
    try {
      const resp = await fetch('/api/users/highlights?user=' + encodeURIComponent(key));
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && data.success && Array.isArray(data.highlights)) {
        const me = _getCurrentUser();
        const isMeNow = Boolean(user.id === me.id || _normalizeUserKey(user) === _normalizeUserKey(me));
        const uid = user.id || key;
        const localList = _getUserHighlights(uid, user.username);
        const serverList = data.highlights.filter(h => h && !(String(h.id || '').startsWith('hl_starters_') && (!h.stories || h.stories.length === 0)));
        if (serverList.length > 0) {
          const merged = [...localList];
          serverList.forEach(sh => {
            if (!merged.some(lh => lh.id === sh.id)) merged.push(sh);
          });
          try { localStorage.setItem('buddy_highlights_' + uid, JSON.stringify(merged)); } catch (e) {}
          _highlightsMemoryCache[uid] = merged;
          if (currentViewedUserData && (_normalizeUserKey(currentViewedUserData) === _normalizeUserKey(user) || currentViewedUserData.id === user.id)) {
            _renderHighlights(user, isMeNow, false);
          }
        } else if (isMeNow && localList.length > 0) {
          _saveUserHighlights(uid, localList);
        }
      }
    } catch (e) { }
  }

  function _renderHighlights(user, isMe, shouldSync = true) {
    const rail = document.getElementById('insta-highlights-rail');
    if (!rail) return;

    const me = _getCurrentUser();
    const isFollowingTarget = _isFollowing(me, user);
    const isAcceptedFollower = isFollowingTarget || isMe;
    const isLockedPrivate = Boolean(user.is_private && !isAcceptedFollower);

    if (isLockedPrivate) {
      rail.style.display = 'none';
      return;
    }

    if (shouldSync) {
      _syncUserHighlights(user);
    }

    const highlights = _getUserHighlights(user.id, user.username);
    if (!isMe && highlights.length === 0) {
      rail.style.display = 'none';
      return;
    }

    rail.style.display = 'flex';

    const _renderHlCircleCover = (h) => {
      const first = Array.isArray(h.stories) && h.stories[0] ? h.stories[0] : null;
      const cov = (h.cover && h.cover !== '✨') ? h.cover : (first && first.media_url ? first.media_url : '');
      if (cov && (cov.startsWith('data:video/') || /\.(mp4|webm|mov)(\?|$)/i.test(cov))) {
        return `<video src="${cov}" muted playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover;"></video>`;
      }
      if (cov && (cov.startsWith('http') || cov.startsWith('data:'))) {
        return `<img src="${cov}" alt="${_escapeHtml(h.title)}" />`;
      }
      if (first && first.type === 'text' && first.text_content) {
        const bg = first.bg_gradient || 'linear-gradient(135deg,#f43f5e,#f59e0b)';
        return `<div style="width:100%;height:100%;background:${bg};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#fff;padding:6px;text-align:center;line-height:1.15;overflow:hidden;">${_escapeHtml(first.text_content.slice(0, 22))}</div>`;
      }
      return `<span style="font-size:22px;">${h.cover || '✨'}</span>`;
    };

    rail.innerHTML = `
      ${isMe ? `
        <div class="iph-highlight-item" onclick="ProfileManager.openCreateHighlightModal()" title="New Highlight">
          <div class="iph-highlight-circle new">
            <span>+</span>
          </div>
          <span class="iph-highlight-title">New</span>
        </div>
      ` : ''}
      ${highlights.map(h => `
        <div class="iph-highlight-item" onclick="ProfileManager.viewHighlight('${h.id}')" title="${_escapeHtml(h.title)}">
          <div class="iph-highlight-circle">
            ${_renderHlCircleCover(h)}
          </div>
          <span class="iph-highlight-title">${_escapeHtml(h.title)}</span>
        </div>
      `).join('')}
    `;
  }

  // ── Render 3-Column Content Grid or Private Account Lock Screen ──
  function _renderContentGrid(user, isLockedPrivate) {
    const grid = document.getElementById('insta-grid-container');
    if (!grid) return;

    if (isLockedPrivate) {
      grid.innerHTML = `
        <div class="insta-private-locked-box">
          <div class="ipl-circle-icon">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
          </div>
          <div class="ipl-title">This Account is Private</div>
          <div class="ipl-desc">Follow this account to see their photos, reels, and stories.</div>
          <button type="button" class="btn-primary ipl-btn ${isRequested ? 'requested' : ''}" onclick="${isRequested ? `ProfileManager.cancelFollowRequest('${user.id}')` : `ProfileManager.toggleFollow('${user.id}')`}">
            ${isRequested ? 'Requested' : 'Follow'}
          </button>
        </div>
      `;
      return;
    }

    const me = _getCurrentUser();
    const cleanTargetUname = (user.username || '').replace(/^@/, '').toLowerCase();
    const cleanMeUname = (me.username || '').replace(/^@/, '').toLowerCase();
    const isMe = Boolean(user.id === me.id || (cleanTargetUname && cleanTargetUname === cleanMeUname));

    if (activeTab === 'posts') {
      const posts = _getPosts(user.id, user.username).filter(p => p.post_kind === 'post' || (!p.post_kind && !p.is_reel && p.media_type !== 'video' && p.aspect_ratio !== '9 / 16'));
      if (posts.length === 0) {
        if (isMe) {
          grid.innerHTML = `
            <div class="insta-empty-grid">
              <div class="ipl-circle-icon" style="width:68px; height:68px; margin-bottom:8px;">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                  <circle cx="12" cy="13" r="4"></circle>
                </svg>
              </div>
              <div style="font-size:19px; font-weight:800; margin-top:8px;">Share Photos and Videos</div>
              <div style="font-size:13px; color:rgba(255,255,255,0.7); margin-top:6px; max-width:280px; line-height:1.45;">
                When you share photos and videos, they will appear on your profile for your buddies to see.
              </div>
              <button type="button" class="btn-primary" style="margin-top:16px; padding:9px 24px; border-radius:8px; font-size:13.5px; font-weight:700;" onclick="ProfileManager.openCreatePost()">
                Share your first photo or video
              </button>
            </div>
          `;
        } else {
          grid.innerHTML = `
            <div class="insta-empty-grid">
              <div class="ipl-circle-icon" style="width:68px; height:68px; margin-bottom:8px;">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                  <circle cx="12" cy="13" r="4"></circle>
                </svg>
              </div>
              <div style="font-size:19px; font-weight:800; margin-top:8px;">No Posts Yet</div>
              <div style="font-size:13px; color:rgba(255,255,255,0.7); margin-top:6px; max-width:260px;">
                When @${_escapeHtml(user.username)} shares photos or videos, you will see them here.
              </div>
            </div>
          `;
        }
        return;
      }

      grid.innerHTML = `
        <div class="insta-posts-3col">
          ${posts.map(post => `
            <div class="insta-grid-cell" onclick="ProfileManager.openPostDetail('${post.id}')">
              ${post.media_type === 'video' ? `
                <video src="${post.media_url}" preload="metadata" muted playsinline style="filter:${post.filter || 'none'};"></video>
                <span class="ig-cell-badge">▶</span>
              ` : `
                <img src="${post.media_url}" alt="Post" loading="lazy" style="filter:${post.filter || 'none'};" />
              `}
              <div class="ig-cell-overlay">
                <span>❤️ ${post.likes_count || 0}</span>
                <span>💬 ${(post.comments || []).length}</span>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else if (activeTab === 'reels') {
      // Reels: pull all Reel posts / videos for this user
      const userVideoPosts = _getPosts(user.id, user.username).filter(p => p.post_kind === 'reel' || (!p.post_kind && (p.media_type === 'video' || p.is_reel || p.aspect_ratio === '9 / 16')));

      if (userVideoPosts.length === 0) {
        grid.innerHTML = `
          <div class="insta-empty-grid">
            <span style="font-size:42px;">🎬</span>
            <div style="font-size:18px; font-weight:800; margin-top:8px;">No Reels Yet</div>
            <div style="font-size:13px; color:rgba(255,255,255,0.7); margin-top:4px;">
              ${isMe ? 'Upload your first vertical reel video using the + button.' : 'Captured video moments will appear here.'}
            </div>
            ${isMe ? `
              <button type="button" class="btn-primary" style="margin-top:14px; padding:8px 20px; border-radius:8px; font-size:13px; font-weight:700;" onclick="ProfileManager.openCreatePost()">
                Create a Reel 🎬
              </button>
            ` : ''}
          </div>
        `;
        return;
      }

      grid.innerHTML = `
        <div class="insta-reels-3col">
          ${userVideoPosts.map(tape => `
            <div class="insta-reel-cell" onclick="ProfileManager.openPostDetail('${tape.id}')">
              <video src="${tape.media_url}" preload="metadata" muted playsinline></video>
              <div class="ig-reel-overlay">
                <span class="ig-reel-views">▶ ${tape.likes_count || 1}</span>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else if (activeTab === 'saved') {
      const me = _getCurrentUser();
      let savedIds = [];
      let savedData = [];
      try { savedIds = JSON.parse(localStorage.getItem('buddy_saved_posts_' + me.id) || '[]'); } catch (e) { }
      try { savedData = JSON.parse(localStorage.getItem('buddy_saved_posts_data_' + me.id) || '[]'); } catch (e) { }
      const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
      const byId = new Map();
      allPosts.forEach(p => { if (p && p.id) byId.set(p.id, p); });
      savedData.forEach(p => { if (p && p.id && !byId.has(p.id)) byId.set(p.id, p); });
      const savedPosts = savedIds.map(id => byId.get(id)).filter(Boolean);

      if (savedPosts.length === 0) {
        grid.innerHTML = `
          <div class="insta-empty-grid">
            <span style="font-size:42px;">🔖</span>
            <div style="font-size:18px; font-weight:800; margin-top:8px;">Save</div>
            <div style="font-size:13px; color:rgba(255,255,255,0.7); margin-top:4px; max-width:260px;">Save photos and videos that you want to see again. Only you can see what you've saved.</div>
          </div>
        `;
        return;
      }

      grid.innerHTML = `
        <div class="insta-posts-3col">
          ${savedPosts.map(post => `
            <div class="insta-grid-cell" onclick="ProfileManager.openPostDetail('${post.id}')">
              ${post.media_type === 'video' ? `
                <video src="${post.media_url}" preload="metadata" muted playsinline style="filter:${post.filter || 'none'};"></video>
                <span class="ig-cell-badge">▶</span>
              ` : `
                <img src="${post.media_url}" alt="Saved Post" loading="lazy" style="filter:${post.filter || 'none'};" />
              `}
              <div class="ig-cell-overlay">
                <span>❤️ ${post.likes_count || 0}</span>
                <span>💬 ${(post.comments || []).length}</span>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      // Tagged: find any posts where @username is mentioned in post.tags
      const cleanUname = (user.username || '').replace(/^@/, '').toLowerCase().trim();
      const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
      const taggedPosts = cleanUname
        ? allPosts.filter(p => p && p.tags && p.tags.toLowerCase().includes(cleanUname))
        : [];

      if (taggedPosts.length === 0) {
        grid.innerHTML = `
          <div class="insta-empty-grid">
            <span style="font-size:42px;">🏷️</span>
            <div style="font-size:18px; font-weight:800; margin-top:8px;">Photos & Videos of You</div>
            <div style="font-size:13px; color:rgba(255,255,255,0.7); margin-top:4px;">When buddies tag you in photos and videos, they'll show up here.</div>
          </div>
        `;
        return;
      }

      grid.innerHTML = `
        <div class="insta-posts-3col">
          ${taggedPosts.map(post => `
            <div class="insta-grid-cell" onclick="ProfileManager.openPostDetail('${post.id}')">
              ${post.media_type === 'video' ? `
                <video src="${post.media_url}" preload="metadata" muted playsinline style="filter:${post.filter || 'none'};"></video>
                <span class="ig-cell-badge">▶</span>
              ` : `
                <img src="${post.media_url}" alt="Tagged Post" loading="lazy" style="filter:${post.filter || 'none'};" />
              `}
              <div class="ig-cell-overlay">
                <span>❤️ ${post.likes_count || 0}</span>
                <span>💬 ${(post.comments || []).length}</span>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }
  }

  // ── Switch Active Tab ──
  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.insta-tab').forEach(b => b.classList.remove('active'));
    const btn = document.getElementById('iptab-' + tab);
    if (btn) btn.classList.add('active');

    const me = _getCurrentUser();
    const user = currentViewedUserData || (currentViewedUserId === me.id ? me : { id: currentViewedUserId });
    const cleanTargetUname = (user.username || '').replace(/^@/, '').toLowerCase();
    const cleanMeUname = (me.username || '').replace(/^@/, '').toLowerCase();
    const isMe = Boolean(user.id === me.id || (cleanTargetUname && cleanTargetUname === cleanMeUname));
    const isAcceptedFollower = isMe || _isFollowing(me, user);
    const isLocked = Boolean(user.is_private && !isAcceptedFollower);
    _renderContentGrid(user, isLocked);
  }

  // ── Instagram Follow / Unfollow System ──
  let currentSocialModalUserKey = null;
  let currentSocialModalTab = 'followers';
  let currentSocialSearchTerm = '';
  let pendingUnfollowTarget = null;
  let pendingUnfollowButtonEl = null;
  let pendingRemoveFollowerTarget = null;

  function _resolveTargetUser(targetUserOrKey) {
    if (!targetUserOrKey) return currentViewedUserData || null;
    if (typeof targetUserOrKey === 'object' && targetUserOrKey !== null) {
      return targetUserOrKey;
    }
    if (typeof targetUserOrKey === 'string') {
      const trimmed = targetUserOrKey.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && (parsed.id || parsed.username)) return parsed;
        } catch (e) { }
      }
    }
    const key = _normalizeUserKey(targetUserOrKey);
    const rawKey = String(targetUserOrKey).replace(/^@/, '').trim();
    // 1. Check currentViewedUserData if matching key
    if (currentViewedUserData && (_normalizeUserKey(currentViewedUserData) === key || currentViewedUserData.id === rawKey)) {
      return currentViewedUserData;
    }
    // 2. Search social graph by normalized key OR direct id match
    const graph = _getSocialGraph();
    for (const list of Object.values(graph.following || {})) {
      const found = list.find(u => _normalizeUserKey(u) === key || u.id === rawKey);
      if (found) return found;
    }
    for (const list of Object.values(graph.followers || {})) {
      const found = list.find(u => _normalizeUserKey(u) === key || u.id === rawKey);
      if (found) return found;
    }
    return {
      id: key,
      username: key,
      name: key,
      avatar: '',
      avatar_color: '#6366F1'
    };
  }

  async function toggleFollow(targetUserOrKey, btnEl = null) {
    const me = _getCurrentUser();
    const meKey = _normalizeUserKey(me);
    const targetUser = _resolveTargetUser(targetUserOrKey);
    if (!targetUser) return;
    const targetKey = _normalizeUserKey(targetUser);
    if (!targetKey || meKey === targetKey) return;

    const graph = _getSocialGraph();
    graph.following[meKey] = graph.following[meKey] || [];
    graph.followers[targetKey] = graph.followers[targetKey] || [];

    const meClean = {
      id: me.id,
      name: me.name || meKey,
      username: (me.username || meKey).replace(/^@/, ''),
      avatar: me.avatar || '',
      avatar_color: me.avatar_color || '#F43F5E',
      is_verified: !!me.is_verified,
      followed_at: Date.now()
    };

    const targetClean = {
      id: targetUser.id || targetKey,
      name: targetUser.name || targetKey,
      username: (targetUser.username || targetKey).replace(/^@/, ''),
      avatar: targetUser.avatar || '',
      avatar_color: targetUser.avatar_color || '#6366F1',
      is_verified: !!targetUser.is_verified,
      followed_at: Date.now()
    };

    // Verify latest privacy status from server if not explicitly known on targetUser
    if (targetUser.is_private === undefined || targetUser.is_private === null) {
      try {
        const sResp = await fetch('/api/users/search?q=' + encodeURIComponent(targetKey));
        if (sResp.ok) {
          const sData = await sResp.json();
          if (sData && Array.isArray(sData.users)) {
            const matched = sData.users.find(u => _normalizeUserKey(u) === targetKey || (targetUser.id && u.id === targetUser.id));
            if (matched && matched.is_private !== undefined) {
              targetUser.is_private = Boolean(matched.is_private);
              if (currentViewedUserData && _normalizeUserKey(currentViewedUserData) === targetKey) {
                currentViewedUserData.is_private = targetUser.is_private;
              }
            }
          }
        }
      } catch (e) { }
    }

    // If already requested, cancel request instead of following
    if (_isFollowRequested(me.id, targetClean.id)) {
      cancelFollowRequest(targetClean.id || targetKey);
      return;
    }

    // Instagram Private Account: Create follow request instead of immediate follow
    if (targetUser.is_private && !graph.following[meKey]?.some(u => _isUserMatch(u, targetClean))) {
      _createFollowRequest(meClean, targetClean);
      if (window.showToast) window.showToast(`📩 Follow request sent to @${targetClean.username}`);
      if (btnEl) {
        btnEl.className = 'isl-btn-action isl-btn-following requested';
        btnEl.textContent = 'Requested';
      }
      _renderProfileView(currentViewedUserData || me);
      return;
    }

    // Public follow logic
    _lastSocialMutationAt[meKey] = Date.now();
    _lastSocialMutationAt[targetKey] = Date.now();
    if (!graph.following[meKey].some(u => _isUserMatch(u, targetClean))) {
      graph.following[meKey].unshift(targetClean);
    }
    if (!graph.followers[targetKey].some(u => _isUserMatch(u, meClean))) {
      graph.followers[targetKey].unshift(meClean);
    }
    _saveSocialGraph(graph);

    // Also update me.following in user_profile & buddy_user
    if (me) {
      if (!Array.isArray(me.following)) me.following = [];
      if (!me.following.some(u => _isUserMatch(u, targetClean))) {
        me.following.unshift(targetClean);
      }
      try {
        localStorage.setItem('user_profile', JSON.stringify(me));
        localStorage.setItem('buddy_user', JSON.stringify(me));
        const sess = JSON.parse(localStorage.getItem('buddy-session') || '{}');
        if (sess && sess.user) {
          sess.user.following = me.following;
          localStorage.setItem('buddy-session', JSON.stringify(sess));
        }
      } catch (e) {}
    }

    // Instantly update UI DOM counters & profile follow button immediately (0ms optimistic update)
    _updateDomSocialStats(meKey);
    _updateDomSocialStats(targetKey);
    if (currentViewedUserData && _normalizeUserKey(currentViewedUserData) === targetKey) {
      const hdrBtn = document.getElementById('iph-btn-follow');
      if (hdrBtn) {
        hdrBtn.className = 'iph-btn-primary following';
        hdrBtn.textContent = 'Following ▾';
        hdrBtn.onclick = () => openUnfollowSheet(targetClean);
      }
    }

    if (btnEl) {
      btnEl.className = 'isl-btn-action isl-btn-following';
      btnEl.textContent = 'Following';
      btnEl.onclick = (e) => {
        e.stopPropagation();
        openUnfollowSheet(targetClean, btnEl);
      };
    }

    if (currentSocialModalUserKey) {
      _renderSocialListRowsOnly();
    }

    if (window.showToast) window.showToast(`✅ Following @${targetClean.username}`);

    try {
      const fResp = await fetch('/api/users/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ followerUser: meClean, targetUser: targetClean, action: 'follow' })
      });
      if (fResp.ok) {
        const fData = await fResp.json();
        if (fData && fData.success) {
          const latestGraph = _getSocialGraph();
          if (Array.isArray(fData.targetFollowers)) latestGraph.followers[targetKey] = fData.targetFollowers;
          if (Array.isArray(fData.followerFollowing)) latestGraph.following[meKey] = fData.followerFollowing;
          _saveSocialGraph(latestGraph);
          _updateDomSocialStats(meKey);
          _updateDomSocialStats(targetKey);
        }
      }
    } catch (e) { }

    if (window.BuddySupabase && typeof window.BuddySupabase.broadcastFollowEvent === 'function') {
      window.BuddySupabase.broadcastFollowEvent({
        action: 'follow',
        followerKey: meKey,
        targetKey: targetKey,
        followerUser: meClean,
        targetUser: targetClean
      });
    }

    _renderProfileView(currentViewedUserData || me, true);
    if (currentSocialModalUserKey) {
      _renderSocialListRowsOnly();
    }
  }

        // ── Instagram Unfollow Action Sheet ──
        function openUnfollowSheet(targetUserOrKey, btnEl = null) {
          const targetUser = _resolveTargetUser(targetUserOrKey);
          if (!targetUser) return;
          pendingUnfollowTarget = targetUser;
          pendingUnfollowButtonEl = btnEl;

          const overlay = document.getElementById('insta-unfollow-overlay');
          const avatarEl = document.getElementById('ius-avatar');
          const usernameEl = document.getElementById('ius-username');
          if (!overlay) return;

          const uname = (targetUser.username || targetUser.name || 'user').replace(/^@/, '');
          if (usernameEl) usernameEl.textContent = `@${uname}`;

          if (avatarEl) {
            avatarEl.style.backgroundColor = targetUser.avatar_color || '#6366F1';
            if (targetUser.avatar) {
              avatarEl.innerHTML = `<img src="${targetUser.avatar}" alt="${_escapeHtml(uname)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
            } else {
              avatarEl.textContent = (uname || 'U').charAt(0).toUpperCase();
            }
          }

          overlay.classList.remove('hidden');
        }

        function closeUnfollowSheet() {
          const overlay = document.getElementById('insta-unfollow-overlay');
          if (overlay) overlay.classList.add('hidden');
          pendingUnfollowTarget = null;
          pendingUnfollowButtonEl = null;
        }

        async function executeUnfollow() {
          if (!pendingUnfollowTarget) return;
          const targetUser = pendingUnfollowTarget;
          const btnEl = pendingUnfollowButtonEl;
          closeUnfollowSheet();

          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const targetKey = _normalizeUserKey(targetUser);
          const uname = (targetUser.username || targetUser.name || targetKey).replace(/^@/, '');

          // 1. Immediately update local social graph
          _lastSocialMutationAt[meKey] = Date.now();
          _lastSocialMutationAt[targetKey] = Date.now();
          const graph = _getSocialGraph();
          graph.following[meKey] = (graph.following[meKey] || []).filter(u => !_isUserMatch(u, targetUser));
          graph.followers[targetKey] = (graph.followers[targetKey] || []).filter(u => !_isUserMatch(u, me));
          _saveSocialGraph(graph);

          // 2. Also sync me.following inside user_profile and buddy_user storage
          if (me) {
            if (Array.isArray(me.following)) {
              me.following = me.following.filter(u => !_isUserMatch(u, targetUser));
            }
            try {
              localStorage.setItem('user_profile', JSON.stringify(me));
              localStorage.setItem('buddy_user', JSON.stringify(me));
              const sess = JSON.parse(localStorage.getItem('buddy-session') || '{}');
              if (sess && sess.user) {
                sess.user.following = me.following;
                localStorage.setItem('buddy-session', JSON.stringify(sess));
              }
            } catch (e) {}
          }

          // 3. Instantly update UI DOM counters & rows
          _updateDomSocialStats(meKey);
          _updateDomSocialStats(targetKey);

          if (btnEl) {
            btnEl.className = 'isl-btn-action isl-btn-follow';
            const doesTargetFollowMe = _isFollowing(targetUser, me);
            btnEl.textContent = doesTargetFollowMe ? 'Follow Back' : 'Follow';
            btnEl.onclick = (e) => {
              e.stopPropagation();
              toggleFollow(targetUser, btnEl);
            };
          }

          if (currentSocialModalUserKey) {
            _renderSocialListRowsOnly();
          }

          if (window.showToast) window.showToast(`Unfollowed @${uname}`);

          // 4. Sync with server (awaited so server commits changes)
          try {
            await fetch('/api/users/follow', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ followerUser: me, targetUser: targetUser, action: 'unfollow' })
            });
          } catch (e) { }

          if (window.BuddySupabase && typeof window.BuddySupabase.broadcastFollowEvent === 'function') {
            window.BuddySupabase.broadcastFollowEvent({
              action: 'unfollow',
              followerKey: meKey,
              targetKey: targetKey,
              followerUser: me,
              targetUser: targetUser
            });
          }

          // 5. Update profile view (skip immediate remote sync so unfollow stays crisp)
          if (currentViewedUserData) {
            _renderProfileView(currentViewedUserData, true);
          } else {
            _renderProfileView(me, true);
          }

          if (currentSocialModalUserKey) {
            _renderSocialListRowsOnly();
          }
        }

        // Alias for backward-compat
        function confirmUnfollow(targetUserKey) {
          openUnfollowSheet(targetUserKey);
        }

        // ── Instagram Remove Follower Sheet ──
        function openRemoveFollowerSheet(targetUserOrKey) {
          const targetUser = _resolveTargetUser(targetUserOrKey);
          if (!targetUser) return;
          pendingRemoveFollowerTarget = targetUser;

          const overlay = document.getElementById('insta-remove-follower-overlay');
          const avatarEl = document.getElementById('ius-remove-avatar');
          const descEl = document.getElementById('ius-remove-desc');
          if (!overlay) return;

          const uname = (targetUser.username || targetUser.name || 'user').replace(/^@/, '');
          if (descEl) {
            descEl.textContent = `Instagram won't tell @${uname} that they were removed from your followers.`;
          }

          if (avatarEl) {
            avatarEl.style.backgroundColor = targetUser.avatar_color || '#6366F1';
            if (targetUser.avatar) {
              avatarEl.innerHTML = `<img src="${targetUser.avatar}" alt="${_escapeHtml(uname)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
            } else {
              avatarEl.textContent = (uname || 'U').charAt(0).toUpperCase();
            }
          }

          overlay.classList.remove('hidden');
        }

        function closeRemoveFollowerSheet() {
          const overlay = document.getElementById('insta-remove-follower-overlay');
          if (overlay) overlay.classList.add('hidden');
          pendingRemoveFollowerTarget = null;
        }

        async function executeRemoveFollower() {
          if (!pendingRemoveFollowerTarget) return;
          const targetUser = pendingRemoveFollowerTarget;
          closeRemoveFollowerSheet();

          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const fKey = _normalizeUserKey(targetUser);
          const uname = (targetUser.username || targetUser.name || fKey).replace(/^@/, '');

          const graph = _getSocialGraph();
          graph.followers[meKey] = (graph.followers[meKey] || []).filter(u => _normalizeUserKey(u) !== fKey);
          graph.following[fKey] = (graph.following[fKey] || []).filter(u => _normalizeUserKey(u) !== meKey);
          graph.followers[meKey] = (graph.followers[meKey] || []).filter(u => !_isUserMatch(u, targetUser));
          graph.following[fKey] = (graph.following[fKey] || []).filter(u => !_isUserMatch(u, me));
          _saveSocialGraph(graph);

          fetch('/api/users/follow', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              followerUser: { id: meKey, username: meKey },
              targetUser: { id: fKey, username: fKey },
              action: 'remove_follower'
            })
          }).catch(() => { });

          if (window.BuddySupabase && typeof window.BuddySupabase.broadcastFollowEvent === 'function') {
            window.BuddySupabase.broadcastFollowEvent({
              action: 'remove_follower',
              followerKey: meKey,
              targetKey: fKey,
              followerUser: { id: meKey, username: meKey },
              targetUser: { id: fKey, username: fKey }
            });
          }
          _updateDomSocialStats(meKey);
          _updateDomSocialStats(fKey);

          if (window.showToast) window.showToast(`Removed @${uname}`);
          _renderProfileView(me);
          if (currentSocialModalUserKey) {
            _renderSocialListRowsOnly();
          }

          if (window.showToast) window.showToast(`Removed @${uname}`);

          try {
            await fetch('/api/users/follow', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                followerUser: { id: meKey, username: meKey },
                targetUser: { id: fKey, username: fKey },
                action: 'remove_follower'
              })
            });
          } catch (e) { }

          _renderProfileView(me);
        }

        // Alias for backward-compat
        function removeFollower(followerUserKey) {
          openRemoveFollowerSheet(followerUserKey);
        }

        // ── Instagram Followers / Following Modal ──
        function openFollowersModal(userKey) {
          const me = _getCurrentUser();
          currentSocialModalUserKey = _normalizeUserKey(userKey || currentViewedUserData || me);
          currentSocialModalTab = 'followers';
          currentSocialSearchTerm = '';
          const overlay = document.getElementById('insta-social-list-overlay');
          if (overlay) overlay.classList.remove('hidden');
          _renderSocialListModalContent();
        }

        function openFollowingModal(userKey) {
          const me = _getCurrentUser();
          currentSocialModalUserKey = _normalizeUserKey(userKey || currentViewedUserData || me);
          currentSocialModalTab = 'following';
          currentSocialSearchTerm = '';
          const overlay = document.getElementById('insta-social-list-overlay');
          if (overlay) overlay.classList.remove('hidden');
          _renderSocialListModalContent();
        }

        function closeSocialListModal() {
          const overlay = document.getElementById('insta-social-list-overlay');
          if (overlay) overlay.classList.add('hidden');
          currentSocialModalUserKey = null;
          const me = _getCurrentUser();
          _renderProfileView(currentViewedUserData || me);
        }

        function switchSocialTab(tab) {
          currentSocialModalTab = tab;
          currentSocialSearchTerm = '';
          _renderSocialListModalContent();
        }

        function filterSocialList(query) {
          currentSocialSearchTerm = (query || '').toLowerCase().trim();
          _renderSocialListRowsOnly();
        }

        function _renderSocialListModalContent() {
          const container = document.getElementById('insta-social-list-content');
          if (!container) return;

          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const targetKey = currentSocialModalUserKey || meKey;
          const isTargetMe = targetKey === meKey;

          const graph = _getSocialGraph();
          const followers = graph.followers[targetKey] || [];
          const following = graph.following[targetKey] || [];

          const activeList = currentSocialModalTab === 'followers' ? followers : following;

          container.innerHTML = `
      <div class="isl-header">
        <button type="button" class="isl-close-btn" onclick="ProfileManager.closeSocialListModal()" title="Back">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div class="isl-title">@${_escapeHtml(targetKey)}</div>
        <div style="width: 24px;"></div>
      </div>

      <div class="isl-tabs-row">
        <button type="button" class="isl-tab ${currentSocialModalTab === 'followers' ? 'active' : ''}" onclick="ProfileManager.switchSocialTab('followers')">
          ${followers.length} Followers
        </button>
        <button type="button" class="isl-tab ${currentSocialModalTab === 'following' ? 'active' : ''}" onclick="ProfileManager.switchSocialTab('following')">
          ${following.length} Following
        </button>
      </div>

      <div class="isl-search-wrap">
        <input type="text" class="isl-search-input" placeholder="Search ${currentSocialModalTab}..." oninput="ProfileManager.filterSocialList(this.value)" value="${_escapeHtml(currentSocialSearchTerm)}" />
      </div>

      <div class="isl-list-body" id="isl-rows-container">
        <!-- Rendered by _renderSocialListRowsOnly -->
      </div>
    `;

          _renderSocialListRowsOnly();
        }

        function _renderSocialListRowsOnly() {
          const rowsContainer = document.getElementById('isl-rows-container');
          if (!rowsContainer) return;

          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const targetKey = currentSocialModalUserKey || meKey;
          const isTargetMe = targetKey === meKey;

          const graph = _getSocialGraph();
          const followers = graph.followers[targetKey] || [];
          const following = graph.following[targetKey] || [];
          const rawList = currentSocialModalTab === 'followers' ? followers : following;

          // Update Tab Counters in Modal Header
          const tabBtns = document.querySelectorAll('.isl-tab');
          if (tabBtns && tabBtns.length >= 2) {
            tabBtns[0].textContent = `${followers.length} Followers`;
            tabBtns[1].textContent = `${following.length} Following`;
          }

          let list = rawList;
          if (currentSocialSearchTerm) {
            list = rawList.filter(u => {
              const uname = (u.username || '').toLowerCase();
              const name = (u.name || '').toLowerCase();
              return uname.includes(currentSocialSearchTerm) || name.includes(currentSocialSearchTerm);
            });
          }

          if (list.length === 0) {
            rowsContainer.innerHTML = `
        <div class="isl-empty-box">
          <div class="isl-empty-icon">${currentSocialModalTab === 'followers' ? '👥' : '✨'}</div>
          <div style="font-size:16px;font-weight:700;color:#fff;">No ${currentSocialModalTab} yet</div>
          <div style="font-size:13px;color:#8E8E93;">${currentSocialSearchTerm ? 'No users matching your search.' : `When people follow @${targetKey}, they'll show up here.`}</div>
        </div>
      `;
            return;
          }

          rowsContainer.innerHTML = list.map(u => {
            const uKey = _normalizeUserKey(u);
            const isThisUserMe = uKey === meKey;
            const amIFollowingThisUser = _isFollowing(me, u);
            const initial = (u.name || u.username || 'U').charAt(0).toUpperCase();

            let actionBtnHtml = '';
            // Use a safe key (id or username) — _resolveTargetUser can look up the full object
            const safeKey = _escapeHtml(u.id || u.username || uKey);
            if (isTargetMe) {
              if (currentSocialModalTab === 'followers') {
                actionBtnHtml = `<button type="button" class="isl-btn-action isl-btn-remove" onclick="ProfileManager.openRemoveFollowerSheet('${safeKey}')">Remove</button>`;
              } else {
                actionBtnHtml = `<button type="button" class="isl-btn-action isl-btn-following" onclick="ProfileManager.openUnfollowSheet('${safeKey}', this)">Following</button>`;
              }
            } else {
              if (isThisUserMe) {
                actionBtnHtml = `<span style="font-size:12.5px;color:#8E8E93;padding:6px 12px;font-weight:600;">You</span>`;
              } else if (amIFollowingThisUser) {
                actionBtnHtml = `<button type="button" class="isl-btn-action isl-btn-following" onclick="ProfileManager.openUnfollowSheet('${safeKey}', this)">Following</button>`;
              } else {
                const targetFollowsMe = _isFollowing(u, me);
                const followLabel = targetFollowsMe ? 'Follow Back' : 'Follow';
                actionBtnHtml = `<button type="button" class="isl-btn-action isl-btn-follow" onclick="ProfileManager.toggleFollow('${safeKey}', this)">${followLabel}</button>`;
              }
            }

            return `
        <div class="isl-user-row">
          <div class="isl-user-left" onclick="ProfileManager.openUserProfile('${u.id}', ${JSON.stringify(u).replace(/"/g, '&quot;')}); ProfileManager.closeSocialListModal();">
            <div class="isl-avatar" style="background:${u.avatar_color || '#6366F1'};">
              ${u.avatar ? `<img src="${u.avatar}" alt="${_escapeHtml(u.name || u.username)}" />` : initial}
            </div>
            <div class="isl-user-info">
              <span class="isl-uname">
                ${_escapeHtml(u.username || u.name)}
                ${u.is_verified ? '<span class="verified-badge-pill" style="display:inline-flex;margin-left:3px;vertical-align:middle;"><svg width="13" height="13" viewBox="0 0 24 24" fill="#0095F6"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg></span>' : ''}
              </span>
              <span class="isl-fullname">${_escapeHtml(u.name || u.username)}</span>
            </div>
          </div>
          <div class="isl-user-right">
            ${actionBtnHtml}
          </div>
        </div>
      `;
          }).join('');
        }

        // ── Smooth Scroll to Posts Section ──
        function scrollToPosts() {
          const tabs = document.querySelector('.insta-tabs-bar');
          if (tabs) {
            tabs.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }

        // ── Message User directly from Profile ──
        function messageUser(userId) {
          closeProfile();
          if (window.ChatManager && typeof window.ChatManager.selectConversation === 'function') {
            window.ChatManager.selectConversation(userId);
          }
        }

        // ── Share Profile URL ──
        function shareProfile() {
          const me = _getCurrentUser();
          const user = currentViewedUserData || me;
          const url = `${window.location.origin}/?user=${user.username || user.id}`;

          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(() => {
              if (window.showToast) window.showToast(`📋 Profile link copied: @${user.username}`);
            });
          } else {
            if (window.showToast) window.showToast(`📋 Link: ${url}`);
          }
        }

        // ── Edit Profile Modal ──
        function openEditProfile() {
          const me = _getCurrentUser();
          const overlay = document.getElementById('insta-edit-profile-overlay');
          const container = document.getElementById('insta-edit-profile-content');
          if (!overlay || !container) return;

          container.innerHTML = `
      <div class="iep-head">
        <button type="button" class="iep-btn-cancel" onclick="document.getElementById('insta-edit-profile-overlay').classList.add('hidden')">Cancel</button>
        <div class="iep-title">Edit profile</div>
        <button type="button" class="iep-btn-done" onclick="ProfileManager.saveEditedProfile()">Done</button>
      </div>

      <div class="iep-body">
        <!-- Avatar Change Section -->
        <div class="iep-avatar-section">
          <div class="iep-big-avatar" style="background:${me.avatar_color || '#f43f5e'};">
            ${me.avatar ? `<img src="${me.avatar}" style="width:100%; height:100%; object-fit:cover; border-radius:50%;" />` : (me.name || 'U').charAt(0).toUpperCase()}
          </div>
          <button type="button" class="iep-btn-change-photo" onclick="document.getElementById('iep-avatar-file-input').click()">
            Edit picture
          </button>
          <input type="file" id="iep-avatar-file-input" accept="image/*" style="display:none;" onchange="ProfileManager.handleAvatarUpload(this)" />
        </div>

        <!-- Form Fields -->
        <div class="iep-field-group">
          <label>Name</label>
          <input type="text" id="iep-input-name" value="${_escapeHtml(me.name)}" placeholder="Your full name" />
        </div>

        <div class="iep-field-group">
          <label>Username</label>
          <input type="text" id="iep-input-username" value="${_escapeHtml(me.username)}" placeholder="username" />
        </div>

        <div class="iep-field-group">
          <label>Category (Optional, e.g. Digital creator)</label>
          <input type="text" id="iep-input-category" value="${_escapeHtml(me.category || '')}" placeholder="e.g. Digital creator, Artist, Photographer" maxlength="40" />
        </div>

        <div class="iep-field-group">
          <label>Thought Note / Mood (Bubbled over Avatar)</label>
          <input type="text" id="iep-input-note" value="${_escapeHtml(me.thought_note || '')}" placeholder="Share what's on your mind... 💭" maxlength="30" />
        </div>

        <div class="iep-field-group">
          <label>Bio</label>
          <textarea id="iep-input-bio" rows="3" placeholder="Write your bio...">${_escapeHtml(me.bio || '')}</textarea>
        </div>

        <div class="iep-field-group">
          <label>Website / Link</label>
          <input type="text" id="iep-input-website" value="${_escapeHtml(me.website || '')}" placeholder="e.g. yoursite.com" />
        </div>

        <!-- INSTAGRAM PRIVATE ACCOUNT TOGGLE -->
        <div class="iep-privacy-box">
          <div class="iep-privacy-left">
            <div class="iep-privacy-title">
              <span>🔒 Private Account</span>
              <span class="iep-privacy-badge ${me.is_private ? 'private' : 'public'}">${me.is_private ? 'Private' : 'Public'}</span>
            </div>
            <div class="iep-privacy-desc">
              When your account is private, only buddies you approve can see your photos, reels, and stories.
            </div>
          </div>
          <label class="insta-switch">
            <input type="checkbox" id="iep-input-private" ${me.is_private ? 'checked' : ''} />
            <span class="insta-slider"></span>
          </label>
        </div>
      </div>
    `;

          overlay.classList.remove('hidden');
        }

        function handleAvatarUpload(input) {
          if (!input.files || !input.files[0]) return;
          const file = input.files[0];
          const reader = new FileReader();
          reader.onload = function (e) {
            const avatarPreview = document.querySelector('.iep-big-avatar');
            if (avatarPreview) {
              avatarPreview.innerHTML = `<img src="${e.target.result}" style="width:100%; height:100%; object-fit:cover; border-radius:50%;" />`;
            }
            avatarPreview.dataset.newAvatar = e.target.result;
          };
          reader.readAsDataURL(file);
        }

        function saveEditedProfile() {
          const nameInput = document.getElementById('iep-input-name');
          const usernameInput = document.getElementById('iep-input-username');
          const categoryInput = document.getElementById('iep-input-category');
          const noteInput = document.getElementById('iep-input-note');
          const bioInput = document.getElementById('iep-input-bio');
          const websiteInput = document.getElementById('iep-input-website');
          const privateInput = document.getElementById('iep-input-private');
          const avatarEl = document.querySelector('.iep-big-avatar');

          const me = _getCurrentUser();
          me.name = nameInput ? nameInput.value.trim() || me.name : me.name;
          me.username = usernameInput ? usernameInput.value.trim().toLowerCase().replace(/[^a-z0-9_.]/g, '') || me.username : me.username;
          me.category = categoryInput ? categoryInput.value.trim() : (me.category || '');
          me.thought_note = noteInput ? noteInput.value.trim() : me.thought_note;
          me.bio = bioInput ? bioInput.value.trim() : me.bio;
          me.website = websiteInput ? websiteInput.value.trim() : me.website;
          me.is_private = privateInput ? privateInput.checked : me.is_private;

          if (avatarEl && avatarEl.dataset.newAvatar) {
            me.avatar = avatarEl.dataset.newAvatar;
          }

          // 1. Update in-memory ChatManager & localStorage keys
          try {
            if (window.ChatManager && typeof window.ChatManager.getCurrentUser === 'function') {
              const cu = window.ChatManager.getCurrentUser();
              if (cu && typeof cu === 'object') {
                cu.name = me.name;
                cu.username = me.username;
                cu.category = me.category || '';
                cu.bio = me.bio;
                cu.avatar = me.avatar;
                cu.is_private = Boolean(me.is_private);
                cu.thought_note = me.thought_note;
                cu.website = me.website;
              }
            }
          } catch (e) { }
          ['user_profile', 'buddy_user', 'buddy_auth_user'].forEach(k => {
            try {
              const raw = localStorage.getItem(k);
              const obj = raw ? JSON.parse(raw) : { ...me };
              if (obj && typeof obj === 'object') {
                Object.assign(obj, {
                  name: me.name,
                  username: me.username,
                  category: me.category || '',
                  bio: me.bio,
                  avatar: me.avatar,
                  is_private: Boolean(me.is_private),
                  thought_note: me.thought_note,
                  website: me.website
                });
                localStorage.setItem(k, JSON.stringify(obj));
              }
            } catch (e) { }
          });

          // 2. Update buddy-session in localStorage
          try {
            const sess = JSON.parse(localStorage.getItem('buddy-session') || '{}');
            const updatedSess = {
              ...sess,
              name: me.name,
              username: me.username,
              category: me.category || '',
              bio: me.bio,
              avatar: me.avatar,
              is_private: Boolean(me.is_private),
              thought_note: me.thought_note,
              website: me.website
            };
            if (updatedSess.user && typeof updatedSess.user === 'object') {
              Object.assign(updatedSess.user, {
                name: me.name,
                username: me.username,
                category: me.category || '',
                bio: me.bio,
                avatar: me.avatar,
                is_private: Boolean(me.is_private),
                thought_note: me.thought_note,
                website: me.website
              });
            }
            localStorage.setItem('buddy-session', JSON.stringify(updatedSess));
            if (window.AppState) window.AppState.currentUser = updatedSess;
            localStorage.setItem('buddy_user_privacy_' + me.id, me.is_private ? 'private' : 'public');
          } catch (e) { }

          // 3. Sync to server-side user registry
          try {
            fetch('/api/users/register', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: me.id,
                name: me.name,
                username: me.username,
                category: me.category || '',
                bio: me.bio,
                avatar: me.avatar,
                avatar_color: me.avatar_color,
                is_verified: me.is_verified,
                is_private: Boolean(me.is_private),
                thought_note: me.thought_note,
                website: me.website
              })
            }).then(() => {
              if (window.RadarManager && typeof window.RadarManager.syncRealBuddies === 'function') {
                window.RadarManager.syncRealBuddies();
              }
            }).catch(() => { });
          } catch (e) { }

          document.getElementById('insta-edit-profile-overlay').classList.add('hidden');
          _renderProfileView(me);

          if (window.showToast) {
            window.showToast(`✨ Profile saved (${me.is_private ? '🔒 Private' : '🌐 Public'})`);
          }
        }

        // ── Create & Upload New Post (Instagram Aspect Ratios, Filters, Locations, Emojis) ──
        let currentPostRatio = '1 / 1';
        let currentPostFilter = 'none';
        let currentPostKind = 'post'; // 'post' | 'reel'

        function setPostKind(kind, btnEl) {
          currentPostKind = kind === 'reel' ? 'reel' : 'post';
          document.querySelectorAll('.icp-kind-btn').forEach(b => b.classList.remove('active'));
          if (btnEl) btnEl.classList.add('active');
          if (currentPostKind === 'reel') {
            const reelRatioBtn = document.querySelector('.icp-ratio-btn[data-ratio="9 / 16"]');
            setPostAspectRatio('9 / 16', reelRatioBtn);
          } else {
            const sqRatioBtn = document.querySelector('.icp-ratio-btn[data-ratio="1 / 1"]');
            setPostAspectRatio('1 / 1', sqRatioBtn);
          }
        }

        function setPostAspectRatio(ratio, btnEl) {
          currentPostRatio = ratio;
          const dz = document.getElementById('icp-dropzone');
          if (dz) {
            dz.style.aspectRatio = ratio;
          }
          document.querySelectorAll('.icp-ratio-bar .icp-ratio-btn').forEach(b => b.classList.remove('active'));
          if (btnEl) btnEl.classList.add('active');
        }

        function setPostFilter(filterVal, btnEl) {
          currentPostFilter = filterVal;
          const prev = document.getElementById('icp-preview-box');
          if (prev) {
            const mediaEl = prev.querySelector('img, video');
            if (mediaEl) {
              mediaEl.style.filter = filterVal;
            }
          }
          document.querySelectorAll('.icp-filter-pill').forEach(p => p.classList.remove('active'));
          if (btnEl) btnEl.classList.add('active');
        }

        function appendCaptionEmoji(emoji) {
          const captionInput = document.getElementById('icp-input-caption');
          if (captionInput) {
            captionInput.value = (captionInput.value || '') + emoji;
            captionInput.focus();
          }
        }

        function setQuickLocation(loc) {
          const locInput = document.getElementById('icp-input-location');
          if (locInput) {
            locInput.value = loc;
          }
        }

        function openCreatePost() {
          const overlay = document.getElementById('insta-create-post-overlay');
          const container = document.getElementById('insta-create-post-content');
          if (!overlay || !container) return;

          const me = _getCurrentUser();
          currentPostRatio = '1 / 1';
          currentPostFilter = 'none';
          currentPostKind = 'post';

          container.innerHTML = `
      <div class="icp-head">
        <button type="button" class="icp-btn-cancel" onclick="document.getElementById('insta-create-post-overlay').classList.add('hidden')">Cancel</button>
        <div class="icp-title">New Post / Reel 📸</div>
        <button type="button" class="icp-btn-share" onclick="ProfileManager.submitNewPost()">Share</button>
      </div>

      <div class="icp-body">
        <!-- Author Row -->
        <div class="icp-author-row">
          <div class="icp-author-avatar" style="background:${me.avatar_color || '#f43f5e'};">
            ${me.avatar ? `<img src="${me.avatar}" style="width:100%; height:100%; object-fit:cover;" />` : (me.name || 'U').charAt(0).toUpperCase()}
          </div>
          <div class="icp-author-name">@${_escapeHtml(me.username || me.name)}</div>
        </div>

        <!-- Post vs Reel Switcher -->
        <div class="icp-kind-bar" style="display:flex; gap:8px; margin-bottom:10px;">
          <button type="button" class="icp-ratio-btn icp-kind-btn active" style="flex:1;" onclick="ProfileManager.setPostKind('post', this)">📸 Post (Posts Tab)</button>
          <button type="button" class="icp-ratio-btn icp-kind-btn" style="flex:1;" onclick="ProfileManager.setPostKind('reel', this)">🎬 Reel (Reels Tab)</button>
        </div>

        <!-- Aspect Ratio / Fraction Selector (Instagram Post & Reel Sizes) -->
        <div class="icp-ratio-bar">
          <button type="button" class="icp-ratio-btn active" data-ratio="1 / 1" onclick="ProfileManager.setPostAspectRatio('1 / 1', this)" title="1080 × 1080 px">1:1 Square</button>
          <button type="button" class="icp-ratio-btn" data-ratio="4 / 5" onclick="ProfileManager.setPostAspectRatio('4 / 5', this)" title="1080 × 1350 px">4:5 Portrait</button>
          <button type="button" class="icp-ratio-btn" data-ratio="16 / 9" onclick="ProfileManager.setPostAspectRatio('16 / 9', this)" title="1080 × 608 px">16:9 Landscape</button>
          <button type="button" class="icp-ratio-btn" data-ratio="9 / 16" onclick="ProfileManager.setPostAspectRatio('9 / 16', this)" title="1080 × 1920 px Reel">9:16 Reel</button>
          <button type="button" class="icp-ratio-btn" data-ratio="auto" onclick="ProfileManager.setPostAspectRatio('auto', this)">Original</button>
        </div>

        <!-- Media Dropzone -->
        <div class="icp-dropzone" id="icp-dropzone" onclick="document.getElementById('icp-file-input').click()" style="aspect-ratio: 1 / 1;">
          <input type="file" id="icp-file-input" accept="image/*,video/*" style="display:none;" onchange="ProfileManager.handlePostMediaUpload(this)" />
          <div id="icp-placeholder">
            <span style="font-size:44px;">📸</span>
            <div style="font-weight:700; margin-top:8px;">Choose Photo or Video</div>
            <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">JPG, PNG, WebP or MP4 up to high resolution (100% Free)</div>
          </div>
          <div id="icp-preview-box" class="hidden"></div>
        </div>

        <!-- Instagram Filters Strip -->
        <div class="icp-filter-section-title">✨ INSTAGRAM FILTERS</div>
        <div class="icp-filter-strip">
          <button type="button" class="icp-filter-pill active" onclick="ProfileManager.setPostFilter('none', this)">Normal</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('contrast(1.2) saturate(1.3)', this)">Clarendon</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('contrast(1.15) saturate(1.25) sepia(0.15)', this)">Juno</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('contrast(1.05) saturate(1.15) brightness(1.08)', this)">Lark</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('contrast(1.1) saturate(1.2) sepia(0.2)', this)">Ludwig</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('grayscale(1) contrast(1.15) brightness(1.05)', this)">Moon (B&W)</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('saturate(0.85) sepia(0.35) brightness(1.05)', this)">Slumber</button>
          <button type="button" class="icp-filter-pill" onclick="ProfileManager.setPostFilter('contrast(0.9) brightness(1.1) sepia(0.2)', this)">Gingham</button>
        </div>

        <!-- Caption & Emoji Strip -->
        <div class="icp-field-group">
          <textarea id="icp-input-caption" rows="3" placeholder="Write a caption & hashtags... #BUDDY #Moments"></textarea>
          <div class="icp-emoji-bar">
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('❤️')">❤️</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('🔥')">🔥</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('✨')">✨</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('🌴')">🌴</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('📸')">📸</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('⚡')">⚡</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('☕')">☕</button>
            <button type="button" class="icp-emoji-btn" onclick="ProfileManager.appendCaptionEmoji('🙌')">🙌</button>
          </div>
        </div>

        <!-- Location & Tags -->
        <div class="icp-meta-input-wrap">
          <div>
            <input type="text" id="icp-input-location" class="icp-meta-input" placeholder="📍 Add location (e.g. Mumbai, Goa Beach)" />
            <div class="icp-quick-locs" style="margin-top:6px;">
              <span class="icp-loc-chip" onclick="ProfileManager.setQuickLocation('Mumbai, India')">📍 Mumbai</span>
              <span class="icp-loc-chip" onclick="ProfileManager.setQuickLocation('Goa Beach 🌴')">🌴 Goa Beach</span>
              <span class="icp-loc-chip" onclick="ProfileManager.setQuickLocation('Delhi, India')">📍 Delhi</span>
              <span class="icp-loc-chip" onclick="ProfileManager.setQuickLocation('Bengaluru 💻')">💻 Bengaluru</span>
              <span class="icp-loc-chip" onclick="ProfileManager.setQuickLocation('Café Vibes ☕')">☕ Café Vibes</span>
            </div>
          </div>
          <div>
            <input type="text" id="icp-input-tags" class="icp-meta-input" placeholder="🏷️ Tag buddies (e.g. @keyur_007, @buddy_ai)" />
          </div>
        </div>

        <!-- Instagram Advanced Post Settings -->
        <div class="icp-advanced-opts">
          <label class="icp-opt-row">
            <span>Hide like count on this post</span>
            <input type="checkbox" id="icp-opt-hide-likes" />
          </label>
          <label class="icp-opt-row">
            <span>Turn off commenting</span>
            <input type="checkbox" id="icp-opt-disable-comments" />
          </label>
        </div>
      </div>
    `;

          overlay.classList.remove('hidden');
        }

        function handlePostMediaUpload(input) {
          if (!input.files || !input.files[0]) return;
          const file = input.files[0];
          const isVideo = file.type.startsWith('video');
          const reader = new FileReader();

          const showPreview = (dataUrl) => {
            const ph = document.getElementById('icp-placeholder');
            const prev = document.getElementById('icp-preview-box');
            if (ph) ph.classList.add('hidden');
            if (prev) {
              prev.classList.remove('hidden');
              const filterStyle = currentPostFilter !== 'none' ? `filter:${currentPostFilter};` : '';
              if (isVideo) {
                prev.innerHTML = `<video src="${dataUrl}" autoplay loop muted playsinline style="width:100%; height:100%; object-fit:cover; ${filterStyle}"></video>`;
              } else {
                prev.innerHTML = `<img src="${dataUrl}" style="width:100%; height:100%; object-fit:cover; ${filterStyle}" />`;
              }
              prev.dataset.mediaUrl = dataUrl;
              prev.dataset.mediaType = isVideo ? 'video' : 'image';
            }
          };

          reader.onload = function (e) {
            const rawUrl = e.target.result;
            if (isVideo) {
              showPreview(rawUrl);
              return;
            }
            // Compress & resize photo to Instagram 1080px max dimension so cross-user sync & storage always succeed
            const img = new Image();
            img.onload = function () {
              try {
                const maxDim = 1080;
                let w = img.naturalWidth || img.width;
                let h = img.naturalHeight || img.height;
                if (w > maxDim || h > maxDim) {
                  if (w >= h) {
                    h = Math.round((h * maxDim) / w);
                    w = maxDim;
                  } else {
                    w = Math.round((w * maxDim) / h);
                    h = maxDim;
                  }
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                const compressed = canvas.toDataURL('image/jpeg', 0.86);
                showPreview(compressed || rawUrl);
              } catch (err) {
                showPreview(rawUrl);
              }
            };
            img.onerror = function () { showPreview(rawUrl); };
            img.src = rawUrl;
          };

          reader.readAsDataURL(file);
        }

        async function submitNewPost() {
          const prev = document.getElementById('icp-preview-box');
          const captionInput = document.getElementById('icp-input-caption');
          const locInput = document.getElementById('icp-input-location');
          const tagsInput = document.getElementById('icp-input-tags');
          const hideLikesEl = document.getElementById('icp-opt-hide-likes');
          const disableCommentsEl = document.getElementById('icp-opt-disable-comments');
          const mediaUrl = prev ? prev.dataset.mediaUrl : null;
          const mediaType = prev ? (prev.dataset.mediaType || 'image') : 'image';
          const caption = captionInput ? captionInput.value.trim() : '';
          const location = locInput ? locInput.value.trim() : '';
          const tags = tagsInput ? tagsInput.value.trim() : '';

          if (!mediaUrl) {
            if (window.showToast) window.showToast('⚠️ Please choose a photo or video first');
            else alert('Please choose a photo or video first');
            return;
          }

          const shareBtn = document.querySelector('.icp-btn-share');
          if (shareBtn) {
            shareBtn.disabled = true;
            shareBtn.textContent = 'Sharing...';
          }

          const me = _getCurrentUser();
          const newPost = {
            id: 'post_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            user_id: me.id,
            user_name: me.name,
            user_username: (me.username || '').replace(/^@/, ''),
            user_avatar: me.avatar || '',
            user_color: me.avatar_color || '#f43f5e',
            media_url: mediaUrl,
            media_type: mediaType,
            post_kind: currentPostKind || 'post',
            is_reel: currentPostKind === 'reel',
            caption: caption,
            aspect_ratio: currentPostRatio || '1 / 1',
            filter: currentPostFilter || 'none',
            location: location,
            tags: tags,
            hide_likes: !!(hideLikesEl && hideLikesEl.checked),
            comments_disabled: !!(disableCommentsEl && disableCommentsEl.checked),
            likes_count: 0,
            liked_by: [],
            comments_count: 0,
            comments: [],
            created_at: Date.now()
          };

          // 1. Save locally (prune old cached posts if quota is tight)
          try {
            let allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
            allPosts.unshift(newPost);
            try {
              localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(allPosts));
            } catch (quotaErr) {
              allPosts = allPosts.slice(0, 25);
              localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(allPosts));
            }
          } catch (e) { }

          // 2. Push to server (awaited so other users can immediately see it!)
          let serverSaved = false;
          try {
            const resp = await fetch('/api/posts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(newPost)
            });
            if (resp.ok) {
              const d = await resp.json();
              serverSaved = !!(d && d.success);
            }
            if (window.BuddySentinel && window.BuddySentinel.triggerBackup) {
              window.BuddySentinel.triggerBackup('post_created');
            }
          } catch (e) { }

          if (shareBtn) {
            shareBtn.disabled = false;
            shareBtn.textContent = 'Share';
          }

          document.getElementById('insta-create-post-overlay').classList.add('hidden');
          _renderProfileView(me);

          if (window.showToast) {
            window.showToast(serverSaved
              ? '🎉 Shared! Everyone can now see your post.'
              : '📱 Saved locally (server sync will retry).');
          }
        }

        // ── Delete Post ──
        function deletePost(postId) {
          if (!confirm('Are you sure you want to delete this post?')) return;
          const me = _getCurrentUser();

          try {
            let allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
            allPosts = allPosts.filter(p => p.id !== postId);
            localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(allPosts));
            fetch('/api/posts?id=' + encodeURIComponent(postId), { method: 'DELETE' }).catch(() => { });
            if (window.BuddySentinel && window.BuddySentinel.triggerBackup) {
              window.BuddySentinel.triggerBackup('post_deleted');
            }
          } catch (e) { }

          const detailOverlay = document.getElementById('insta-post-detail-overlay');
          if (detailOverlay) detailOverlay.classList.add('hidden');

          _renderProfileView(me);
          if (window.showToast) window.showToast('🗑️ Post deleted');
        }

        // ── Open Full Post Detail Modal with Comments & Likes ──
        function openPostDetail(postId) {
          const me = _getCurrentUser();
          const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
          let post = allPosts.find(p => p.id === postId);
          if (!post) {
            try {
              const savedData = JSON.parse(localStorage.getItem('buddy_saved_posts_data_' + me.id) || '[]');
              post = savedData.find(p => p && p.id === postId);
            } catch (e) { }
          }

          if (!post) return;

          const overlay = document.getElementById('insta-post-detail-overlay');
          const container = document.getElementById('insta-post-detail-content');
          if (!overlay || !container) return;

          const isOwnPost = post.user_id === me.id;
          const authorUser = currentViewedUserData || (isOwnPost ? me : {
            name: post.user_name || 'User',
            username: post.user_username || 'user',
            avatar: post.user_avatar || '',
            avatar_color: post.user_color || '#f43f5e'
          });

          const hasLiked = (post.liked_by || []).includes(me.id);

          const isSavedPost = (() => {
            try {
              const saved = JSON.parse(localStorage.getItem('buddy_saved_posts_' + me.id) || '[]');
              return saved.includes(post.id);
            } catch (e) { return false; }
          })();
          const postDateStr = post.created_at ? new Date(post.created_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';

          container.innerHTML = `
      <div class="ipd-split-media">
        <div class="ipd-media-wrap" id="ipd-media-box-${post.id}" ondblclick="ProfileManager.likePost('${post.id}')" style="aspect-ratio: ${post.aspect_ratio || '1 / 1'};">
          ${post.media_type === 'video' ? `
            <video src="${post.media_url}" autoplay loop playsinline controls style="width:100%; height:100%; object-fit:${post.aspect_ratio === 'auto' ? 'contain' : 'cover'}; background:#000; filter:${post.filter || 'none'};"></video>
          ` : `
            <img src="${post.media_url}" alt="Post Media" style="width:100%; height:100%; object-fit:${post.aspect_ratio === 'auto' ? 'contain' : 'cover'}; background:#000; filter:${post.filter || 'none'};" />
          `}
          <div class="ipd-heart-anim hidden" id="ipd-heart-${post.id}">❤️</div>
        </div>
      </div>

      <div class="ipd-split-side">
        <div class="ipd-header">
          <div class="ipd-author-meta">
            <div class="ipd-avatar" style="background:${authorUser.avatar_color || '#f43f5e'};">
              ${authorUser.avatar ? `<img src="${authorUser.avatar}" alt="${_escapeHtml(authorUser.name)}" />` : (authorUser.name || 'U').charAt(0).toUpperCase()}
            </div>
            <div>
              <div class="ipd-author-name">${_escapeHtml(authorUser.username || authorUser.name)}</div>
              <div class="ipd-author-sub">
                ${post.location ? `<span style="color:#0095f6; font-weight:600;">📍 ${_escapeHtml(post.location)}</span> • ` : ''}
                ${_formatTimeAgo(post.created_at)}
              </div>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            ${isOwnPost ? `
              <button type="button" class="modal-x-btn" onclick="ProfileManager.deletePost('${post.id}')" title="Delete Post" style="font-size:13px; color:#ef4444;">
                🗑️
              </button>
            ` : ''}
            <button type="button" class="modal-x-btn" onclick="document.getElementById('insta-post-detail-overlay').classList.add('hidden')">✕</button>
          </div>
        </div>

        <div class="ipd-split-thread">
          ${post.caption ? `
            <div class="ipd-caption-block">
              <div class="ipd-avatar" style="width:30px; height:30px; font-size:12px; flex-shrink:0; background:${authorUser.avatar_color || '#f43f5e'};">
                ${authorUser.avatar ? `<img src="${authorUser.avatar}" alt="${_escapeHtml(authorUser.name)}" />` : (authorUser.name || 'U').charAt(0).toUpperCase()}
              </div>
              <div style="min-width:0;">
                <div class="ipd-caption-row" style="padding:0;">
                  <b>${_escapeHtml(authorUser.username || authorUser.name)}</b> ${_formatCaption(post.caption)}
                </div>
                <div style="font-size:11px; color:rgba(255,255,255,0.45); margin-top:4px;">${_formatTimeAgo(post.created_at)}</div>
              </div>
            </div>
          ` : ''}

          ${post.tags ? `
            <div style="padding: 4px 14px 8px; font-size:12px; color:rgba(255,255,255,0.7);">
              <span style="color:#0095f6; font-weight:600;">🏷️ In this post:</span> ${_escapeHtml(post.tags)}
            </div>
          ` : ''}

          ${post.comments_disabled ? `
            <div style="padding:14px; font-size:12.5px; color:rgba(255,255,255,0.5); text-align:center;">
              Comments are turned off for this post.
            </div>
          ` : `
            <div class="ipd-comments-list" id="ipd-comments-box">
              ${(post.comments || []).length === 0 ? `<div style="padding:18px 14px; text-align:center; color:rgba(255,255,255,0.4); font-size:12.5px;">No comments yet. Start the conversation!</div>` : ''}
              ${(post.comments || []).map(c => `
                <div class="ipd-comment-item">
                  <b>${_escapeHtml(c.user_name || 'User')}:</b>
                  <span>${_escapeHtml(c.text)}</span>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="ipd-split-footer">
          <div class="ipd-actions-row">
            <div style="display:flex; gap:14px; align-items:center;">
              <button type="button" class="ipd-action-btn" onclick="ProfileManager.likePost('${post.id}')" title="Like">
                ${hasLiked ? '❤️' : '🤍'}
              </button>
              ${!post.comments_disabled ? `
                <button type="button" class="ipd-action-btn" onclick="document.getElementById('ipd-comment-input')?.focus()" title="Comment">
                  💬
                </button>
              ` : ''}
              <button type="button" class="ipd-action-btn" onclick="ProfileManager.shareProfile()" title="Share">
                ✈️
              </button>
            </div>
            <button type="button" class="ipd-action-btn" onclick="ProfileManager.toggleSavePost('${post.id}')" title="Save Post">
              ${isSavedPost ? '🔖' : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>'}
            </button>
          </div>

          <div class="ipd-likes-count">
            <b>${post.hide_likes ? 'Liked by others' : `${post.likes_count || 0} likes`}</b>
          </div>
          ${postDateStr ? `<div style="padding:0 14px 8px; font-size:11px; color:rgba(255,255,255,0.45); text-transform:uppercase;">${postDateStr}</div>` : ''}

          ${!post.comments_disabled ? `
            <div class="ipd-input-bar">
              <input type="text" id="ipd-comment-input" placeholder="Add a comment..." onkeydown="if(event.key==='Enter')ProfileManager.submitComment('${post.id}')" />
              <button type="button" class="ipd-btn-post" onclick="ProfileManager.submitComment('${post.id}')">Post</button>
            </div>
          ` : ''}
        </div>
      </div>
    `;

          overlay.classList.remove('hidden');
        }

        // ── Like Post ──
        function likePost(postId) {
          const me = _getCurrentUser();
          const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
          const post = allPosts.find(p => p.id === postId);
          if (!post) return;

          if (!Array.isArray(post.liked_by)) post.liked_by = [];
          const idx = post.liked_by.indexOf(me.id);

          if (idx >= 0) {
            post.liked_by.splice(idx, 1);
            post.likes_count = Math.max(0, (post.likes_count || 1) - 1);
          } else {
            post.liked_by.push(me.id);
            post.likes_count = (post.likes_count || 0) + 1;
            _triggerHeartBurst(postId);
          }

          localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(allPosts));
          try {
            fetch('/api/posts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(post)
            }).catch(() => { });
          } catch (e) { }
          openPostDetail(postId);
        }

        function _triggerHeartBurst(postId) {
          const h = document.getElementById('ipd-heart-' + postId);
          if (h) {
            h.classList.remove('hidden');
            setTimeout(() => h.classList.add('hidden'), 700);
          }
        }

        // ── Submit Comment ──
        function submitComment(postId) {
          const input = document.getElementById('ipd-comment-input');
          if (!input) return;
          const text = input.value.trim();
          if (!text) return;

          const me = _getCurrentUser();
          const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
          const post = allPosts.find(p => p.id === postId);
          if (!post) return;

          if (!Array.isArray(post.comments)) post.comments = [];
          post.comments.push({
            id: 'c_' + Date.now(),
            user_id: me.id,
            user_name: me.name,
            text: text,
            created_at: Date.now()
          });

          localStorage.setItem(STORAGE_KEY_POSTS, JSON.stringify(allPosts));
          try {
            fetch('/api/posts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(post)
            }).catch(() => { });
          } catch (e) { }
          input.value = '';
          openPostDetail(postId);
        }

        // ── Instagram Story Highlights System ──
        const _highlightsMemoryCache = {};

        function _getUserHighlights(userId, username) {
          if (!userId && !username) return [];
          try {
            const me = _getCurrentUser();
            const cleanUname = (username || (userId === me.id ? me.username : '') || '').replace(/^@/, '').toLowerCase().trim();
            const isMe = Boolean(userId === me.id || (cleanUname && cleanUname === _normalizeUserKey(me)));
            const candidateKeys = [];
            if (userId) candidateKeys.push('buddy_highlights_' + userId);
            if (cleanUname) candidateKeys.push('buddy_highlights_' + cleanUname);
            if (cleanUname) candidateKeys.push('buddy_highlights_usr_' + cleanUname);
            if (isMe) {
              candidateKeys.push('buddy_highlights_current_user', 'buddy_highlights_guest', 'buddy_highlights_undefined');
            }

            const merged = [];
            const seenIds = new Set();
            [...new Set(candidateKeys)].forEach(k => {
              try {
                const raw = localStorage.getItem(k);
                if (!raw) return;
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                  parsed.forEach(h => {
                    if (!h || !h.id) return;
                    if (String(h.id).startsWith('hl_starters_') && (!h.stories || h.stories.length === 0)) return;
                    if (!seenIds.has(h.id)) {
                      seenIds.add(h.id);
                      merged.push(h);
                    }
                  });
                }
              } catch (e) { }
            });

            if (merged.length > 0) {
              const primaryKey = 'buddy_highlights_' + (userId || cleanUname);
              try { localStorage.setItem(primaryKey, JSON.stringify(merged)); } catch (e) { }
              _highlightsMemoryCache[userId || cleanUname] = merged;
              return merged;
            }
            if (Array.isArray(_highlightsMemoryCache[userId])) {
              return _highlightsMemoryCache[userId];
            }
            return [];
          } catch (e) {
            return Array.isArray(_highlightsMemoryCache[userId]) ? _highlightsMemoryCache[userId] : [];
          }
        }

        function _saveUserHighlights(userId, list) {
          _highlightsMemoryCache[userId] = list;
          try {
            localStorage.setItem('buddy_highlights_' + userId, JSON.stringify(list));
          } catch (e) {
            // Quota fallback: store without oversized video data URLs in localStorage while keeping full list in memory & server
            try {
              const slim = (list || []).map(h => ({
                ...h,
                cover: (h.cover && h.cover.length > 400000 && h.cover.startsWith('data:video/')) ? '🎬' : h.cover,
                stories: (h.stories || []).map(s => ({
                  ...s,
                  media_url: (s.media_url && s.media_url.length > 400000 && s.media_url.startsWith('data:video/')) ? '' : s.media_url
                }))
              }));
              localStorage.setItem('buddy_highlights_' + userId, JSON.stringify(slim));
            } catch (e2) { }
          }
          const me = _getCurrentUser();
          if (userId === me.id) {
            fetch('/api/users/highlights', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userId: me.id,
                username: me.username,
                highlights: list
              })
            }).catch(() => { });
          }
        }

        function _getHighlightCandidateStories(me) {
          const candidates = [];
          const seenIds = new Set();
          const meId = me.id;
          const meUname = (me.username || '').replace(/^@/, '').toLowerCase();

          // 1. Active 24h stories (from StoriesManager memory + localStorage + server)
          if (window.StoriesManager && typeof window.StoriesManager.getUserActiveStories === 'function') {
            try {
              window.StoriesManager.getUserActiveStories(meId, me.username).forEach(s => {
                if (s && s.id && !seenIds.has(s.id)) {
                  seenIds.add(s.id);
                  candidates.push(s);
                }
              });
            } catch (e) { }
          }
          try {
            const activeRaw = JSON.parse(localStorage.getItem('buddy_stories_store_v1') || '[]');
            const now = Date.now();
            activeRaw.forEach(s => {
              if (!s || !s.id) return;
              const age = now - new Date(s.created_at || 0).getTime();
              if (age > 24 * 60 * 60 * 1000) return;
              const sUname = (s.user_username || s.user_name || '').replace(/^@/, '').toLowerCase();
              const meName = (me.name || '').toLowerCase();
              if (s.user_id === meId || s.user_id === 'current_user' || (meUname && sUname === meUname) || (meName && sUname === meName)) {
                if (!seenIds.has(s.id)) {
                  seenIds.add(s.id);
                  candidates.push(s);
                }
              }
            });
          } catch (e) { }

          // 2. Archived stories
          const archive = (window.StoriesManager && typeof window.StoriesManager.getStoryArchive === 'function')
            ? window.StoriesManager.getStoryArchive(meId)
            : [];
          archive.forEach(s => {
            if (s && s.id && !seenIds.has(s.id)) {
              seenIds.add(s.id);
              candidates.push(s);
            }
          });

          candidates.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
          return candidates;
        }

        let _selectedStoryIds = new Set();
        let _highlightCreationStep = 1;
        let _editingHighlightId = null;
        let _customHighlightCover = '';
        let _editingHighlightTitle = '';

        function _renderCoverPreviewHtml(coverUrl, firstItem) {
          const cov = coverUrl || (firstItem && firstItem.media_url ? firstItem.media_url : '');
          if (cov && (cov.startsWith('data:video/') || /\.(mp4|webm|mov)(\?|$)/i.test(cov))) {
            return `<video src="${cov}" muted playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover;"></video>`;
          }
          if (cov && (cov.startsWith('http') || cov.startsWith('data:'))) {
            return `<img src="${cov}" alt="Cover" />`;
          }
          if (firstItem && firstItem.type === 'text' && firstItem.text_content) {
            const bg = firstItem.bg_gradient || 'linear-gradient(135deg,#f43f5e,#f59e0b)';
            return `<div style="width:100%;height:100%;background:${bg};display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:#fff;padding:8px;text-align:center;line-height:1.2;overflow:hidden;">${_escapeHtml(firstItem.text_content.slice(0, 32))}</div>`;
          }
          return '<span style="font-size:32px;">✨</span>';
        }

        function openCreateHighlightModal() {
          const me = _getCurrentUser();
          const candidates = _getHighlightCandidateStories(me);

          _editingHighlightId = null;
          _customHighlightCover = '';
          _editingHighlightTitle = '';
          _selectedStoryIds = new Set();
          _highlightCreationStep = 1;
          _renderCreateHighlightContent(candidates);

          const overlay = document.getElementById('insta-create-highlight-overlay');
          if (overlay) {
            overlay.classList.remove('hidden');
            overlay.style.display = 'flex';
          }

          if (window.StoriesManager && typeof window.StoriesManager.syncFromServer === 'function') {
            window.StoriesManager.syncFromServer().then(() => {
              if (_highlightCreationStep === 1 && !_editingHighlightId && overlay && !overlay.classList.contains('hidden')) {
                _renderCreateHighlightContent(_getHighlightCandidateStories(_getCurrentUser()));
              }
            }).catch(() => { });
          }
        }

        function openEditHighlightModal(hlId) {
          const me = _getCurrentUser();
          const highlights = _getUserHighlights(me.id, me.username);
          const hl = highlights.find(h => h.id === hlId);
          if (!hl) return;

          _editingHighlightId = hl.id;
          _customHighlightCover = (hl.cover && hl.cover !== '✨') ? hl.cover : '';
          _editingHighlightTitle = hl.title || 'Highlights';
          _selectedStoryIds = new Set((hl.stories || []).map(s => s.id));
          _highlightCreationStep = 2;

          const candidates = _getHighlightCandidateStories(me);
          (hl.stories || []).forEach(s => {
            if (s && s.id && !candidates.some(c => c.id === s.id)) {
              candidates.unshift(s);
            }
          });

          _renderCreateHighlightContent(candidates);

          const overlay = document.getElementById('insta-create-highlight-overlay');
          if (overlay) {
            overlay.classList.remove('hidden');
            overlay.style.display = 'flex';
          }

          if (window.StoriesManager && typeof window.StoriesManager.syncFromServer === 'function') {
            window.StoriesManager.syncFromServer().then(() => {
              if (_highlightCreationStep === 1 && !_editingHighlightId && overlay && !overlay.classList.contains('hidden')) {
                _renderCreateHighlightContent(_getHighlightCandidateStories(_getCurrentUser()));
              }
            }).catch(() => { });
          }
        }

        function closeCreateHighlightModal() {
          const overlay = document.getElementById('insta-create-highlight-overlay');
          if (overlay) {
            overlay.classList.add('hidden');
            overlay.style.display = 'none';
          }
          _selectedStoryIds.clear();
          _highlightCreationStep = 1;
          _editingHighlightId = null;
          _customHighlightCover = '';
          _editingHighlightTitle = '';
        }

        function triggerHighlightCoverPicker() {
          let inp = document.getElementById('ich-cover-file-input');
          if (!inp) {
            inp = document.createElement('input');
            inp.type = 'file';
            inp.id = 'ich-cover-file-input';
            inp.accept = 'image/*';
            inp.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;width:1px;height:1px;';
            inp.onchange = (e) => handleHighlightCoverUpload(e.target);
            document.body.appendChild(inp);
          }
          inp.click();
        }

        function handleHighlightCoverUpload(input) {
          if (!input || !input.files || !input.files[0]) return;
          const reader = new FileReader();
          reader.onload = async (ev) => {
            _customHighlightCover = await _compressAvatarDataUrl(ev.target.result, 400, 0.85);
            const titleVal = document.getElementById('ich-name-input')?.value;
            if (titleVal !== undefined) _editingHighlightTitle = titleVal;
            const preview = document.getElementById('ich-cover-preview');
            if (preview) preview.innerHTML = `<img src="${_customHighlightCover}" alt="Cover" />`;
          };
          reader.readAsDataURL(input.files[0]);
          input.value = '';
        }

        function triggerHighlightMediaUpload() {
          let inp = document.getElementById('ich-media-file-input');
          if (!inp) {
            inp = document.createElement('input');
            inp.type = 'file';
            inp.id = 'ich-media-file-input';
            inp.accept = 'image/*,video/*';
            inp.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;width:1px;height:1px;';
            inp.onchange = (e) => handleHighlightMediaUpload(e.target);
            document.body.appendChild(inp);
          }
          inp.click();
        }

        function handleHighlightMediaUpload(input) {
          if (!input || !input.files || !input.files[0]) return;
          const file = input.files[0];
          const isVid = file.type.startsWith('video');
          const reader = new FileReader();
          reader.onload = async (ev) => {
            const rawUrl = ev.target.result;
            const finalUrl = isVid ? rawUrl : await _compressAvatarDataUrl(rawUrl, 1080, 0.82);
            const me = _getCurrentUser();
            const newStory = {
              id: 'hl_story_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
              user_id: me.id,
              user_name: me.name || 'User',
              user_username: me.username || '',
              user_avatar: me.avatar || '',
              user_color: me.color || '#6366F1',
              type: isVid ? 'video' : 'photo',
              media_url: finalUrl,
              text_content: '',
              caption: '',
              created_at: new Date().toISOString()
            };
            // Save into user's story archive so it persists as a candidate
            try {
              const archKey = 'buddy_story_archive_' + me.id;
              const arch = JSON.parse(localStorage.getItem(archKey) || '[]');
              arch.unshift(newStory);
              localStorage.setItem(archKey, JSON.stringify(arch));
            } catch (e) { }
            _selectedStoryIds.add(newStory.id);
            _renderCreateHighlightContent(_getHighlightCandidateStories(me));
          };
          reader.readAsDataURL(file);
          input.value = '';
        }

        function _renderCreateHighlightContent(archiveList) {
          const container = document.getElementById('insta-create-hl-modal-content');
          if (!container) return;

          if (_highlightCreationStep === 1) {
            container.innerHTML = `
        <div class="ich-header">
          <button type="button" class="ich-action-btn cancel" onclick="ProfileManager.closeCreateHighlightModal()">Cancel</button>
          <span class="ich-title">${_editingHighlightId ? 'Select Stories' : 'New Highlight'}</span>
          <button type="button" class="ich-action-btn" id="ich-btn-next" onclick="ProfileManager.stepTwoHighlightModal()" ${_selectedStoryIds.size === 0 ? 'style="opacity:0.4; pointer-events:none;"' : ''}>Next</button>
        </div>
        <div class="ich-archive-grid">
          <div class="ich-archive-cell" onclick="ProfileManager.triggerHighlightMediaUpload()" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:rgba(255,255,255,0.06);border:1.5px dashed rgba(255,255,255,0.28);cursor:pointer;" title="Upload photo or video">
            <span style="font-size:24px;line-height:1;">+</span>
            <span style="font-size:11px;font-weight:600;color:rgba(255,255,255,0.8);text-align:center;padding:0 6px;">Add Photo</span>
          </div>
          ${archiveList.length === 0 ? `
            <div style="grid-column: span 2; padding: 28px 12px; text-align: center; color: rgba(255,255,255,0.65); font-size: 13px; display:flex; flex-direction:column; align-items:center; justify-content:center;">
              Tap <strong>+ Add Photo</strong> or add a Story first!
            </div>
          ` : archiveList.map(s => {
              const isSelected = _selectedStoryIds.has(s.id);
              return `
              <div class="ich-archive-cell ${isSelected ? 'selected' : ''}" onclick="ProfileManager.toggleStorySelectForHighlight('${s.id}')">
                ${s.type === 'video' ? `
                  <video src="${s.media_url}" preload="metadata" muted playsinline></video>
                ` : (s.media_url ? `
                  <img src="${s.media_url}" alt="Story" />
                ` : `
                  <div class="ich-text-preview" style="background:${s.bg_gradient || '#F43F5E'};">${_escapeHtml(s.text_content || 'Story')}</div>
                `)}
                <div class="ich-check-circle">${isSelected ? '✓' : ''}</div>
              </div>
            `;
            }).join('')}
        </div>
      `;
          } else {
            // Step 2: Title and Cover Preview
            const me = _getCurrentUser();
            const allCandidates = _getHighlightCandidateStories(me);
            if (_editingHighlightId) {
              const hl = _getUserHighlights(me.id, me.username).find(h => h.id === _editingHighlightId);
              if (hl && Array.isArray(hl.stories)) {
                hl.stories.forEach(s => {
                  if (s && s.id && !allCandidates.some(c => c.id === s.id)) allCandidates.push(s);
                });
              }
            }

            const selectedItems = allCandidates.filter(s => _selectedStoryIds.has(s.id));
            const firstSelected = selectedItems[0] || {};
            const coverUrl = _customHighlightCover || firstSelected.media_url || '';

            container.innerHTML = `
        <div class="ich-header">
          <button type="button" class="ich-action-btn cancel" onclick="ProfileManager.stepOneHighlightModal()">${_editingHighlightId ? 'Stories' : 'Back'}</button>
          <span class="ich-title">${_editingHighlightId ? 'Edit Highlight' : 'New Highlight'}</span>
          <button type="button" class="ich-action-btn" onclick="ProfileManager.submitCreateHighlight()">Done</button>
        </div>
        <div class="ich-cover-preview-step">
          <div class="ich-cover-circle" id="ich-cover-preview" onclick="ProfileManager.triggerHighlightCoverPicker()" style="cursor:pointer;" title="Change cover photo">
            ${_renderCoverPreviewHtml(coverUrl, firstSelected)}
          </div>
          <button type="button" style="background:none; border:none; font-size:13px; color:#0095F6; font-weight:700; cursor:pointer; padding:4px 8px;" onclick="ProfileManager.triggerHighlightCoverPicker()">Edit cover</button>
          <input type="text" class="ich-name-input" id="ich-name-input" placeholder="Highlights" maxlength="20" value="${_escapeHtml(_editingHighlightTitle)}" />
        </div>
      `;
            setTimeout(() => document.getElementById('ich-name-input')?.focus(), 100);
          }
        }

        function toggleStorySelectForHighlight(storyId) {
          if (_selectedStoryIds.has(storyId)) {
            _selectedStoryIds.delete(storyId);
          } else {
            _selectedStoryIds.add(storyId);
          }
          const me = _getCurrentUser();
          const candidates = _getHighlightCandidateStories(me);
          if (_editingHighlightId) {
            const hl = _getUserHighlights(me.id, me.username).find(h => h.id === _editingHighlightId);
            if (hl && Array.isArray(hl.stories)) {
              hl.stories.forEach(s => {
                if (s && s.id && !candidates.some(c => c.id === s.id)) candidates.push(s);
              });
            }
          }
          _renderCreateHighlightContent(candidates);
        }

        function stepTwoHighlightModal() {
          if (_selectedStoryIds.size === 0) return;
          _highlightCreationStep = 2;
          const me = _getCurrentUser();
          _renderCreateHighlightContent(_getHighlightCandidateStories(me));
        }

        function stepOneHighlightModal() {
          const titleVal = document.getElementById('ich-name-input')?.value;
          if (titleVal !== undefined) _editingHighlightTitle = titleVal;
          _highlightCreationStep = 1;
          const me = _getCurrentUser();
          const candidates = _getHighlightCandidateStories(me);
          if (_editingHighlightId) {
            const hl = _getUserHighlights(me.id, me.username).find(h => h.id === _editingHighlightId);
            if (hl && Array.isArray(hl.stories)) {
              hl.stories.forEach(s => {
                if (s && s.id && !candidates.some(c => c.id === s.id)) candidates.push(s);
              });
            }
          }
          _renderCreateHighlightContent(candidates);
        }

        function submitCreateHighlight() {
          const input = document.getElementById('ich-name-input');
          const title = (input && input.value.trim()) || 'Highlights';

          const me = _getCurrentUser();
          const allCandidates = _getHighlightCandidateStories(me);
          if (_editingHighlightId) {
            const existingHl = _getUserHighlights(me.id, me.username).find(h => h.id === _editingHighlightId);
            if (existingHl && Array.isArray(existingHl.stories)) {
              existingHl.stories.forEach(s => {
                if (s && s.id && !allCandidates.some(c => c.id === s.id)) allCandidates.push(s);
              });
            }
          }

          const chosenStories = allCandidates.filter(s => _selectedStoryIds.has(s.id)).map(s => ({ ...s }));
          const coverUrl = _customHighlightCover || (chosenStories.length > 0 ? (chosenStories[0].media_url || '') : '');

          const highlights = _getUserHighlights(me.id, me.username);
          if (_editingHighlightId) {
            const idx = highlights.findIndex(h => h.id === _editingHighlightId);
            if (idx >= 0) {
              highlights[idx].title = title;
              highlights[idx].cover = coverUrl || highlights[idx].cover || '✨';
              highlights[idx].stories = chosenStories;
            }
          } else {
            highlights.push({
              id: 'hl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
              user_id: me.id,
              user_name: me.name,
              title: title,
              cover: coverUrl || '✨',
              stories: chosenStories,
              created_at: new Date().toISOString()
            });
          }
          _saveUserHighlights(me.id, highlights);

          const wasEdit = Boolean(_editingHighlightId);
          closeCreateHighlightModal();
          _renderHighlights(me, true, false);

          if (window.showToast) window.showToast(wasEdit ? `✨ Highlight "${title}" updated!` : `✨ Highlight "${title}" added to your profile!`);
        }

        function viewHighlight(hlId) {
          const user = currentViewedUserData || _getCurrentUser();
          const highlights = _getUserHighlights(user.id);
          const hl = highlights.find(h => h.id === hlId);
          if (!hl) return;

          if (window.StoriesManager && typeof window.StoriesManager.openHighlightViewer === 'function') {
            window.StoriesManager.openHighlightViewer(hl);
          }
        }

        function addStoryToHighlight(hlId, story) {
          if (!hlId || !story) return;
          const me = _getCurrentUser();
          const highlights = _getUserHighlights(me.id);
          const hl = highlights.find(h => h.id === hlId);
          if (!hl) return;

          const storyCopy = { ...story };
          hl.stories = Array.isArray(hl.stories) ? hl.stories : [];
          if (!hl.stories.some(s => s.id === storyCopy.id)) {
            hl.stories.push(storyCopy);
          }
          if (!hl.cover || (!hl.cover.startsWith('http') && !hl.cover.startsWith('data:'))) {
            hl.cover = storyCopy.media_url || hl.cover || '✨';
          }
          _saveUserHighlights(me.id, highlights);
          _renderHighlights(me, true, false);
        }

        function createHighlightWithStory(title, story) {
          if (!story) return;
          const me = _getCurrentUser();
          const storyCopy = { ...story };
          const newHl = {
            id: 'hl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            user_id: me.id,
            user_name: me.name,
            title: title || 'Highlights',
            cover: storyCopy.media_url || (storyCopy.type === 'text' ? '✨' : '✨'),
            stories: [storyCopy],
            created_at: new Date().toISOString()
          };
          const highlights = _getUserHighlights(me.id, me.username);
          highlights.push(newHl);
          _saveUserHighlights(me.id, highlights);
          _renderHighlights(me, true, false);
        }

        function deleteHighlight(hlId) {
          const me = _getCurrentUser();
          let highlights = _getUserHighlights(me.id);
          highlights = highlights.filter(h => h.id !== hlId);
          _saveUserHighlights(me.id, highlights);
          _renderHighlights(me, true, false);
        }

        function removeStoryFromHighlight(hlId, storyId) {
          const me = _getCurrentUser();
          const highlights = _getUserHighlights(me.id);
          const hl = highlights.find(h => h.id === hlId);
          if (!hl) return;
          hl.stories = (hl.stories || []).filter(s => s.id !== storyId);
          if (hl.stories.length === 0) {
            deleteHighlight(hlId);
          } else {
            _saveUserHighlights(me.id, highlights);
            _renderHighlights(me, true, false);
          }
        }

        function getUserHighlights(userId) {
          return _getUserHighlights(userId);
        }

        // ── Instagram Private Account Follow Requests System ──
        const STORAGE_KEY_FOLLOW_REQS = 'buddy_follow_requests_v1';

        function _getFollowRequests() {
          try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY_FOLLOW_REQS) || '[]');
          } catch (e) {
            return [];
          }
        }

        function _saveFollowRequests(list) {
          try {
            localStorage.setItem(STORAGE_KEY_FOLLOW_REQS, JSON.stringify(list));
          } catch (e) { }
        }

        function _isFollowRequested(senderId, targetId) {
          if (!senderId || !targetId) return false;
          const sKey = _normalizeUserKey(senderId);
          const tKey = _normalizeUserKey(targetId);
          const list = _getFollowRequests();
          return list.some(r =>
            r.status === 'pending' &&
            (r.sender_id === senderId || _normalizeUserKey(r.sender_username || r.sender_key || r.sender_id) === sKey) &&
            (r.target_id === targetId || _normalizeUserKey(r.target_username || r.target_key || r.target_id) === tKey)
          );
        }

        function _createFollowRequest(meClean, targetClean) {
          const list = _getFollowRequests();
          const sKey = _normalizeUserKey(meClean);
          const tKey = _normalizeUserKey(targetClean);
          let reqObj = list.find(r =>
            _normalizeUserKey(r.sender_username || r.sender_key || r.sender_id) === sKey &&
            _normalizeUserKey(r.target_username || r.target_key || r.target_id) === tKey
          );
          if (reqObj) {
            reqObj.status = 'pending';
            reqObj.created_at = new Date().toISOString();
          } else {
            reqObj = {
              id: 'freq_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
              sender_key: sKey,
              target_key: tKey,
              sender_id: meClean.id,
              sender_username: meClean.username,
              sender_name: meClean.name,
              sender_avatar: meClean.avatar,
              sender_color: meClean.avatar_color,
              target_id: targetClean.id,
              target_username: targetClean.username,
              target_name: targetClean.name,
              status: 'pending',
              created_at: new Date().toISOString()
            };
            list.push(reqObj);
          }
          _saveFollowRequests(list);

          fetch('/api/users/follow-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'create', senderUser: meClean, targetUser: targetClean })
          }).catch(() => { });

          if (window.BuddySupabase && typeof window.BuddySupabase.broadcastFollowRequestEvent === 'function') {
            window.BuddySupabase.broadcastFollowRequestEvent({
              action: 'create',
              id: reqObj.id,
              senderKey: sKey,
              targetKey: tKey,
              senderUser: meClean,
              targetUser: targetClean,
              created_at: reqObj.created_at
            });
          }
        }

        function cancelFollowRequest(targetIdentifier) {
          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const targetUser = _resolveTargetUser(targetIdentifier);
          const targetClean = targetUser ? {
            id: targetUser.id || targetIdentifier,
            name: targetUser.name || targetIdentifier,
            username: (targetUser.username || String(targetIdentifier)).replace(/^@/, '')
          } : { id: targetIdentifier, username: String(targetIdentifier).replace(/^@/, '') };
          const targetKey = _normalizeUserKey(targetClean);

          let list = _getFollowRequests();
          list = list.filter(r => !(
            (r.sender_id === me.id || _normalizeUserKey(r.sender_username || r.sender_key || r.sender_id) === meKey) &&
            (r.target_id === targetClean.id || _normalizeUserKey(r.target_username || r.target_key || r.target_id) === targetKey)
          ));
          _saveFollowRequests(list);

          fetch('/api/users/follow-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'cancel', senderUser: me, targetUser: targetClean })
          }).catch(() => { });

          if (window.BuddySupabase && typeof window.BuddySupabase.broadcastFollowRequestEvent === 'function') {
            window.BuddySupabase.broadcastFollowRequestEvent({
              action: 'cancel',
              senderKey: meKey,
              targetKey: targetKey,
              senderUser: me,
              targetUser: targetClean
            });
          }

          if (window.showToast) window.showToast('Follow request cancelled');
          _renderProfileView(currentViewedUserData || me);
        }

        function acceptFollowRequest(senderId) {
          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const graph = _getSocialGraph();
          const sIdKey = _normalizeUserKey(senderId);

          let list = _getFollowRequests();
          const req = list.find(r =>
            (r.sender_id === senderId || _normalizeUserKey(r.sender_username || r.sender_key || r.sender_id) === sIdKey) &&
            (r.target_id === me.id || _normalizeUserKey(r.target_username || r.target_key || r.target_id) === meKey)
          );
          if (req) {
            req.status = 'accepted';
            _saveFollowRequests(list);
          }

          const senderClean = {
            id: req ? req.sender_id : senderId,
            name: req ? req.sender_name : senderId,
            username: req ? req.sender_username : senderId,
            avatar: req ? req.sender_avatar : '',
            avatar_color: req ? req.sender_color : '#6366F1',
            is_verified: false,
            followed_at: Date.now()
          };
          const senderKey = _normalizeUserKey(senderClean);

          graph.followers[meKey] = graph.followers[meKey] || [];
          if (!graph.followers[meKey].some(u => _normalizeUserKey(u) === senderKey)) {
            graph.followers[meKey].unshift(senderClean);
          }

          graph.following[senderKey] = graph.following[senderKey] || [];
          const meClean = {
            id: me.id,
            name: me.name || meKey,
            username: (me.username || meKey).replace(/^@/, ''),
            avatar: me.avatar || '',
            avatar_color: me.avatar_color || '#F43F5E',
            is_verified: !!me.is_verified,
            followed_at: Date.now()
          };
          if (!graph.following[senderKey].some(u => _normalizeUserKey(u) === meKey)) {
            graph.following[senderKey].unshift(meClean);
          }

          _saveSocialGraph(graph);

          fetch('/api/users/follow-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'accept', senderUser: senderClean, targetUser: meClean })
          }).catch(() => { });

          if (window.BuddySupabase) {
            if (typeof window.BuddySupabase.broadcastFollowRequestEvent === 'function') {
              window.BuddySupabase.broadcastFollowRequestEvent({
                action: 'accept',
                senderKey: senderKey,
                targetKey: meKey,
                senderUser: senderClean,
                targetUser: meClean
              });
            }
            if (typeof window.BuddySupabase.broadcastFollowEvent === 'function') {
              window.BuddySupabase.broadcastFollowEvent({
                action: 'follow',
                followerKey: senderKey,
                targetKey: meKey,
                followerUser: senderClean,
                targetUser: meClean
              });
            }
          }

          _renderProfileView(currentViewedUserData || me);
        }

        function rejectFollowRequest(senderId) {
          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          const sIdKey = _normalizeUserKey(senderId);
          let list = _getFollowRequests();
          const req = list.find(r =>
            (r.sender_id === senderId || _normalizeUserKey(r.sender_username || r.sender_key || r.sender_id) === sIdKey) &&
            (r.target_id === me.id || _normalizeUserKey(r.target_username || r.target_key || r.target_id) === meKey)
          );
          if (req) {
            req.status = 'rejected';
            _saveFollowRequests(list);
          }
          const senderClean = req ? {
            id: req.sender_id,
            name: req.sender_name,
            username: req.sender_username
          } : { id: senderId, username: sIdKey };

          fetch('/api/users/follow-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'reject', senderUser: senderClean, targetUser: me })
          }).catch(() => { });

          if (window.BuddySupabase && typeof window.BuddySupabase.broadcastFollowRequestEvent === 'function') {
            window.BuddySupabase.broadcastFollowRequestEvent({
              action: 'reject',
              senderKey: _normalizeUserKey(senderClean),
              targetKey: meKey,
              senderUser: senderClean,
              targetUser: me
            });
          }
        }

        async function syncFollowRequests() {
          const me = _getCurrentUser();
          const meKey = _normalizeUserKey(me);
          if (!meKey || meKey === 'user' || meKey === 'current_user') return;
          try {
            const resp = await fetch('/api/users/follow-requests?user=' + encodeURIComponent(meKey));
            if (!resp.ok) return;
            const data = await resp.json();
            if (!data || !data.success) return;

            const incoming = Array.isArray(data.incoming) ? data.incoming : [];
            const outgoing = Array.isArray(data.outgoing) ? data.outgoing : [];
            const list = _getFollowRequests();
            let changed = false;

            const mergeReq = (r) => {
              const sKey = _normalizeUserKey(r.sender_key || r.sender_username || r.sender_id);
              const tKey = _normalizeUserKey(r.target_key || r.target_username || r.target_id);
              const exists = list.some(x =>
                _normalizeUserKey(x.sender_key || x.sender_username || x.sender_id) === sKey &&
                _normalizeUserKey(x.target_key || x.target_username || x.target_id) === tKey &&
                x.status === 'pending'
              );
              if (!exists) {
                list.unshift(r);
                changed = true;
              }
            };

            incoming.forEach(r => {
              mergeReq(r);
              if (window.ActivityManager && typeof window.ActivityManager.addActivity === 'function') {
                window.ActivityManager.addActivity({
                  id: 'freq_act_' + (r.id || _normalizeUserKey(r.sender_username || r.sender_id)),
                  type: 'friend_request',
                  sender_id: r.sender_id || r.sender_key,
                  sender_name: r.sender_name || r.sender_username || r.sender_key,
                  sender_username: r.sender_username || r.sender_key,
                  sender_color: r.sender_color || '#6366F1',
                  sender_avatar: r.sender_avatar || '',
                  text: 'requested to follow you.',
                  status: 'pending',
                  created_at: r.created_at || new Date().toISOString()
                }, { silent: true });
              }
            });

            outgoing.forEach(mergeReq);

            if (changed) {
              _saveFollowRequests(list);
              if (currentViewedUserData) _renderProfileView(currentViewedUserData, true);
            }
          } catch (e) { }
        }

        function openSettings() {
          openEditProfile();
        }

  // ── Instagram Profile Avatar & Story Ring Actions ──
  function handleAvatarClick(userId) {
    const me = _getCurrentUser();
    const isMe = (userId === me.id || userId === 'me');
    const targetUname = isMe ? me.username : (currentViewedUserData ? currentViewedUserData.username : '');

    // Check if user has active stories posted
    const activeStories = (window.StoriesManager && typeof window.StoriesManager.getUserActiveStories === 'function')
      ? window.StoriesManager.getUserActiveStories(isMe ? me.id : userId, targetUname)
      : [];
    const hasStories = activeStories.length > 0;

    if (hasStories && window.StoriesManager && typeof window.StoriesManager.openStoryViewer === 'function') {
      window.StoriesManager.openStoryViewer(isMe ? me.id : userId);
      return;
    }

    // If no stories and isMe: open change photo action sheet!
    if (isMe) {
      openAvatarActionSheet();
    } else if (currentViewedUserData && currentViewedUserData.avatar) {
      openProfilePhotoViewer(currentViewedUserData);
    } else {
      if (window.showToast) window.showToast('No active stories right now');
    }
  }

  async function viewMyStoryFromAvatar() {
    closeAvatarActionSheet();
    const me = _getCurrentUser();
    let activeStories = (window.StoriesManager && typeof window.StoriesManager.getUserActiveStories === 'function')
      ? window.StoriesManager.getUserActiveStories(me.id, me.username)
      : [];

    if (activeStories.length === 0 && window.StoriesManager && typeof window.StoriesManager.syncFromServer === 'function') {
      await window.StoriesManager.syncFromServer();
      activeStories = window.StoriesManager.getUserActiveStories(me.id, me.username);
    }

    if (activeStories.length > 0 && window.StoriesManager && typeof window.StoriesManager.openStoryViewer === 'function') {
      window.StoriesManager.openStoryViewer(me.id);
    } else {
      if (window.showToast) window.showToast('No active story yet — tap Add to Story!');
    }
  }

  function viewProfilePhotoFromAvatar() {
    closeAvatarActionSheet();
    const me = _getCurrentUser();
    openProfilePhotoViewer(me);
  }

  function openProfilePhotoViewer(user) {
    if (!user) return;
    let viewer = document.getElementById('insta-avatar-lightbox');
    if (!viewer) {
      viewer = document.createElement('div');
      viewer.id = 'insta-avatar-lightbox';
      viewer.className = 'modal-overlay';
      viewer.style.cssText = 'z-index:100105 !important; position:fixed !important; inset:0 !important; background:rgba(0,0,0,0.88) !important; backdrop-filter:blur(12px) !important; display:flex !important; align-items:center !important; justify-content:center !important;';
      viewer.onclick = (e) => {
        if (e.target === viewer || e.target.closest('#ial-close-btn')) {
          viewer.classList.add('hidden');
        }
      };
      document.body.appendChild(viewer);
    }

    const uname = (user.username || user.name || 'User').replace(/^@/, '');
    const initial = (user.name || user.username || 'U').charAt(0).toUpperCase();
    viewer.innerHTML = `
      <div style="position:relative; display:flex; flex-direction:column; align-items:center; gap:16px; max-width:90vw;">
        <button type="button" id="ial-close-btn" aria-label="Close" style="position:fixed; top:max(18px, env(safe-area-inset-top, 18px)); right:18px; width:38px; height:38px; border-radius:50%; background:rgba(255,255,255,0.14); color:#fff; font-size:18px; border:none; cursor:pointer;">✕</button>
        <div style="width:min(76vw, 320px); height:min(76vw, 320px); border-radius:50%; overflow:hidden; border:3px solid rgba(255,255,255,0.2); background:${user.avatar_color || '#6366F1'}; display:flex; align-items:center; justify-content:center; font-size:96px; font-weight:800; color:#fff; box-shadow:0 24px 60px rgba(0,0,0,0.65);">
          ${user.avatar ? `<img src="${user.avatar}" alt="${_escapeHtml(uname)}" style="width:100%; height:100%; object-fit:cover;" />` : initial}
        </div>
        <div style="color:#fff; font-size:15px; font-weight:700;">@${_escapeHtml(uname)}</div>
      </div>
    `;
    viewer.classList.remove('hidden');
  }

  function openAvatarActionSheet() {
    const me = _getCurrentUser();
    const overlay = document.getElementById('insta-avatar-action-overlay');
    const avatarInner = document.getElementById('iaa-avatar-inner');
    const removeBtn = document.getElementById('iaa-btn-remove-avatar');
    const removeDivider = document.getElementById('iaa-divider-remove');
    if (!overlay) return;

    if (avatarInner) {
      avatarInner.style.backgroundColor = me.avatar_color || '#6366F1';
      if (me.avatar) {
        avatarInner.innerHTML = `<img src="${me.avatar}" alt="Avatar" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
      } else {
        avatarInner.textContent = (me.name || me.username || 'U').charAt(0).toUpperCase();
      }
    }

    if (removeBtn && removeDivider) {
      if (me.avatar) {
        removeBtn.style.display = 'block';
        removeDivider.style.display = 'block';
      } else {
        removeBtn.style.display = 'none';
        removeDivider.style.display = 'none';
      }
    }

    overlay.classList.remove('hidden');
  }

  function closeAvatarActionSheet() {
    const overlay = document.getElementById('insta-avatar-action-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  function triggerAvatarFilePicker() {
    const inp = document.getElementById('insta-direct-avatar-input');
    if (inp) inp.click();
    closeAvatarActionSheet();
  }

  function _compressAvatarDataUrl(dataUrl, maxSize = 400, quality = 0.85) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (!w || !h) return resolve(dataUrl);
            if (w > maxSize || h > maxSize) {
              const ratio = Math.min(maxSize / w, maxSize / h);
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
          } catch (e) {
            resolve(dataUrl);
          }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      } catch (e) {
        resolve(dataUrl);
      }
    });
  }

  function _persistMyAvatar(avatarUrl) {
    const me = _getCurrentUser();
    me.avatar = avatarUrl;

    // 1. Update in-memory ChatManager & AppState & currentViewedUserData
    try {
      if (window.ChatManager && typeof window.ChatManager.getCurrentUser === 'function') {
        const cu = window.ChatManager.getCurrentUser();
        if (cu && typeof cu === 'object') cu.avatar = avatarUrl;
      }
    } catch (e) {}
    try {
      if (window.AppState && window.AppState.currentUser && typeof window.AppState.currentUser === 'object') {
        window.AppState.currentUser.avatar = avatarUrl;
      }
    } catch (e) {}
    try {
      if (currentViewedUserData && _normalizeUserKey(currentViewedUserData) === _normalizeUserKey(me)) {
        currentViewedUserData.avatar = avatarUrl;
      }
    } catch (e) {}

    // 2. Update all localStorage user keys safely
    ['user_profile', 'buddy_user', 'buddy_auth_user'].forEach(k => {
      try {
        const raw = localStorage.getItem(k);
        const obj = raw ? JSON.parse(raw) : { ...me };
        if (obj && typeof obj === 'object') {
          obj.avatar = avatarUrl;
          localStorage.setItem(k, JSON.stringify(obj));
        }
      } catch (e) {}
    });
    try {
      const sess = JSON.parse(localStorage.getItem('buddy-session') || '{}');
      if (sess && typeof sess === 'object') {
        sess.avatar = avatarUrl;
        if (sess.user && typeof sess.user === 'object') sess.user.avatar = avatarUrl;
        localStorage.setItem('buddy-session', JSON.stringify(sess));
      }
    } catch (e) {}

    // 3. Sync to server
    fetch('/api/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: me.id,
        name: me.name,
        username: me.username,
        avatar: avatarUrl,
        avatar_color: me.avatar_color,
        is_verified: me.is_verified,
        is_private: Boolean(me.is_private),
        thought_note: me.thought_note,
        website: me.website
      })
    }).catch(() => {});

    // 4. Update sidebar avatar badge
    const sideInitials = document.getElementById('sidebar-user-initials');
    if (sideInitials) {
      if (avatarUrl) {
        sideInitials.innerHTML = `<img src="${avatarUrl}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
      } else {
        sideInitials.textContent = (me.name || me.username || 'U').charAt(0).toUpperCase();
      }
    }

    // 5. Re-render profile view
    _renderProfileView(me);
  }

  function handleDirectAvatarUpload(input) {
    if (!input || !input.files || !input.files[0]) return;
    const file = input.files[0];
    const reader = new FileReader();

    reader.onload = async function (e) {
      const rawDataUrl = e.target.result;
      const finalUrl = await _compressAvatarDataUrl(rawDataUrl, 400, 0.85);
      _persistMyAvatar(finalUrl);
      if (window.showToast) window.showToast('✨ Profile photo updated!');
    };

    reader.readAsDataURL(file);
    input.value = '';
  }

  function triggerAddStoryFromAvatar() {
    closeAvatarActionSheet();
    if (window.StoriesManager && typeof window.StoriesManager.openAddStoryModal === 'function') {
      window.StoriesManager.openAddStoryModal();
    }
  }

  function removeProfileAvatar() {
    closeAvatarActionSheet();
    _persistMyAvatar('');
    if (window.showToast) window.showToast('Profile photo removed');
  }

  // ── Instagram Thought Notes System ──
  function handleNoteBubbleClick() {
    const me = _getCurrentUser();
    if (me.thought_note && me.thought_note.trim().length > 0) {
      openNoteOptionsSheet();
    } else {
      openNoteComposer();
    }
  }

  function openNoteComposer() {
    const me = _getCurrentUser();
    const overlay = document.getElementById('insta-note-composer-overlay');
    const avatarEl = document.getElementById('in-avatar-preview');
    const input = document.getElementById('in-thought-input');
    const counter = document.getElementById('in-char-count');
    const shareBtn = document.getElementById('in-btn-share-note');
    if (!overlay) return;

    if (avatarEl) {
      avatarEl.style.backgroundColor = me.avatar_color || '#6366F1';
      if (me.avatar) {
        avatarEl.innerHTML = `<img src="${me.avatar}" alt="${_escapeHtml(me.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`;
      } else {
        avatarEl.textContent = (me.name || me.username || 'U').charAt(0).toUpperCase();
      }
    }

    const currentNote = me.thought_note || '';
    if (input) input.value = currentNote;
    if (counter) counter.textContent = `${currentNote.length}/60`;
    if (shareBtn) shareBtn.disabled = (currentNote.trim().length === 0);

    overlay.classList.remove('hidden');
    setTimeout(() => {
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }, 120);
  }

  function closeNoteComposer() {
    const overlay = document.getElementById('insta-note-composer-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  function handleNoteInput(textarea) {
    if (!textarea) return;
    const len = textarea.value.length;
    const counter = document.getElementById('in-char-count');
    const shareBtn = document.getElementById('in-btn-share-note');

    if (counter) counter.textContent = `${len}/60`;
    if (shareBtn) shareBtn.disabled = (textarea.value.trim().length === 0);
  }

  function shareThoughtNote() {
    const input = document.getElementById('in-thought-input');
    const noteText = input ? input.value.trim() : '';
    if (!noteText) return;

    const me = _getCurrentUser();
    me.thought_note = noteText;

    // Save to user_profile and session
    localStorage.setItem('user_profile', JSON.stringify(me));
    try {
      const sess = JSON.parse(localStorage.getItem('buddy-session') || '{}');
      sess.thought_note = noteText;
      localStorage.setItem('buddy-session', JSON.stringify(sess));
      if (window.AppState) window.AppState.currentUser = sess;
    } catch (e) {}

    // Sync to server
    fetch('/api/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: me.id,
        name: me.name,
        username: me.username,
        avatar: me.avatar,
        avatar_color: me.avatar_color,
        is_verified: me.is_verified,
        is_private: Boolean(me.is_private),
        thought_note: me.thought_note,
        website: me.website
      })
    }).catch(() => {});

    closeNoteComposer();
    _renderProfileView(me);
    if (window.showToast) window.showToast('✨ Note shared!');
  }

  function openNoteOptionsSheet() {
    const me = _getCurrentUser();
    const overlay = document.getElementById('insta-note-options-overlay');
    const titleEl = document.getElementById('ino-current-note');
    if (!overlay) return;

    if (titleEl) {
      titleEl.textContent = `"${me.thought_note}"`;
    }
    overlay.classList.remove('hidden');
  }

  function closeNoteOptionsSheet() {
    const overlay = document.getElementById('insta-note-options-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  function openNoteComposerFromOptions() {
    closeNoteOptionsSheet();
    openNoteComposer();
  }

  function deleteThoughtNote() {
    closeNoteOptionsSheet();
    const me = _getCurrentUser();
    me.thought_note = '';

    localStorage.setItem('user_profile', JSON.stringify(me));
    try {
      const sess = JSON.parse(localStorage.getItem('buddy-session') || '{}');
      sess.thought_note = '';
      localStorage.setItem('buddy-session', JSON.stringify(sess));
      if (window.AppState) window.AppState.currentUser = sess;
    } catch (e) {}

    fetch('/api/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: me.id,
        name: me.name,
        username: me.username,
        avatar: me.avatar,
        avatar_color: me.avatar_color,
        is_verified: me.is_verified,
        is_private: Boolean(me.is_private),
        thought_note: '',
        website: me.website
      })
    }).catch(() => {});

    _renderProfileView(me);
    if (window.showToast) window.showToast('Note deleted');
  }

        // ── Helpers ──
        function _escapeHtml(str) {
          if (!str) return '';
          return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
        }

        function _formatCaption(str) {
          if (!str) return '';
          const esc = _escapeHtml(str);
          return esc.replace(/(#\w+)/g, '<span style="color:#0095F6; font-weight:600;">$1</span>');
        }

        function _formatTimeAgo(ts) {
          if (!ts) return 'Just now';
          const diff = Date.now() - new Date(ts).getTime();
          const mins = Math.floor(diff / 60000);
          if (mins < 1) return 'Just now';
          if (mins < 60) return `${mins}m`;
          const hours = Math.floor(mins / 60);
          if (hours < 24) return `${hours}h`;
          return `${Math.floor(hours / 24)}d`;
        }

  // Intercept and auto-redirect any legacy profile overlay opens to authentic Instagram Profile
  function _bindLegacyInterceptor() {
    try {
      const legacyOverlay = document.getElementById('profile-overlay');
      if (legacyOverlay) {
        legacyOverlay.style.display = 'none';
        const observer = new MutationObserver(() => {
          if (!legacyOverlay.classList.contains('hidden') || legacyOverlay.style.display !== 'none') {
            legacyOverlay.classList.add('hidden');
            legacyOverlay.style.display = 'none';
            openMyProfile();
          }
        });
        observer.observe(legacyOverlay, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    } catch (e) {}
  }
  function _bindRealtimeFollowSync() {
    const attach = () => {
      if (!window.BuddySupabase || typeof window.BuddySupabase.subscribeToFollowEvents !== 'function') {
        return false;
      }
      window.BuddySupabase.subscribeToFollowEvents((ev) => {
        if (!ev || !ev.action) return;
        const fKey = _normalizeUserKey(ev.followerKey || ev.followerUser);
        const tKey = _normalizeUserKey(ev.targetKey || ev.targetUser);
        if (!fKey || !tKey) return;

        const graph = _getSocialGraph();
        graph.following[fKey] = graph.following[fKey] || [];
        graph.followers[tKey] = graph.followers[tKey] || [];

        if (ev.action === 'follow') {
          const fClean = ev.followerUser || { id: fKey, username: fKey, name: fKey };
          const tClean = ev.targetUser || { id: tKey, username: tKey, name: tKey };
          if (!graph.following[fKey].some(u => _normalizeUserKey(u) === tKey)) {
            graph.following[fKey].unshift(tClean);
          }
          if (!graph.followers[tKey].some(u => _normalizeUserKey(u) === fKey)) {
            graph.followers[tKey].unshift(fClean);
          }
          const meKey = _normalizeUserKey(_getCurrentUser());
          if (tKey === meKey && window.ActivityManager && typeof window.ActivityManager.addActivity === 'function') {
            window.ActivityManager.addActivity({
              type: 'follow',
              sender_id: fClean.id || fKey,
              sender_name: fClean.name || fClean.username || fKey,
              sender_username: fClean.username || fKey,
              sender_color: fClean.avatar_color || '#6366F1',
              sender_avatar: fClean.avatar || '',
              sender_verified: !!fClean.is_verified,
              text: 'started following you.'
            });
          }
        } else if (ev.action === 'unfollow') {
          graph.following[fKey] = graph.following[fKey].filter(u => _normalizeUserKey(u) !== tKey);
          graph.followers[tKey] = graph.followers[tKey].filter(u => _normalizeUserKey(u) !== fKey);
        } else if (ev.action === 'remove_follower') {
          graph.followers[fKey] = (graph.followers[fKey] || []).filter(u => _normalizeUserKey(u) !== tKey);
          graph.following[tKey] = (graph.following[tKey] || []).filter(u => _normalizeUserKey(u) !== fKey);
        }

        _saveSocialGraph(graph);
        _updateDomSocialStats(fKey);
        _updateDomSocialStats(tKey);

        const profOverlay = document.getElementById('insta-profile-overlay');
        if (profOverlay && !profOverlay.classList.contains('hidden') && currentViewedUserData) {
          const viewedKey = _normalizeUserKey(currentViewedUserData);
          if (viewedKey === fKey || viewedKey === tKey) {
            _renderProfileView(currentViewedUserData);
          }
        }
        if (currentSocialModalUserKey && (currentSocialModalUserKey === fKey || currentSocialModalUserKey === tKey)) {
          _renderSocialListRowsOnly();
        }
      }, (reqEv) => {
        if (!reqEv || !reqEv.action) return;
        const me = _getCurrentUser();
        const meKey = _normalizeUserKey(me);
        const sKey = _normalizeUserKey(reqEv.senderKey || reqEv.senderUser);
        const tKey = _normalizeUserKey(reqEv.targetKey || reqEv.targetUser);
        if (!sKey || !tKey) return;

        let list = _getFollowRequests();
        if (reqEv.action === 'create') {
          const sUser = reqEv.senderUser || { id: sKey, username: sKey, name: sKey };
          const tUser = reqEv.targetUser || { id: tKey, username: tKey, name: tKey };
          const existing = list.find(r =>
            _normalizeUserKey(r.sender_key || r.sender_username || r.sender_id) === sKey &&
            _normalizeUserKey(r.target_key || r.target_username || r.target_id) === tKey
          );
          if (existing) {
            existing.status = 'pending';
          } else {
            list.unshift({
              id: reqEv.id || ('freq_' + Date.now()),
              sender_key: sKey,
              target_key: tKey,
              sender_id: sUser.id || sKey,
              sender_username: sUser.username || sKey,
              sender_name: sUser.name || sUser.username || sKey,
              sender_avatar: sUser.avatar || '',
              sender_color: sUser.avatar_color || '#6366F1',
              target_id: tUser.id || tKey,
              target_username: tUser.username || tKey,
              target_name: tUser.name || tKey,
              status: 'pending',
              created_at: reqEv.created_at || new Date().toISOString()
            });
          }
          _saveFollowRequests(list);

          if (tKey === meKey && window.ActivityManager && typeof window.ActivityManager.addActivity === 'function') {
            window.ActivityManager.addActivity({
              id: 'freq_act_' + (reqEv.id || sKey),
              type: 'friend_request',
              sender_id: sUser.id || sKey,
              sender_name: sUser.name || sUser.username || sKey,
              sender_username: sUser.username || sKey,
              sender_color: sUser.avatar_color || '#6366F1',
              sender_avatar: sUser.avatar || '',
              sender_verified: !!sUser.is_verified,
              text: 'requested to follow you.',
              status: 'pending',
              created_at: reqEv.created_at || new Date().toISOString()
            });
          }
        } else if (reqEv.action === 'cancel' || reqEv.action === 'reject') {
          list = list.filter(r => !(
            _normalizeUserKey(r.sender_key || r.sender_username || r.sender_id) === sKey &&
            _normalizeUserKey(r.target_key || r.target_username || r.target_id) === tKey
          ));
          _saveFollowRequests(list);
          if (tKey === meKey && window.ActivityManager && typeof window.ActivityManager.removeActivityBySender === 'function') {
            window.ActivityManager.removeActivityBySender(sKey, 'friend_request');
          }
        } else if (reqEv.action === 'accept') {
          list = list.filter(r => !(
            _normalizeUserKey(r.sender_key || r.sender_username || r.sender_id) === sKey &&
            _normalizeUserKey(r.target_key || r.target_username || r.target_id) === tKey
          ));
          _saveFollowRequests(list);
        }

        if (currentViewedUserData) {
          const viewedKey = _normalizeUserKey(currentViewedUserData);
          if (viewedKey === sKey || viewedKey === tKey) {
            _renderProfileView(currentViewedUserData, true);
          }
        }
      });
      return true;
    };

    if (!attach()) {
      setTimeout(() => { if (!attach()) setTimeout(attach, 2500); }, 1000);
    }
  }

  function _syncMySocialOnBoot() {
    const me = _getCurrentUser();
    const meKey = _normalizeUserKey(me);
    if (meKey && meKey !== 'user' && meKey !== 'current_user' && meKey !== 'guest') {
      _syncUserSocial(meKey);
      syncFollowRequests();
    }
  }

  if (typeof document !== 'undefined') {
    const startSync = () => {
      _bindLegacyInterceptor();
      _bindRealtimeFollowSync();
      setTimeout(_syncMySocialOnBoot, 600);
      setTimeout(_syncMySocialOnBoot, 2500);
      setInterval(_syncMySocialOnBoot, 12000);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startSync);
    } else {
      startSync();
    }
  }

  function toggleSavePost(postId) {
    if (!postId) return;
    const me = _getCurrentUser();
    const key = 'buddy_saved_posts_' + me.id;
    const dataKey = 'buddy_saved_posts_data_' + me.id;
    let saved = [];
    let savedData = [];
    try { saved = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { }
    try { savedData = JSON.parse(localStorage.getItem(dataKey) || '[]'); } catch (e) { }
    const idx = saved.indexOf(postId);
    if (idx >= 0) {
      saved.splice(idx, 1);
      savedData = savedData.filter(p => p && p.id !== postId);
      if (window.showToast) window.showToast('Removed from Saved');
    } else {
      saved.unshift(postId);
      try {
        const allPosts = JSON.parse(localStorage.getItem(STORAGE_KEY_POSTS) || '[]');
        const found = allPosts.find(p => p && p.id === postId);
        if (found) {
          savedData = [found, ...savedData.filter(p => p && p.id !== postId)].slice(0, 40);
        }
      } catch (e) { }
      if (window.showToast) window.showToast('🔖 Saved to your profile');
    }
    try {
      localStorage.setItem(key, JSON.stringify(saved));
      localStorage.setItem(dataKey, JSON.stringify(savedData));
    } catch (e) { }
    openPostDetail(postId);
    if (activeTab === 'saved') _renderProfileView(currentViewedUserData || me);
  }

  function openArchiveModal(initialTab = 'stories') {
    const me = _getCurrentUser();
    const storiesArchive = (window.StoriesManager && typeof window.StoriesManager.getStoryArchive === 'function')
      ? window.StoriesManager.getStoryArchive(me.id)
      : [];
    const myPosts = _getPosts(me.id, me.username).filter(p => p.post_kind === 'post' || (!p.post_kind && !p.is_reel && p.media_type !== 'video' && p.aspect_ratio !== '9 / 16'));
    const activeArcTab = initialTab === 'posts' ? 'posts' : 'stories';

    let overlay = document.getElementById('insta-archive-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'insta-archive-overlay';
      overlay.className = 'modal-overlay';
      overlay.style.cssText = 'z-index:100080 !important;';
      overlay.onclick = (e) => { if (e.target === overlay) overlay.classList.add('hidden'); };
      document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
      <div class="insta-social-sheet" style="max-width:560px;">
        <div class="isl-head">
          <button type="button" class="insta-nav-btn" onclick="document.getElementById('insta-archive-overlay').classList.add('hidden')">←</button>
          <span class="isl-head-title">Archive</span>
          <span style="width:28px;"></span>
        </div>
        <div class="isl-tabs-bar">
          <button type="button" class="isl-tab ${activeArcTab === 'stories' ? 'active' : ''}" onclick="ProfileManager.openArchiveModal('stories')">
            🕒 Stories (${storiesArchive.length})
          </button>
          <button type="button" class="isl-tab ${activeArcTab === 'posts' ? 'active' : ''}" onclick="ProfileManager.openArchiveModal('posts')">
            🖼️ Posts (${myPosts.length})
          </button>
        </div>
        <div style="padding:14px; overflow-y:auto; max-height:70vh;">
          ${activeArcTab === 'stories' ? (
            storiesArchive.length > 0 ? `
              <div class="insta-posts-3col">
                ${storiesArchive.map(s => `
                  <div class="insta-grid-cell" style="aspect-ratio:9/16; background:${s.bg_gradient || '#18181b'}; display:flex; align-items:center; justify-content:center; padding:8px; text-align:center; font-size:12px; position:relative;">
                    ${s.media_url ? (s.type === 'video' ? `<video src="${s.media_url}" muted playsinline style="width:100%;height:100%;object-fit:cover;"></video>` : `<img src="${s.media_url}" style="width:100%;height:100%;object-fit:cover;" />`) : `<span>${_escapeHtml(s.text_content || 'Story')}</span>`}
                    <span style="position:absolute; bottom:6px; left:6px; font-size:10px; background:rgba(0,0,0,0.6); color:#fff; padding:2px 6px; border-radius:6px;">${s.created_at ? new Date(s.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</span>
                  </div>
                `).join('')}
              </div>
            ` : `
              <div style="padding:28px 16px; text-align:center; color:rgba(255,255,255,0.55); font-size:13px; border:1px dashed rgba(255,255,255,0.12); border-radius:12px;">
                🕒 Your stories automatically move here after 24 hours.
              </div>
            `
          ) : (
            myPosts.length > 0 ? `
              <div class="insta-posts-3col">
                ${myPosts.map(p => `
                  <div class="insta-grid-cell" onclick="document.getElementById('insta-archive-overlay').classList.add('hidden'); ProfileManager.openPostDetail('${p.id}');">
                    ${p.media_type === 'video'
                      ? `<video src="${p.media_url}" preload="metadata" muted playsinline></video>`
                      : `<img src="${p.media_url}" alt="Archived Post" />`}
                  </div>
                `).join('')}
              </div>
            ` : `
              <div style="padding:28px 16px; text-align:center; color:rgba(255,255,255,0.55); font-size:13px; border:1px dashed rgba(255,255,255,0.12); border-radius:12px;">
                🖼️ No posts yet.
              </div>
            `
          )}
        </div>
      </div>
    `;
    overlay.classList.remove('hidden');
  }

  // ── Public API ──
  window.ProfileManager = {
    openMyProfile,
    openUserProfile,
    closeProfile,
    openEditProfile,
    saveEditedProfile,
    handleAvatarUpload,
    openCreatePost,
    handlePostMediaUpload,
    submitNewPost,
    setPostKind,
    setPostAspectRatio,
    setPostFilter,
    appendCaptionEmoji,
    setQuickLocation,
    deletePost,
    openPostDetail,
    likePost,
    toggleSavePost,
    openArchiveModal,
    submitComment,
    switchTab,
    toggleFollow,
    confirmUnfollow,
    removeFollower,
    openUnfollowSheet,
    closeUnfollowSheet,
    executeUnfollow,
    openRemoveFollowerSheet,
    closeRemoveFollowerSheet,
    executeRemoveFollower,
    openFollowersModal,
    openFollowingModal,
    closeSocialListModal,
    switchSocialTab,
    filterSocialList,
    scrollToPosts,
    messageUser,
    shareProfile,
    openSettings,
    openCreateHighlightModal,
    openEditHighlightModal,
    closeCreateHighlightModal,
    triggerHighlightCoverPicker,
    triggerHighlightMediaUpload,
    toggleStorySelectForHighlight,
    stepTwoHighlightModal,
    stepOneHighlightModal,
    submitCreateHighlight,
    viewHighlight,
    addStoryToHighlight,
    createHighlightWithStory,
    deleteHighlight,
    removeStoryFromHighlight,
    getUserHighlights,
    cancelFollowRequest,
    acceptFollowRequest,
    rejectFollowRequest,
    syncFollowRequests,
    // Instagram Avatar & Notes Public Methods
    handleAvatarClick,
    openAvatarActionSheet,
    closeAvatarActionSheet,
    triggerAvatarFilePicker,
    handleDirectAvatarUpload,
    triggerAddStoryFromAvatar,
    viewMyStoryFromAvatar,
    viewProfilePhotoFromAvatar,
    openProfilePhotoViewer,
    removeProfileAvatar,
    handleNoteBubbleClick,
    openNoteComposer,
    closeNoteComposer,
    handleNoteInput,
    shareThoughtNote,
    openNoteOptionsSheet,
    closeNoteOptionsSheet,
    openNoteComposerFromOptions,
    deleteThoughtNote
  };
})();
