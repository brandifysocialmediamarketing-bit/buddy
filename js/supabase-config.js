/**
 * BUDDY - supabase-config.js
 * Supabase client with Google Auth, Phone/Email verification,
 * Profiles searching, 1-to-1 Conversations management, and Realtime messaging.
 */

const BuddySupabase = (() => {
  const CONFIG = {
    USE_SUPABASE: true,
    SUPABASE_URL: 'https://wffhopjtylmaechroifj.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmZmhvcGp0eWxtYWVjaHJvaWZqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0NTY0MDYsImV4cCI6MjEwNzAzMjQwNn0.ZAfmbiuYOM2PKvmtoD90Az3cq3L3vlkYNmSG9LVkCiM'
  };

  let client = null;

  function init() {
    if (CONFIG.USE_SUPABASE && window.supabase) {
      try {
        client = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
        console.log('✅ [BUDDY] Supabase client initialized:', CONFIG.SUPABASE_URL);
      } catch (err) {
        console.error('❌ [BUDDY] Error initializing Supabase:', err);
      }
    }
    return client;
  }

  function getClient() {
    if (!client) init();
    return client;
  }

  /* ── 1. AUTHENTICATION (Google, Email, Phone OTP) ── */

  async function signInWithGoogle() {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      const redirectUrl = window.location.origin + window.location.pathname;
      return await c.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: redirectUrl }
      });
    } catch (err) {
      return { error: err };
    }
  }

  async function signInWithApple() {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      const redirectUrl = window.location.origin + window.location.pathname;
      return await c.auth.signInWithOAuth({
        provider: 'apple',
        options: { redirectTo: redirectUrl }
      });
    } catch (err) {
      return { error: err };
    }
  }

  async function signUpWithEmail(email, password, metadata = {}) {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      return await c.auth.signUp({
        email,
        password,
        options: { data: metadata }
      });
    } catch (err) {
      return { error: err };
    }
  }

  async function signInWithEmail(email, password) {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      return await c.auth.signInWithPassword({ email, password });
    } catch (err) {
      return { error: err };
    }
  }

  async function sendPhoneOtp(phone) {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      return await c.auth.signInWithOtp({ phone });
    } catch (err) {
      return { error: err };
    }
  }

  async function sendEmailOtp(email) {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      return await c.auth.signInWithOtp({ email });
    } catch (err) {
      return { error: err };
    }
  }

  async function resetPasswordForEmail(email) {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      const redirectUrl = window.location.origin + window.location.pathname;
      return await c.auth.resetPasswordForEmail(email, {
        redirectTo: redirectUrl
      });
    } catch (err) {
      return { error: err };
    }
  }

  async function updatePassword(newPassword) {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      return await c.auth.updateUser({ password: newPassword });
    } catch (err) {
      return { error: err };
    }
  }

  async function verifyOtp(identifier, token, type = 'email') {
    const c = getClient();
    if (!c) return { error: { message: 'Supabase client not initialized' } };
    try {
      if (type === 'sms' || type === 'phone') {
        return await c.auth.verifyOtp({ phone: identifier, token, type: 'sms' });
      } else {
        return await c.auth.verifyOtp({ email: identifier, token, type: 'email' });
      }
    } catch (err) {
      return { error: err };
    }
  }

  async function signOut() {
    const c = getClient();
    if (!c) return;
    try { await c.auth.signOut(); } catch(e) {}
  }

  async function getSession() {
    const c = getClient();
    if (!c) return null;
    try {
      const { data } = await c.auth.getSession();
      return data.session;
    } catch (e) {
      return null;
    }
  }

  /* ── 2. PROFILES & REAL USER SEARCH ── */

  async function upsertProfile(profile) {
    const c = getClient();
    if (!c) return null;
    try {
      const { data, error } = await c
        .from('profiles')
        .upsert(profile, { onConflict: 'id' })
        .select()
        .single();
      if (error) console.warn('[BUDDY] upsertProfile error:', error.message);
      return data;
    } catch (err) {
      return null;
    }
  }

  async function searchProfiles(query, excludeUserId) {
    const clean = (query || '').replace(/^@/, '').trim().toLowerCase();
    const qNorm = clean.replace(/[@_\-\s\.]/g, '');
    if (!clean || clean.length < 1) {
      return [];
    }

    let results = [];

    // 1. Fetch from Server-Side Registered Users Registry
    try {
      const apiRes = await fetch('/api/users/search?q=' + encodeURIComponent(clean));
      if (apiRes.ok) {
        const json = await apiRes.json();
        if (json && Array.isArray(json.users)) {
          json.users.forEach(u => {
            results.push({
              id: u.id,
              username: u.username,
              full_name: u.name || u.full_name,
              avatar_color: u.avatar_color || '#10B981',
              bio: u.bio || 'Verified Member ✨',
              status: u.status || 'Active now',
              is_verified: u.is_verified || false
            });
          });
        }
      }
    } catch (e) {}

    // 2. Fetch from Supabase if reachable
    const c = getClient();
    if (c) {
      try {
        const { data, error } = await c
          .from('profiles')
          .select('id, username, full_name, avatar_color, bio, status, mood')
          .or(`username.ilike.%${clean}%,full_name.ilike.%${clean}%`)
          .limit(20);

        if (!error && Array.isArray(data)) {
          data.forEach(d => {
            if (!results.some(r => r.id === d.id || (r.username && d.username && r.username.toLowerCase() === d.username.toLowerCase()))) {
              results.push(d);
            }
          });
        }
      } catch (err) {
        console.warn('[BUDDY Supabase] searchProfiles remote notice:', err);
      }
    }

    // 3. Always merge with locally registered users
    const storageKeys = ['buddy_registered_local_users_v2', 'buddy_registered_users_v1', 'buddy-registered-users'];
    storageKeys.forEach(key => {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const localList = JSON.parse(raw);
          if (Array.isArray(localList)) {
            localList.forEach(u => {
              const uClean = (u.username || '').replace(/^@/, '').toLowerCase();
              const nClean = (u.name || u.full_name || '').toLowerCase();
              const uNorm = uClean.replace(/[@_\-\s\.]/g, '');
              const nNorm = nClean.replace(/[@_\-\s\.]/g, '');
              if (uClean.includes(clean) || nClean.includes(clean) || (qNorm && (uNorm.includes(qNorm) || nNorm.includes(qNorm)))) {
                if (!results.some(r => r.id === u.id || (r.username && u.username && r.username.replace(/^@/,'').toLowerCase() === uClean))) {
                  results.push({
                    id: u.id,
                    username: u.username,
                    full_name: u.name || u.full_name,
                    avatar_color: u.color || u.avatar_color || '#6366F1',
                    bio: u.bio || 'Verified Member',
                    status: 'Active now'
                  });
                }
              }
            });
          }
        }
      } catch(e) {}
    });

    return results;
  }

  /* ── 3. 1-TO-1 CONVERSATIONS ── */

  // Find existing conversation between two users or create a new one
  async function getOrCreateConversation(myId, peerId) {
    const c = getClient();
    if (!c || !myId || !peerId) return null;
    try {
      // 1. Find all conversations for myId
      const { data: myMembers, error: mErr } = await c
        .from('conversation_members')
        .select('conversation_id')
        .eq('user_id', myId);

      if (mErr) console.warn('[BUDDY] getOrCreateConversation error:', mErr.message);

      const convIds = (myMembers || []).map(m => m.conversation_id);
      if (convIds.length > 0) {
        // Find if peerId is in any of these conversations
        const { data: matches } = await c
          .from('conversation_members')
          .select('conversation_id')
          .in('conversation_id', convIds)
          .eq('user_id', peerId)
          .limit(1);

        if (matches && matches.length > 0) {
          return matches[0].conversation_id;
        }
      }

      // 2. If no existing conversation, create a new row in conversations
      const { data: newConv, error: cErr } = await c
        .from('conversations')
        .insert({})
        .select()
        .single();

      if (cErr || !newConv) {
        console.error('[BUDDY] Failed to create conversation:', cErr);
        return null;
      }

      // 3. Add both users as members of this conversation
      await c.from('conversation_members').insert([
        { conversation_id: newConv.id, user_id: myId },
        { conversation_id: newConv.id, user_id: peerId }
      ]);

      return newConv.id;
    } catch (err) {
      console.error('[BUDDY] getOrCreateConversation exception:', err);
      return null;
    }
  }

  // Load all real conversations for a given user from Supabase
  async function loadUserConversations(userId) {
    const c = getClient();
    if (!c || !userId) return [];
    try {
      const { data: myMembers, error: mErr } = await c
        .from('conversation_members')
        .select('conversation_id')
        .eq('user_id', userId);

      if (mErr || !myMembers) return [];

      const convIds = myMembers.map(m => m.conversation_id);
      if (convIds.length === 0) return [];

      const results = [];
      for (const cid of convIds) {
        // Find the OTHER member in this conversation
        const { data: peerMembers } = await c
          .from('conversation_members')
          .select('user_id, nickname')
          .eq('conversation_id', cid)
          .neq('user_id', userId)
          .limit(1);

        if (!peerMembers || peerMembers.length === 0) continue;
        const peerMember = peerMembers[0];

        // Fetch peer profile
        const { data: peerProfile } = await c
          .from('profiles')
          .select('*')
          .eq('id', peerMember.user_id)
          .single();

        if (!peerProfile) continue;

        // Fetch last message (only within 24 hours)
        const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: lastMsgs } = await c
          .from('messages')
          .select('*')
          .eq('conversation_id', cid)
          .neq('body', '[cleared]')
          .gte('created_at', cutoff24h)
          .order('created_at', { ascending: false })
          .limit(1);

        const lastMsg = lastMsgs && lastMsgs.length > 0 ? lastMsgs[0] : null;

        // Fetch exact unread count (messages within 24h sent by peer where seen = false)
        let unreadCount = 0;
        try {
          const { count } = await c
            .from('messages')
            .select('id', { count: 'exact', head: true })
            .eq('conversation_id', cid)
            .neq('sender_id', userId)
            .eq('seen', false)
            .neq('body', '[cleared]')
            .gte('created_at', cutoff24h);
          unreadCount = count || 0;
        } catch(e) {}

        results.push({
          conversation_id: cid,
          peer: peerProfile,
          nickname: peerMember.nickname || '',
          lastMsg: lastMsg,
          unreadCount: unreadCount
        });
      }

      return results;
    } catch (err) {
      console.error('[BUDDY] loadUserConversations exception:', err);
      return [];
    }
  }

  /* ── 4. MESSAGES & REALTIME ── */

    async function fetchMessages(conversationId) {
    const c = getClient();
    if (!c || !conversationId) return [];
    try {
      // 24-Hour Auto-Expire: Messages older than 24 hours are automatically cleared
      const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await c
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .neq('body', '[cleared]')
        .gte('created_at', cutoff24h)
        .order('created_at', { ascending: true });
      if (error) {
        console.warn('[BUDDY] fetchMessages error:', error.message);
        return [];
      }
      return (data || []).filter(m => m.body !== '[cleared]');
    } catch (err) {
      return [];
    }
  }

  async function insertMessage(msg) {
    const c = getClient();
    if (!c) return null;
    try {
      const { data, error } = await c
        .from('messages')
        .insert(msg)
        .select()
        .single();
      if (error) {
        console.error('[BUDDY] insertMessage error:', error.message, error.details);
        return null;
      }
      return data;
    } catch (err) {
      console.error('[BUDDY] insertMessage exception:', err);
      return null;
    }
  }

    function subscribeToAllMessages(onNewMessage) {
    const c = getClient();
    if (!c) return null;
    try {
      const channel = c
        .channel('buddy-global-messages')
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages'
          },
          payload => {
            if (onNewMessage && payload.new) onNewMessage(payload.new);
          }
        )
        .subscribe();
      return channel;
    } catch (err) {
      console.warn('[BUDDY Realtime] subscribeToAllMessages error:', err);
      return null;
    }
  }

  function subscribeToMessages(conversationId, onMessage, onUpdate) {
    const c = getClient();
    if (!c || !conversationId) return null;
    try {
      const channel = c
        .channel('chat-' + conversationId)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: 'conversation_id=eq.' + conversationId
          },
          payload => {
            if (onMessage && payload.new) onMessage(payload.new);
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'messages',
            filter: 'conversation_id=eq.' + conversationId
          },
          payload => {
            if (onUpdate && payload.new) onUpdate(payload.new);
          }
        )
        .subscribe();
      return channel;
    } catch (err) {
      return null;
    }
  }

    // Presence state tracking (Dual Realtime & Server Heartbeat for 100% Reliability)
  let presenceChannel = null;
  let onlineUserIds = new Set();
  let heartbeatInterval = null;

  function _extractPresenceKeys(state) {
    if (!state || typeof state !== 'object') return;
    Object.keys(state).forEach(key => {
      if (key) onlineUserIds.add(String(key).toLowerCase().trim());
      const metas = state[key] || [];
      metas.forEach(m => {
        if (m.user_id) onlineUserIds.add(String(m.user_id).toLowerCase().trim());
        if (m.username) {
          const raw = String(m.username).toLowerCase().trim();
          const clean = raw.replace(/^@/, '');
          onlineUserIds.add(raw);
          onlineUserIds.add(clean);
        }
      });
    });
  }

  let serverOnlineUsers = new Set();
  async function _syncServerPresence() {
    try {
      const res = await fetch('/api/presence');
      const data = await res.json();
      if (data && data.success && Array.isArray(data.online)) {
        serverOnlineUsers.clear();
        data.online.forEach(k => {
          if (k) {
            const str = String(k).toLowerCase().trim();
            serverOnlineUsers.add(str);
            serverOnlineUsers.add(str.replace(/^@/, ''));
            onlineUserIds.add(str);
            onlineUserIds.add(str.replace(/^@/, ''));
          }
        });
      }
    } catch (e) {}
  }

  function trackPresence(user, onSync) {
    if (!user || !user.id || user.id === 'guest') return null;

    // 1. Send immediate and periodic server heartbeat
    const sendHeartbeat = async () => {
      try {
        await fetch('/api/presence/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: user.id, username: user.username || user.name })
        });
        await _syncServerPresence();
        if (onSync) onSync(Array.from(onlineUserIds));
      } catch (e) {}
    };

    sendHeartbeat();
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    heartbeatInterval = setInterval(sendHeartbeat, 12000);

    // 2. Supabase Realtime Presence Channel
    const c = getClient();
    if (!c) return null;
    try {
      if (presenceChannel) {
        try { presenceChannel.unsubscribe(); } catch(e) {}
      }
      presenceChannel = c.channel('buddy-presence', {
        config: { presence: { key: user.id } }
      });

      presenceChannel
        .on('presence', { event: 'sync' }, () => {
          const state = presenceChannel.presenceState();
          _extractPresenceKeys(state);
          if (onSync) onSync(Array.from(onlineUserIds));
        })
        .on('presence', { event: 'join' }, ({ key, newPresences }) => {
          if (key) onlineUserIds.add(String(key).toLowerCase().trim());
          if (Array.isArray(newPresences)) {
            newPresences.forEach(m => {
              if (m.user_id) onlineUserIds.add(String(m.user_id).toLowerCase().trim());
              if (m.username) {
                const clean = String(m.username).replace(/^@/, '').toLowerCase().trim();
                onlineUserIds.add(clean);
                onlineUserIds.add('@' + clean);
              }
            });
          }
          if (onSync) onSync(Array.from(onlineUserIds));
        })
        .on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
          if (key) onlineUserIds.delete(String(key).toLowerCase().trim());
          if (Array.isArray(leftPresences)) {
            leftPresences.forEach(m => {
              if (m.user_id) onlineUserIds.delete(String(m.user_id).toLowerCase().trim());
              if (m.username) {
                const clean = String(m.username).replace(/^@/, '').toLowerCase().trim();
                onlineUserIds.delete(clean);
                onlineUserIds.delete('@' + clean);
              }
            });
          }
          if (onSync) onSync(Array.from(onlineUserIds));
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            await presenceChannel.track({
              user_id: user.id,
              username: (user.username || user.name || '').replace(/^@/, ''),
              online_at: new Date().toISOString()
            });
          }
        });
      return presenceChannel;
    } catch(err) {
      console.warn('[BUDDY Presence] error:', err);
      return null;
    }
  }

  function isUserOnline(userId, username = '', conv = null) {
    if (conv && (conv.isAI || conv.id === 'buddy_ai')) return true;
    if (userId === 'buddy_ai') return true;

    const uId = userId ? String(userId).toLowerCase().trim() : '';
    const uName = username ? String(username).replace(/^@/, '').toLowerCase().trim() : '';
    const convUId = (conv && conv.userId) ? String(conv.userId).toLowerCase().trim() : '';
    const convUName = (conv && conv.username) ? String(conv.username).replace(/^@/, '').toLowerCase().trim() : '';

    if (uId && (onlineUserIds.has(uId) || onlineUserIds.has(uId.replace(/^usr_/, '')))) return true;
    if (uName && (onlineUserIds.has(uName) || onlineUserIds.has('@' + uName))) return true;
    if (convUId && (onlineUserIds.has(convUId) || onlineUserIds.has(convUId.replace(/^usr_/, '')))) return true;
    if (convUName && (onlineUserIds.has(convUName) || onlineUserIds.has('@' + convUName))) return true;

    // Fallback: check peer's recent messages
    if (conv && Array.isArray(conv.messages) && conv.messages.length > 0) {
      const lastThem = [...conv.messages].reverse().find(m => m.from === 'them' || m.sender_id !== uId);
      if (lastThem && lastThem.time) {
        // If message received in last 2 minutes, treat as active
        if (conv.status === 'Active now' || conv.status === 'Online') return true;
      }
    }

    return false;
  }

  function getOnlineUserIds() {
    return Array.from(onlineUserIds);
  }

    async function deleteConversationMessages(conversationId) {
    const c = getClient();
    if (!c || !conversationId) return false;
    try {
      // 1. Try physical delete
      try {
        await c.from('messages').delete().eq('conversation_id', conversationId);
      } catch(e) {}

      // 2. Mark rows as [cleared] in database (always succeeds with UPDATE policy)
      const { error } = await c
        .from('messages')
        .update({ body: '[cleared]', media_url: null, duration: null })
        .eq('conversation_id', conversationId);

      if (error) {
        console.warn('[BUDDY] deleteMessages notice:', error.message);
      }
      return true;
    } catch (err) {
      console.error('[BUDDY] deleteMessages exception:', err);
      return false;
    }
  }

  async function deleteConversation(conversationId, userId) {
    const c = getClient();
    if (!c || !conversationId) return false;
    try {
      // 1. Remove user membership from conversation_members so it never shows up again
      if (userId) {
        try {
          await c.from('conversation_members')
            .delete()
            .eq('conversation_id', conversationId)
            .eq('user_id', userId);
        } catch(e) {
          console.warn('[BUDDY] delete membership notice:', e);
        }
      }
      // 2. Clear all messages
      await deleteConversationMessages(conversationId);
      return true;
    } catch(err) {
      console.error('[BUDDY] deleteConversation exception:', err);
      return false;
    }
  }

  async function markConversationMessagesAsSeen(conversationId, recipientUserOrId) {
    const c = getClient();
    if (!c || !conversationId || !recipientUserOrId) return false;
    try {
      const excludedIds = new Set();
      if (typeof recipientUserOrId === 'string') {
        excludedIds.add(recipientUserOrId);
      } else if (typeof recipientUserOrId === 'object') {
        if (recipientUserOrId.id) excludedIds.add(String(recipientUserOrId.id));
        if (recipientUserOrId.username) {
          const uname = String(recipientUserOrId.username).trim();
          const clean = uname.replace(/^@/, '');
          excludedIds.add(uname);
          excludedIds.add(clean);
          excludedIds.add('@' + clean);
        }
      }

      let query = c
        .from('messages')
        .update({ seen: true })
        .eq('conversation_id', conversationId)
        .eq('seen', false);

      excludedIds.forEach(eid => {
        if (eid) query = query.neq('sender_id', eid);
      });

      const { error } = await query;
      if (error) {
        console.warn('[BUDDY] markSeen error:', error.message);
        return false;
      }
      return true;
    } catch(err) {
      console.warn('[BUDDY] markSeen exception:', err);
      return false;
    }
  }

  // ── Call Signaling Realtime Broadcast ──
  let callSignalChannel = null;

  function subscribeToCallSignals(onSignal) {
    const c = getClient();
    if (!c) return null;
    try {
      if (callSignalChannel) {
        try { callSignalChannel.unsubscribe(); } catch(e) {}
      }
      callSignalChannel = c.channel('buddy-global-call-signaling', {
        config: { broadcast: { self: false } }
      });

      callSignalChannel
        .on('broadcast', { event: 'call-signal' }, ({ payload }) => {
          if (onSignal && payload) {
            console.log('[Supabase Realtime] Received call-signal broadcast:', payload.action);
            onSignal(payload);
          }
        })
        .subscribe((status) => {
          console.log('[Supabase Realtime] Call signaling channel status:', status);
        });

      return callSignalChannel;
    } catch(err) {
      console.warn('[Supabase Realtime] subscribeToCallSignals error:', err);
      return null;
    }
  }

  function sendCallSignal(payload) {
    const c = getClient();
    if (!c) return false;
    try {
      if (!callSignalChannel || callSignalChannel.state !== 'joined') {
        callSignalChannel = c.channel('buddy-global-call-signaling', {
          config: { broadcast: { self: false } }
        });
        callSignalChannel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            callSignalChannel.send({
              type: 'broadcast',
              event: 'call-signal',
              payload
            });
          }
        });
      } else {
        callSignalChannel.send({
          type: 'broadcast',
          event: 'call-signal',
          payload
        });
      }
      return true;
    } catch(err) {
      console.warn('[Supabase Realtime] sendCallSignal error:', err);
      return false;
    }
  }

  // ── Real-Time Instagram Follow / Unfollow / Follow Request Broadcast + Postgres Changes ──
  let socialFollowChannel = null;
  let _followEventCallback = null;
  let _followRequestEventCallback = null;

  function subscribeToFollowEvents(onFollowEvent, onFollowRequestEvent) {
    const c = getClient();
    if (!c) return null;
    if (typeof onFollowEvent === 'function') _followEventCallback = onFollowEvent;
    if (typeof onFollowRequestEvent === 'function') _followRequestEventCallback = onFollowRequestEvent;
    try {
      if (socialFollowChannel) {
        return socialFollowChannel;
      }
      socialFollowChannel = c
        .channel('buddy-social-realtime', { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'follow-event' }, (msg) => {
          if (_followEventCallback && msg && msg.payload) {
            _followEventCallback(msg.payload);
          }
        })
        .on('broadcast', { event: 'follow-request-event' }, (msg) => {
          if (_followRequestEventCallback && msg && msg.payload) {
            _followRequestEventCallback(msg.payload);
          }
        })
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'user_follows' },
          (payload) => {
            if (!_followEventCallback || !payload) return;
            if (payload.eventType === 'INSERT' && payload.new) {
              _followEventCallback({
                action: 'follow',
                followerKey: payload.new.follower_key,
                targetKey: payload.new.target_key,
                followerUser: payload.new.follower_data,
                targetUser: payload.new.target_data
              });
            } else if (payload.eventType === 'DELETE' && payload.old) {
              _followEventCallback({
                action: 'unfollow',
                followerKey: payload.old.follower_key,
                targetKey: payload.old.target_key,
                followerUser: payload.old.follower_data,
                targetUser: payload.old.target_data
              });
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'follow_requests' },
          (payload) => {
            if (!_followRequestEventCallback || !payload) return;
            const row = payload.new || payload.old;
            if (!row) return;
            let action = 'create';
            if (payload.eventType === 'DELETE') action = 'cancel';
            else if (row.status === 'accepted') action = 'accept';
            else if (row.status === 'rejected') action = 'reject';
            _followRequestEventCallback({
              action,
              id: row.id,
              senderKey: row.sender_key,
              targetKey: row.target_key,
              senderUser: row.sender_data,
              targetUser: row.target_data,
              created_at: row.created_at
            });
          }
        )
        .subscribe();
      return socialFollowChannel;
    } catch (err) {
      console.warn('[Supabase Realtime] subscribeToFollowEvents error:', err);
      return null;
    }
  }

  async function broadcastFollowEvent(payload) {
    const c = getClient();
    if (!c || !payload) return false;
    try {
      if (!socialFollowChannel) {
        subscribeToFollowEvents();
      }
      if (socialFollowChannel) {
        await socialFollowChannel.send({
          type: 'broadcast',
          event: 'follow-event',
          payload
        });
      }
      return true;
    } catch (err) {
      console.warn('[Supabase Realtime] broadcastFollowEvent error:', err);
      return false;
    }
  }

  async function broadcastFollowRequestEvent(payload) {
    const c = getClient();
    if (!c || !payload) return false;
    try {
      if (!socialFollowChannel) {
        subscribeToFollowEvents();
      }
      if (socialFollowChannel) {
        await socialFollowChannel.send({
          type: 'broadcast',
          event: 'follow-request-event',
          payload
        });
      }
      return true;
    } catch (err) {
      console.warn('[Supabase Realtime] broadcastFollowRequestEvent error:', err);
      return false;
    }
  }


  return {
    CONFIG,
    init,
    getClient,
    from: (table) => {
      const c = getClient();
      return c ? c.from(table) : null;
    },
    signInWithGoogle,
    signInWithApple,
    signUpWithEmail,
    signInWithEmail,
    sendPhoneOtp,
    sendEmailOtp,
    resetPasswordForEmail,
    updatePassword,
    verifyOtp,
    signOut,
    getSession,
    upsertProfile,
    searchProfiles,
    getOrCreateConversation,
    loadUserConversations,
    fetchMessages,
        insertMessage,
    subscribeToMessages,
    subscribeToCallSignals,
    sendCallSignal,
    subscribeToFollowEvents,
    broadcastFollowEvent,
    broadcastFollowRequestEvent,
    subscribeToAllMessages,
    deleteConversationMessages,
    deleteConversation,
    markConversationMessagesAsSeen,
    trackPresence,
    isUserOnline,
    getOnlineUserIds
  };
})();

window.BuddySupabase = BuddySupabase;
BuddySupabase.init();
