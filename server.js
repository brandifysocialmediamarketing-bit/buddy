const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = 3456;
const ROOT = path.resolve(__dirname);

const MIME = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
  ico: 'image/x-icon'
};

// Helper: Resolve webpage or short link (like Pinterest pin.it) to direct image URL
function resolveImageUrl(rawUrl, callback, depth = 0) {
  if (depth > 6) return callback(new Error('Too many redirects'));

  let target;
  try {
    target = new URL(rawUrl);
  } catch (e) {
    return callback(new Error('Invalid URL'));
  }

  const client = target.protocol === 'https:' ? https : http;
  const options = {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9'
    }
  };

  const req = client.get(target, options, (res) => {
    // 1. Follow HTTP Redirects (301, 302, 307, 308)
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      let nextUrl = res.headers.location;
      if (nextUrl.startsWith('/')) {
        nextUrl = target.origin + nextUrl;
      }
      return resolveImageUrl(nextUrl, callback, depth + 1);
    }

    const contentType = (res.headers['content-type'] || '').toLowerCase();

    // 2. Direct Image Content
    if (contentType.startsWith('image/')) {
      return callback(null, rawUrl);
    }

    // 3. Webpage HTML: Parse for image metadata (Pinterest, Instagram, OpenGraph, etc.)
    let body = '';
    res.setEncoding('utf8');
    res.on('data', chunk => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) req.destroy();
    });

    res.on('end', () => {
      // Check og:image or twitter:image
      const ogMatch = body.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
        body.match(/content=["']([^"']+)["']\s+property=["']og:image["']/i) ||
        body.match(/<meta\s+name=["']twitter:image["']\s+content=["']([^"']+)["']/i);

      // Look for Pinterest original / high-res pinimg
      const pinImgOriginal = body.match(/https:\/\/[^"'\s]+\.pinimg\.com\/originals\/[^"'\s]+\.(jpg|jpeg|png|webp)/i);
      const pinImg736 = body.match(/https:\/\/[^"'\s]+\.pinimg\.com\/736x\/[^"'\s]+\.(jpg|jpeg|png|webp)/i);
      const pinImgGeneral = body.match(/https:\/\/[^"'\s]+\.pinimg\.com\/[^"'\s]+\.(jpg|jpeg|png|webp)/i);

      let found = null;
      if (pinImgOriginal) {
        found = pinImgOriginal[0];
      } else if (ogMatch && ogMatch[1] && !ogMatch[1].includes('favicon') && !ogMatch[1].includes('logo')) {
        found = ogMatch[1];
      } else if (pinImg736) {
        found = pinImg736[0];
      } else if (pinImgGeneral) {
        found = pinImgGeneral[0];
      }

      if (found) {
        found = found.replace(/&amp;/g, '&');
        return callback(null, found);
      }

      callback(new Error('Could not find image in page'));
    });
  });

  req.on('error', (err) => callback(err));
}

const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const APP_VERSION = 'v228';
const BUILD_TIMESTAMP = Date.now();

// Live Reload Clients
let sseClients = [];

// Live User Presence Map (key -> { lastSeen, userId, username })
const LIVE_ONLINE_USERS = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of LIVE_ONLINE_USERS.entries()) {
    if (now - val.lastSeen > 35000) {
      LIVE_ONLINE_USERS.delete(key);
    }
  }
}, 10000);

// Watch directory for automatic live reload & cloud git sync (Local development only)
let reloadTimer = null;
let gitSyncTimer = null;
let isSyncing = false;

if (!isVercel) {
  try {
    fs.watch(ROOT, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const norm = filename.replace(/\\/g, '/').toLowerCase();
      // Do NOT reload for data storage, json files, logs, node_modules, or .git
      if (
        norm.includes('node_modules') ||
        norm.includes('.git') ||
        norm.includes('data/') ||
        norm.startsWith('data') ||
        norm.endsWith('.json') ||
        norm.endsWith('.log') ||
        norm.endsWith('.tmp')
      ) {
        return;
      }

      // 1. Instant local live-reload
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        console.log(`[BUDDY Live-Reload] Change detected in ${filename}, updating connected apps...`);
        sseClients.forEach(client => {
          try { client.write('data: reload\n\n'); } catch (e) { }
        });
      }, 200);

      // 2. Debounced auto git commit & push to GitHub & Vercel live production (3s debounce)
      clearTimeout(gitSyncTimer);
      gitSyncTimer = setTimeout(() => {
        if (isSyncing) return;
        isSyncing = true;
        console.log(`[BUDDY Auto-Sync] File saved (${filename}). Auto-pushing to live app...`);
        const { exec } = require('child_process');
        exec(`git -C "${ROOT}" add -A && git -C "${ROOT}" commit -m "Auto-sync update: ${filename}" && git -C "${ROOT}" push origin main`, (err, stdout, stderr) => {
          isSyncing = false;
          if (err) {
            console.warn('[BUDDY Auto-Sync] Notice:', err.message);
          } else {
            console.log('[BUDDY Auto-Sync] ✅ Successfully pushed to GitHub & Vercel live production!');
          }
        });
      }, 3500);
    });
  } catch (e) {
    console.warn('[BUDDY] fs.watch notice:', e.message);
  }
}

// ── UNIVERSAL REQUEST BODY HELPER (Works in Local Node & Vercel Serverless) ──
function getRequestBody(req, callback) {
  // If Vercel or intermediate middleware already parsed req.body
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') {
      return callback(null, req.body);
    }
    if (typeof req.body === 'string') {
      try {
        return callback(null, JSON.parse(req.body));
      } catch (err) {
        return callback(err, null);
      }
    }
  }

  // Otherwise read raw stream
  let raw = '';
  req.on('data', chunk => raw += chunk);
  req.on('end', () => {
    if (!raw) return callback(null, {});
    try {
      const parsed = JSON.parse(raw);
      callback(null, parsed);
    } catch (err) {
      callback(err, null);
    }
  });
  req.on('error', err => callback(err, null));
}

// ── GAMES DATA STORE & API (Don't Block Me & Future Games) ──
const QUIZZES_FILE = isVercel
  ? path.join('/tmp', 'games_quizzes.json')
  : path.join(ROOT, 'data', 'games_quizzes.json');

const SCRATCH_FILE = isVercel
  ? path.join('/tmp', 'games_scratch.json')
  : path.join(ROOT, 'data', 'games_scratch.json');

function loadQuizzes() {
  try {
    if (fs.existsSync(QUIZZES_FILE)) {
      return JSON.parse(fs.readFileSync(QUIZZES_FILE, 'utf8'));
    }
    // Seed initial quizzes data on Vercel from ROOT/data if available
    if (isVercel) {
      const seedFile = path.join(ROOT, 'data', 'games_quizzes.json');
      if (fs.existsSync(seedFile)) {
        const seedData = fs.readFileSync(seedFile, 'utf8');
        try { fs.writeFileSync(QUIZZES_FILE, seedData, 'utf8'); } catch (e) { }
        return JSON.parse(seedData);
      }
    }
  } catch (e) {
    console.warn('Error reading quizzes file:', e);
  }
  return {};
}

function saveQuizzes(quizzes) {
  try {
    const dir = path.dirname(QUIZZES_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(QUIZZES_FILE, JSON.stringify(quizzes, null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving quizzes file:', e);
  }
}

function loadScratchCards() {
  try {
    if (fs.existsSync(SCRATCH_FILE)) {
      return JSON.parse(fs.readFileSync(SCRATCH_FILE, 'utf8'));
    }
  } catch (e) { }
  return {};
}

function saveScratchCards(cards) {
  try {
    const dir = path.dirname(SCRATCH_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SCRATCH_FILE, JSON.stringify(cards, null, 2), 'utf8');
  } catch (e) { }
}

// Handler for /api/games/quiz
function handleGamesApi(req, res, reqPath, parsedUrl) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  // 0a. Create a Secret Romantic Scratch Card
  if (reqPath === '/api/games/scratch' && req.method === 'POST') {
    getRequestBody(req, async (err, payload) => {
      try {
        if (err || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid payload' }));
        }
        const { senderName, partnerName, surpriseTitle, surpriseDesc, category } = payload;
        const cardId = 'sc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const cards = loadScratchCards();
        cards[cardId] = {
          id: cardId,
          senderName: (senderName || 'Your Love').slice(0, 25).trim(),
          partnerName: (partnerName || 'Partner').slice(0, 25).trim(),
          surpriseTitle: surpriseTitle || 'Romantic Surprise 💖',
          surpriseDesc: surpriseDesc || '1 Free Romantic Date Night',
          category: category || 'romantic',
          createdAt: Date.now()
        };
        saveScratchCards(cards);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, cardId, card: cards[cardId] }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return true;
  }

  // 0b. Get Scratch Card by ID
  if (reqPath === '/api/games/scratch' && req.method === 'GET') {
    const cardId = parsedUrl.searchParams.get('id');
    if (!cardId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing card id' }));
    }
    const cards = loadScratchCards();
    const card = cards[cardId];
    if (!card) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Card not found' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, card }));
  }

  // 1. Create a new Quiz
  if (reqPath === '/api/games/quiz' && req.method === 'POST') {
    getRequestBody(req, async (err, payload) => {
      try {
        if (err || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
        }
        const { creatorName, questions, creatorAnswers, gameType, partnerName } = payload;
        if (!creatorName || !Array.isArray(questions) || questions.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid quiz payload' }));
        }

        const prefix = (gameType === 'couple-match') ? 'cm_' : 'q_';
        const quizId = prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const adminKey = 'adm_' + Math.random().toString(36).slice(2, 10);

        const quizzes = loadQuizzes();
        quizzes[quizId] = {
          id: quizId,
          adminKey,
          creatorName: creatorName.slice(0, 20).trim(),
          partnerName: partnerName ? partnerName.slice(0, 20).trim() : '',
          gameType: gameType || 'dont-block-me',
          questions,
          creatorAnswers: creatorAnswers || [],
          createdAt: Date.now(),
          attempts: []
        };
        saveQuizzes(quizzes);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          quizId,
          adminKey
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return true;
  }

  // 2. Get Quiz for friend playing
  if (reqPath === '/api/games/quiz' && req.method === 'GET') {
    const quizId = parsedUrl.searchParams.get('id');
    if (!quizId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing quiz id' }));
    }

    const quizzes = loadQuizzes();
    const quiz = quizzes[quizId];
    if (!quiz) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Quiz not found' }));
    }

    // Return quiz details for playing WITHOUT exposing answers upfront (preserves privacy)
    const sanitizedQuestions = (quiz.questions || []).map(q => ({
      id: q.id,
      title: q.title,
      options: q.options
    }));

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: true,
      quiz: {
        id: quiz.id,
        creatorName: quiz.creatorName,
        partnerName: quiz.partnerName || '',
        gameType: quiz.gameType || 'dont-block-me',
        questions: sanitizedQuestions,
        createdAt: quiz.createdAt
      }
    }));
  }

  // 2b. Check single answer for instant feedback without exposing remaining quiz answers
  if (reqPath === '/api/games/quiz/check-answer' && req.method === 'POST') {
    getRequestBody(req, async (err, payload) => {
      try {
        if (err || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
        }
        const { quizId, questionIndex, chosenIndex } = payload;
        const quizzes = loadQuizzes();
        const quiz = quizzes[quizId];
        if (!quiz) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Quiz not found' }));
        }

        const qIdx = Number(questionIndex);
        const cIdx = Number(chosenIndex);
        let correctIndex = undefined;
        if (Array.isArray(quiz.creatorAnswers) && quiz.creatorAnswers[qIdx] !== undefined) {
          correctIndex = quiz.creatorAnswers[qIdx];
        } else if (quiz.questions && quiz.questions[qIdx] && quiz.questions[qIdx].correctIndex !== undefined) {
          correctIndex = quiz.questions[qIdx].correctIndex;
        }

        const isMatch = (correctIndex !== undefined && cIdx === correctIndex);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          isMatch,
          correctIndex
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return true;
  }

  // 3. Friend submits Quiz attempt
  if (reqPath === '/api/games/quiz/submit' && req.method === 'POST') {
    getRequestBody(req, async (err, payload) => {
      try {
        if (err || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
        }
        const { quizId, playerName, score, totalQuestions, percentage, answers } = payload;
        if (!quizId || !playerName) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing quizId or playerName' }));
        }

        const quizzes = loadQuizzes();
        const quiz = quizzes[quizId];
        if (!quiz) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Quiz not found' }));
        }

        const attemptId = 'att_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const attempt = {
          attemptId,
          playerName: playerName.slice(0, 15).trim(),
          score: Number(score) || 0,
          totalQuestions: Number(totalQuestions) || 10,
          percentage: Number(percentage) || 0,
          answers: answers || [],
          timestamp: Date.now()
        };

        if (!Array.isArray(quiz.attempts)) quiz.attempts = [];
        quiz.attempts.push(attempt);
        saveQuizzes(quizzes);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, attemptId }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return true;
  }

  // 4. Creator Private Scoreboard (Requires adminKey)
  if (reqPath === '/api/games/quiz/scoreboard' && req.method === 'GET') {
    const quizId = parsedUrl.searchParams.get('id');
    const adminKey = parsedUrl.searchParams.get('key');

    if (!quizId || !adminKey) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing quiz id or private admin key' }));
    }

    const quizzes = loadQuizzes();
    const quiz = quizzes[quizId];
    if (!quiz) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Quiz not found' }));
    }

    if (quiz.adminKey !== adminKey) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unauthorized: Invalid admin key' }));
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: true,
      quiz: {
        id: quiz.id,
        creatorName: quiz.creatorName,
        partnerName: quiz.partnerName || '',
        gameType: quiz.gameType || 'dont-block-me',
        createdAt: quiz.createdAt,
        questions: quiz.questions,
        creatorAnswers: quiz.creatorAnswers,
        attempts: quiz.attempts || []
      }
    }));
  }

  // 5. Delete specific attempt from scoreboard
  if (reqPath === '/api/games/quiz/attempt' && req.method === 'DELETE') {
    const quizId = parsedUrl.searchParams.get('id');
    const adminKey = parsedUrl.searchParams.get('key');
    const attemptId = parsedUrl.searchParams.get('attemptId');

    if (!quizId || !adminKey || !attemptId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing parameters' }));
    }

    const quizzes = loadQuizzes();
    const quiz = quizzes[quizId];
    if (!quiz) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Quiz not found' }));
    }

    if (quiz.adminKey !== adminKey) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
    }

    quiz.attempts = (quiz.attempts || []).filter(a => a.attemptId !== attemptId);
    saveQuizzes(quizzes);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true }));
  }

  // 6. Delete entire quiz
  if (reqPath === '/api/games/quiz' && req.method === 'DELETE') {
    const quizId = parsedUrl.searchParams.get('id');
    const adminKey = parsedUrl.searchParams.get('key');

    if (!quizId || !adminKey) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing quiz id or admin key' }));
    }

    const quizzes = loadQuizzes();
    const quiz = quizzes[quizId];
    if (!quiz) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Quiz not found' }));
    }

    if (quiz.adminKey !== adminKey) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Unauthorized' }));
    }

    delete quizzes[quizId];
    saveQuizzes(quizzes);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true }));
  }

  return false;
}

// Global persistent signaling queue for WebRTC calling across multiple devices & tabs
const callSignalQueues = {}; // key: userId, value: [signals]

// ── REGISTERED USERS REGISTRY API (Cross-Device Search & Sync) ──
const USERS_REGISTRY_FILE = path.join(ROOT, 'data', 'registered-users.json');
function loadRegisteredUsers() {
  try {
    if (fs.existsSync(USERS_REGISTRY_FILE)) {
      return JSON.parse(fs.readFileSync(USERS_REGISTRY_FILE, 'utf8') || '[]');
    }
  } catch (e) { }
  return [];
}

function saveRegisteredUsers(users) {
  try {
    const dir = path.dirname(USERS_REGISTRY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(USERS_REGISTRY_FILE, JSON.stringify(users, null, 2), 'utf8');
    if (typeof scheduleAutoBackup === 'function') {
      scheduleAutoBackup('user_registry_update');
    }
  } catch (e) { }
}

// ── SOCIAL GRAPH: FOLLOWERS & FOLLOWING PERSISTENCE ──
const SOCIAL_GRAPH_FILE = path.join(ROOT, 'data', 'social-graph.json');
function loadSocialGraph() {
  try {
    if (fs.existsSync(SOCIAL_GRAPH_FILE)) {
      const data = JSON.parse(fs.readFileSync(SOCIAL_GRAPH_FILE, 'utf8'));
      if (data && typeof data === 'object') {
        data.followers = data.followers || {};
        data.following = data.following || {};
        return data;
      }
    }
  } catch (e) { }
  return { followers: {}, following: {} };
}

function saveSocialGraph(graph) {
  try {
    const dir = path.dirname(SOCIAL_GRAPH_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SOCIAL_GRAPH_FILE, JSON.stringify(graph, null, 2), 'utf8');
    if (typeof scheduleAutoBackup === 'function') {
      scheduleAutoBackup('social_graph_update');
    }
  } catch (e) { }
}

// ── FOLLOW REQUESTS PERSISTENCE (Private Accounts) ──
const FOLLOW_REQUESTS_FILE = process.env.VERCEL
  ? path.join('/tmp', 'follow-requests.json')
  : path.join(ROOT, 'data', 'follow-requests.json');

function loadFollowRequests() {
  try {
    if (fs.existsSync(FOLLOW_REQUESTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(FOLLOW_REQUESTS_FILE, 'utf8') || '[]');
      if (Array.isArray(data)) return data;
    }
  } catch (e) { }
  return [];
}

function saveFollowRequests(list) {
  try {
    const dir = path.dirname(FOLLOW_REQUESTS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(FOLLOW_REQUESTS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch (e) { }
}

// ── STORY HIGHLIGHTS PERSISTENCE ──
const HIGHLIGHTS_FILE = process.env.VERCEL
  ? path.join('/tmp', 'highlights.json')
  : path.join(ROOT, 'data', 'highlights.json');

function loadHighlightsStore() {
  try {
    if (fs.existsSync(HIGHLIGHTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(HIGHLIGHTS_FILE, 'utf8') || '{}');
      if (data && typeof data === 'object') return data;
    }
  } catch (e) { }
  return {};
}

function saveHighlightsStore(store) {
  try {
    const dir = path.dirname(HIGHLIGHTS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(HIGHLIGHTS_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (e) { }
}

// ── ACTIVE 24H STORIES PERSISTENCE ──
const STORIES_FILE = process.env.VERCEL
  ? path.join('/tmp', 'stories.json')
  : path.join(ROOT, 'data', 'stories.json');

function loadStoriesStore() {
  try {
    if (fs.existsSync(STORIES_FILE)) {
      const list = JSON.parse(fs.readFileSync(STORIES_FILE, 'utf8') || '[]');
      if (Array.isArray(list)) {
        const now = Date.now();
        return list.filter(s => s && (now - new Date(s.created_at || 0).getTime()) < 24 * 60 * 60 * 1000);
      }
    }
  } catch (e) { }
  return [];
}

function saveStoriesStore(list) {
  try {
    const dir = path.dirname(STORIES_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(STORIES_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch (e) { }
}

// ── USER POSTS PERSISTENCE ──
const POSTS_FILE = path.join(ROOT, 'data', 'posts.json');
function loadPosts() {
  try {
    if (fs.existsSync(POSTS_FILE)) {
      return JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8') || '[]');
    }
  } catch (e) { }
  return [];
}
function savePosts(posts) {
  try {
    const dir = path.dirname(POSTS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
    if (typeof scheduleAutoBackup === 'function') {
      scheduleAutoBackup('posts_update');
    }
  } catch (e) { }
}

function getCleanUserKey(u) {
  if (!u) return '';
  let str = '';
  if (typeof u === 'string') str = u.replace(/^@/, '').toLowerCase().trim();
  else if (typeof u === 'object') {
    str = (u.username || '').replace(/^@/, '').toLowerCase().trim() || String(u.id || '').toLowerCase().trim();
  }
  if (!str) return '';
  try {
    const allUsers = loadRegisteredUsers();
    const found = allUsers.find(ru => (ru.id && String(ru.id).toLowerCase() === str) || ((ru.username || '').replace(/^@/, '').toLowerCase() === str));
    if (found && found.username) {
      return found.username.replace(/^@/, '').toLowerCase().trim();
    }
  } catch (e) { }
  return str;
}

function isUserMatch(u1, u2) {
  if (!u1 || !u2) return false;
  const k1 = getCleanUserKey(u1);
  const k2 = getCleanUserKey(u2);
  if (k1 && k2 && k1 === k2) return true;
  const id1 = String(u1.id || '').toLowerCase().trim();
  const id2 = String(u2.id || '').toLowerCase().trim();
  if (id1 && id2 && id1 === id2) return true;
  const un1 = String(u1.username || '').replace(/^@/, '').toLowerCase().trim();
  const un2 = String(u2.username || '').replace(/^@/, '').toLowerCase().trim();
  if (un1 && un2 && un1 === un2) return true;
  return false;
}

// ── BUDDY SENTINEL: BACKUP & SYSTEM HEALTH MONITOR ──
const SUPABASE_CONFIG = {
  url: 'https://wffhopjtylmaechroifj.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmZmhvcGp0eWxtYWVjaHJvaWZqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0NTY0MDYsImV4cCI6MjEwNzAzMjQwNn0.ZAfmbiuYOM2PKvmtoD90Az3cq3L3vlkYNmSG9LVkCiM'
};

const BACKUPS_DIR = path.join(ROOT, 'data', 'backups');
if (!fs.existsSync(BACKUPS_DIR)) {
  try { fs.mkdirSync(BACKUPS_DIR, { recursive: true }); } catch (e) { }
}

const DIAGNOSTICS_FILE = process.env.VERCEL
  ? path.join('/tmp', 'diagnostics-log.json')
  : path.join(ROOT, 'data', 'diagnostics-log.json');

let systemErrors = [];
try {
  if (fs.existsSync(DIAGNOSTICS_FILE)) {
    const loaded = JSON.parse(fs.readFileSync(DIAGNOSTICS_FILE, 'utf8') || '[]');
    if (Array.isArray(loaded)) systemErrors = loaded;
  }
} catch (e) { systemErrors = []; }

function _saveSystemErrors() {
  try {
    const dir = path.dirname(DIAGNOSTICS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(DIAGNOSTICS_FILE, JSON.stringify(systemErrors.slice(0, 100), null, 2), 'utf8');
  } catch (e) { }
}

function logSystemError(type, message, details, checkKey) {
  const normType = type || 'SYSTEM_WARNING';
  const normMsg = String(message || 'Unknown error');
  const existing = systemErrors.find(e =>
    e.status === 'active' &&
    ((checkKey && e.checkKey === checkKey) || (e.type === normType && e.message === normMsg))
  );
  if (existing) {
    existing.occurrences = (existing.occurrences || 1) + 1;
    existing.lastSeen = new Date().toISOString();
    if (details) existing.details = typeof details === 'object' ? JSON.stringify(details) : String(details);
    _saveSystemErrors();
    return existing;
  }
  const errEntry = {
    id: 'err_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
    timestamp: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    type: normType,
    message: normMsg,
    details: details ? (typeof details === 'object' ? JSON.stringify(details) : String(details)) : null,
    checkKey: checkKey || null,
    status: 'active',
    occurrences: 1,
    solvedAt: null
  };
  systemErrors.unshift(errEntry);
  if (systemErrors.length > 100) systemErrors.pop();
  _saveSystemErrors();
  console.error(`⚠️ [BUDDY Sentinel] [${errEntry.type}] ${errEntry.message}`);
  return errEntry;
}

function resolveSystemErrorsByKey(checkKey) {
  let changed = false;
  systemErrors.forEach(e => {
    if (e.status === 'active' && e.checkKey === checkKey) {
      e.status = 'solved';
      e.solvedAt = new Date().toISOString();
      changed = true;
    }
  });
  if (changed) _saveSystemErrors();
  return changed;
}

const supabaseHealth = {
  connected: false,
  latencyMs: 0,
  lastCheck: null,
  tableExists: false,
  status: 'initializing',
  error: null,
  tableNotice: null
};

async function checkSupabaseHealth() {
  const t0 = Date.now();
  const prevStatus = supabaseHealth.status;
  try {
    let res;
    try {
      res = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/profiles?select=id&limit=1`, {
        method: 'GET',
        headers: {
          'apikey': SUPABASE_CONFIG.anonKey,
          'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
        },
        signal: AbortSignal.timeout(12000)
      });
    } catch (firstErr) {
      // Retry once after 1.5s before treating as a disconnect
      await new Promise(r => setTimeout(r, 1500));
      res = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/profiles?select=id&limit=1`, {
        method: 'GET',
        headers: {
          'apikey': SUPABASE_CONFIG.anonKey,
          'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
        },
        signal: AbortSignal.timeout(12000)
      });
    }

    const elapsed = Date.now() - t0;
    if (res.ok) {
      supabaseHealth.connected = true;
      supabaseHealth.latencyMs = elapsed;
      supabaseHealth.lastCheck = new Date().toISOString();
      supabaseHealth.error = null;
      supabaseHealth.status = 'healthy';
    } else {
      supabaseHealth.connected = false;
      supabaseHealth.latencyMs = elapsed;
      supabaseHealth.lastCheck = new Date().toISOString();
      supabaseHealth.error = `HTTP ${res.status}: ${res.statusText}`;
      supabaseHealth.status = 'degraded';
      logSystemError('SUPABASE_HTTP_ERROR', `Supabase profiles check returned HTTP ${res.status}`);
    }

    // Check if buddy_app_backups table exists
    try {
      const tableRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/buddy_app_backups?select=id&limit=1`, {
        method: 'GET',
        headers: {
          'apikey': SUPABASE_CONFIG.anonKey,
          'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
        },
        signal: AbortSignal.timeout(6000)
      });
      supabaseHealth.tableExists = tableRes.ok;
      if (!tableRes.ok && tableRes.status === 404) {
        supabaseHealth.tableNotice = 'Backups table not created yet in Supabase. Run SQL in Supabase dashboard to enable cloud sync.';
      } else {
        supabaseHealth.tableNotice = null;
      }
    } catch (tblErr) {
      supabaseHealth.tableExists = false;
    }
  } catch (err) {
    const elapsed = Date.now() - t0;
    supabaseHealth.connected = false;
    supabaseHealth.latencyMs = elapsed;
    supabaseHealth.lastCheck = new Date().toISOString();
    supabaseHealth.error = err.message || 'Supabase connection timeout';
    supabaseHealth.status = 'disconnected';
    if (prevStatus !== 'disconnected') {
      logSystemError('SUPABASE_DISCONNECT', err.message || 'Connection failed');
    }
  }
  return supabaseHealth;
}

// Initial health check + periodic ping every 25 seconds
checkSupabaseHealth();
setInterval(checkSupabaseHealth, 25000);

function listSystemBackups() {
  const backups = [];
  try {
    if (fs.existsSync(BACKUPS_DIR)) {
      const files = fs.readdirSync(BACKUPS_DIR)
        .filter(f => f.startsWith('backup-') && f.endsWith('.json'))
        .sort()
        .reverse();
      for (const f of files) {
        try {
          const fullPath = path.join(BACKUPS_DIR, f);
          const stat = fs.statSync(fullPath);
          const raw = fs.readFileSync(fullPath, 'utf8');
          const parsed = JSON.parse(raw);
          backups.push({
            id: parsed.id || f.replace('.json', ''),
            filename: f,
            backup_type: parsed.backup_type || 'manual',
            app_version: parsed.app_version || APP_VERSION,
            created_at: parsed.created_at || stat.mtime.toISOString(),
            size_bytes: stat.size,
            summary: parsed.summary || {
              registered_users_count: (parsed.backup_data?.registered_users || []).length,
              quizzes_count: (parsed.backup_data?.games_quizzes || []).length
            }
          });
        } catch (e) { }
      }
    }
  } catch (e) {
    logSystemError('LIST_BACKUPS_ERROR', e.message);
  }
  return backups;
}

async function createSystemBackup(backupType, clientSnapshot) {
  backupType = backupType || 'manual';
  const ts = new Date().toISOString();
  const fileTs = Date.now();
  const backupId = 'bck_' + fileTs;

  let registeredUsers = [];
  try {
    registeredUsers = loadRegisteredUsers();
  } catch (e) {
    logSystemError('BACKUP_READ_USERS', e.message);
  }

  let gamesQuizzes = [];
  try {
    const quizFile = path.join(ROOT, 'data', 'games_quizzes.json');
    if (fs.existsSync(quizFile)) {
      gamesQuizzes = JSON.parse(fs.readFileSync(quizFile, 'utf8') || '[]');
    }
  } catch (e) {
    logSystemError('BACKUP_READ_QUIZZES', e.message);
  }

  let socialGraph = { followers: {}, following: {} };
  try { socialGraph = loadSocialGraph(); } catch (e) { }

  let followRequests = [];
  try { followRequests = loadFollowRequests(); } catch (e) { }

  let userPosts = [];
  try { userPosts = loadPosts(); } catch (e) { }

  let highlightsStore = {};
  try { highlightsStore = loadHighlightsStore(); } catch (e) { }

  let activeStories = [];
  try { activeStories = loadStoriesStore(); } catch (e) { }

  // App UI/Backend config & file manifest (NO chat messages backed up)
  let appConfig = { app_version: APP_VERSION, ui_files: [], backend_files: [] };
  try {
    ['package.json', 'manifest.json', 'vercel.json'].forEach(cf => {
      const fp = path.join(ROOT, cf);
      if (fs.existsSync(fp)) appConfig[cf.replace('.json', '')] = JSON.parse(fs.readFileSync(fp, 'utf8'));
    });
    const jsDir = path.join(ROOT, 'js');
    if (fs.existsSync(jsDir)) appConfig.ui_files = fs.readdirSync(jsDir).filter(f => f.endsWith('.js'));
    appConfig.backend_files = ['server.js', 'sw.js', 'supabase-schema.sql'];
  } catch (e) { }

  // Explicitly strip any chat messages/conversations from clientSnapshot
  let cleanSnapshot = null;
  if (clientSnapshot && typeof clientSnapshot === 'object') {
    cleanSnapshot = { ...clientSnapshot };
    delete cleanSnapshot.conversations;
    delete cleanSnapshot.messages;
    delete cleanSnapshot.chatHistory;
  }

  const payloadData = {
    app_config: appConfig,
    registered_users: registeredUsers,
    social_graph: socialGraph,
    follow_requests: followRequests,
    posts: userPosts,
    highlights: highlightsStore,
    stories: activeStories,
    games_quizzes: gamesQuizzes,
    client_snapshot: cleanSnapshot,
    excludes_chat_messages: true
  };

  const summary = {
    registered_users_count: registeredUsers.length,
    posts_count: userPosts.length,
    stories_count: activeStories.length,
    quizzes_count: gamesQuizzes.length,
    excludes_chat_messages: true,
    auto_backup_enabled: true,
    has_client_snapshot: Boolean(cleanSnapshot),
    client_posts_count: (cleanSnapshot && Array.isArray(cleanSnapshot.posts)) ? cleanSnapshot.posts.length : 0,
    timestamp: ts,
    app_version: APP_VERSION
  };

  const backupObject = {
    id: backupId,
    backup_type: backupType,
    app_version: APP_VERSION,
    created_at: ts,
    summary,
    backup_data: payloadData
  };

  const backupJson = JSON.stringify(backupObject, null, 2);
  summary.size_bytes = Buffer.byteLength(backupJson, 'utf8');

  // Save locally (permanent — never auto-prune or delete backups)
  const fileName = `backup-${fileTs}.json`;
  const filePath = path.join(BACKUPS_DIR, fileName);
  fs.writeFileSync(filePath, backupJson, 'utf8');

  let supabaseSynced = false;
  let supabaseError = null;

  // Push to Supabase buddy_app_backups table (single unified backup table, NO chat messages)
  try {
    const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/buddy_app_backups?on_conflict=backup_id`, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_CONFIG.anonKey,
        'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify({
        backup_id: backupId,
        backup_type: backupType,
        app_version: APP_VERSION,
        app_data: payloadData,
        users_data: registeredUsers,
        summary,
        auto_backup_enabled: true,
        excludes_chat_messages: true
      }),
      signal: AbortSignal.timeout(10000)
    });

    if (sbRes.ok || sbRes.status === 201) {
      supabaseSynced = true;
      console.log(`✅ [BUDDY Sentinel] Cloud backup saved to Supabase buddy_app_backups (ID: ${backupId})`);
    } else {
      const errText = await sbRes.text();
      supabaseError = `Supabase HTTP ${sbRes.status}: ${errText.slice(0, 150)}`;
      logSystemError('BACKUP_SUPABASE_ERROR', supabaseError);
    }
  } catch (err) {
    supabaseError = err.message;
    logSystemError('BACKUP_SUPABASE_NETWORK_FAIL', err.message);
  }

  return {
    id: backupId,
    filename: fileName,
    created_at: ts,
    summary,
    supabase_synced: supabaseSynced,
    supabase_error: supabaseError
  };
}

function restoreSystemBackup(backupId) {
  let targetFile = null;
  if (backupId.endsWith('.json')) {
    targetFile = path.join(BACKUPS_DIR, backupId);
  } else {
    const files = fs.readdirSync(BACKUPS_DIR).filter(f => f.includes(backupId));
    if (files.length > 0) targetFile = path.join(BACKUPS_DIR, files[0]);
  }

  if (!targetFile || !fs.existsSync(targetFile)) {
    throw new Error('Backup file not found: ' + backupId);
  }

  const data = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
  const backupData = data.backup_data || {};

  if (backupData.registered_users && Array.isArray(backupData.registered_users)) {
    saveRegisteredUsers(backupData.registered_users);
  }

  if (backupData.games_quizzes && Array.isArray(backupData.games_quizzes)) {
    const quizFile = path.join(ROOT, 'data', 'games_quizzes.json');
    fs.writeFileSync(quizFile, JSON.stringify(backupData.games_quizzes, null, 2), 'utf8');
  }

  return {
    success: true,
    restored_backup_id: data.id,
    restored_at: new Date().toISOString(),
    restored_summary: data.summary,
    client_snapshot: backupData.client_snapshot || null
  };
}

let autoBackupTimer = null;
function scheduleAutoBackup(reason, clientSnapshot) {
  clearTimeout(autoBackupTimer);
  autoBackupTimer = setTimeout(() => {
    createSystemBackup(reason || 'auto_backup', clientSnapshot).catch(e => {
      logSystemError('AUTO_BACKUP_FAIL', e.message);
    });
  }, 4000);
}

// Keep Auto-Backup ON: periodic backup every 6 hours (excluding Vercel cold boots)
if (!process.env.VERCEL) {
  setInterval(() => {
    createSystemBackup('scheduled_auto_backup').catch(() => { });
  }, 6 * 60 * 60 * 1000);
}

function handleRequest(req, res) {
  let rawUrl = req.url || '/';
  let reqPath = rawUrl.split('?')[0];

  // If Vercel rewrote /api/... to /api and passed path in req.query.all or req.query.path
  if ((reqPath === '/api' || reqPath === '/api/') && req.query) {
    const sub = req.query.path || req.query.all;
    if (sub) {
      reqPath = '/api/' + (Array.isArray(sub) ? sub.join('/') : sub);
    }
  }

  const hostHeader = req.headers.host || 'localhost:3456';
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const parsedUrl = new URL(rawUrl, `${proto}://${hostHeader}`);

  // Games API (Don't Block Me, Couple Match, Scratch Cards & Arcade)
  if (reqPath.startsWith('/api/games/')) {
    if (handleGamesApi(req, res, reqPath, parsedUrl)) return;
  }

  // Version endpoint for automatic real-time live app updates
  if (reqPath === '/api/version') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(JSON.stringify({
      success: true,
      version: APP_VERSION,
      timestamp: BUILD_TIMESTAMP
    }));
  }

  // ── SENTINEL HEALTH & BACKUP API ENDPOINTS ──

  // GET /api/system/health
  if (reqPath === '/api/system/health') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const backups = listSystemBackups();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: true,
      server: {
        status: 'online',
        version: APP_VERSION,
        uptime_seconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        node_version: process.version,
        platform: process.platform,
        memory: process.memoryUsage()
      },
      supabase: supabaseHealth,
      backups: {
        total_count: backups.length,
        latest: backups[0] || null,
        auto_backup_enabled: true
      },
      errors: {
        count: systemErrors.length,
        recent: systemErrors.slice(0, 15)
      }
    }));
  }

  // GET /api/system/backups (Local + Supabase buddy_app_backups)
  if (reqPath === '/api/system/backups') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const backups = listSystemBackups();
    (async () => {
      try {
        const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/buddy_app_backups?select=backup_id,backup_type,app_version,summary,created_at&order=created_at.desc&limit=50`, {
          headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
          signal: AbortSignal.timeout(4000)
        });
        if (sbRes.ok) {
          const rows = await sbRes.json();
          if (Array.isArray(rows)) {
            rows.forEach(r => {
              if (!backups.some(b => b.id === r.backup_id)) {
                backups.push({
                  id: r.backup_id,
                  filename: `${r.backup_id}.json`,
                  backup_type: r.backup_type || 'cloud_backup',
                  app_version: r.app_version || APP_VERSION,
                  created_at: r.created_at,
                  size_bytes: r.summary?.size_bytes || 0,
                  summary: r.summary || {},
                  cloud_only: true
                });
              }
            });
            backups.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
          }
        }
      } catch (e) { }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        backups,
        supabase_table_active: supabaseHealth.tableExists
      }));
    })();
    return;
  }

  // POST /api/system/backups/create
  if (reqPath === '/api/system/backups/create') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    getRequestBody(req, async (err, body) => {
      try {
        const type = (body && body.backup_type) ? body.backup_type : 'manual';
        const clientSnapshot = (body && body.client_snapshot) ? body.client_snapshot : null;
        const result = await createSystemBackup(type, clientSnapshot);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, backup: result }));
      } catch (createErr) {
        logSystemError('BACKUP_CREATE_ERROR', createErr.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: createErr.message }));
      }
    });
    return;
  }

  // GET /api/system/backups/download?id=...
  if (reqPath === '/api/system/backups/download') {
    const fileId = parsedUrl.searchParams.get('id');
    if (!fileId) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ success: false, error: 'Missing backup id' }));
    }
    const cleanId = path.basename(fileId.endsWith('.json') ? fileId : `${fileId}.json`);
    const fullPath = path.join(BACKUPS_DIR, cleanId);
    if (!fs.existsSync(fullPath)) {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ success: false, error: 'Backup file not found' }));
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${cleanId}"`,
      'Access-Control-Allow-Origin': '*'
    });
    const stream = fs.createReadStream(fullPath);
    return stream.pipe(res);
  }

  // POST /api/system/backups/restore
  if (reqPath === '/api/system/backups/restore') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    getRequestBody(req, (err, body) => {
      try {
        if (!body || !body.id) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing backup id' }));
        }
        const restoreResult = restoreSystemBackup(body.id);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, result: restoreResult }));
      } catch (rstErr) {
        logSystemError('RESTORE_ERROR', rstErr.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: rstErr.message }));
      }
    });
    return;
  }

  // POST /api/system/backups/delete (Blocked by Permanent Backup Policy)
  if (reqPath === '/api/system/backups/delete') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: false,
      error: 'Permanent backup policy: backups cannot be deleted.'
    }));
  }

  // POST /api/system/client-error (Receives live user-side JS/API errors for Monitoring Dashboard)
  if (reqPath === '/api/system/client-error') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    getRequestBody(req, (err, body) => {
      try {
        if (!body || !body.message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing error message' }));
        }
        const errType = String(body.type || 'USER_CLIENT_ERROR').slice(0, 40);
        const who = body.user ? `@${String(body.user).replace(/^@/, '')}` : 'guest';
        const dev = body.device ? ` [${String(body.device).slice(0, 40)}]` : '';
        const msg = `${who}${dev}: ${String(body.message).slice(0, 300)}`;
        const entry = logSystemError(errType, msg, body.details || null);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, id: entry.id }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // GET /api/system/full-diagnostics (Scans UI, JSON, CSS, Backend, Backups & all 14 Supabase Tables)
  if (reqPath === '/api/system/full-diagnostics') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    (async () => {
      const checks = [];
      const recordCheck = (key, label, ok, errType, errMsg) => {
        checks.push({ key, label, ok, message: ok ? 'Healthy' : errMsg });
        if (ok) {
          resolveSystemErrorsByKey(key);
        } else {
          logSystemError(errType, errMsg, null, key);
        }
      };

      // 1. UI / HTML local asset check
      try {
        const htmlPath = path.join(ROOT, 'index.html');
        const html = fs.readFileSync(htmlPath, 'utf8');
        const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]).filter(u => !u.startsWith('http') && !u.startsWith('#') && !u.startsWith('data:'));
        const missing = refs.map(r => r.split('?')[0]).filter(c => !fs.existsSync(path.join(ROOT, c)));
        recordCheck('ui_html_refs', `UI Assets (${refs.length} refs)`, missing.length === 0, 'UI_ASSET_ERROR', `Missing files in index.html: ${missing.join(', ')}`);
      } catch (e) {
        recordCheck('ui_html_refs', 'UI Assets', false, 'UI_ASSET_ERROR', e.message);
      }

      // 2. CSS brace balance check
      try {
        const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
        const o = (css.match(/\{/g) || []).length;
        const cl = (css.match(/\}/g) || []).length;
        recordCheck('ui_css_braces', `CSS Syntax (${o}/${cl} braces)`, o === cl, 'UI_CSS_ERROR', `Unbalanced braces in css/style.css: ${o} open vs ${cl} close`);
      } catch (e) {
        recordCheck('ui_css_braces', 'CSS Syntax', false, 'UI_CSS_ERROR', e.message);
      }

      // 3. JSON configs & data files
      try {
        const jsonFiles = ['package.json', 'manifest.json', 'vercel.json', 'capacitor.config.json', 'data/registered-users.json', 'data/social-graph.json', 'data/posts.json'];
        const bad = [];
        jsonFiles.forEach(f => {
          const fp = path.join(ROOT, f);
          if (fs.existsSync(fp)) {
            try { JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (je) { bad.push(`${f}: ${je.message}`); }
          }
        });
        recordCheck('backend_json_files', 'JSON Config & Data Files', bad.length === 0, 'BACKEND_JSON_ERROR', bad.join('; '));
      } catch (e) {
        recordCheck('backend_json_files', 'JSON Config & Data Files', false, 'BACKEND_JSON_ERROR', e.message);
      }

      // 4. All 14 Supabase tables
      const sbTables = ['profiles', 'conversations', 'conversation_members', 'messages', 'message_reactions', 'user_follows', 'follow_requests', 'user_posts', 'stories', 'tapes', 'radar_buddies', 'buddy_quizzes', 'buddy_quiz_attempts', 'buddy_app_backups'];
      const failedTables = [];
      await Promise.all(sbTables.map(async (t) => {
        try {
          const r = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/${t}?limit=1`, {
            headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
            signal: AbortSignal.timeout(5000)
          });
          if (!r.ok) failedTables.push(`${t} (HTTP ${r.status})`);
        } catch (te) {
          failedTables.push(`${t} (${te.message})`);
        }
      }));
      recordCheck('supabase_tables', `Supabase Tables (${sbTables.length - failedTables.length}/${sbTables.length})`, failedTables.length === 0, 'SUPABASE_TABLE_ERROR', `Failed tables: ${failedTables.join(', ')}`);

      // 5. Permanent Cloud Backup check
      try {
        const bRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/buddy_app_backups?select=backup_id,created_at&order=created_at.desc&limit=1`, {
          headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
          signal: AbortSignal.timeout(5000)
        });
        const bRows = bRes.ok ? await bRes.json() : [];
        const hasBackup = Array.isArray(bRows) && bRows.length > 0;
        recordCheck('cloud_backup', 'Permanent Cloud Backup', hasBackup, 'BACKUP_ERROR', hasBackup ? '' : 'No backup found in buddy_app_backups');
      } catch (be) {
        recordCheck('cloud_backup', 'Permanent Cloud Backup', false, 'BACKUP_ERROR', be.message);
      }

      const activeCount = systemErrors.filter(e => e.status === 'active').length;
      const solvedCount = systemErrors.filter(e => e.status === 'solved').length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        checks,
        activeCount,
        solvedCount,
        errors: systemErrors
      }));
    })();
    return;
  }

  // POST /api/system/errors/resolve (Mark an error as solved)
  if (reqPath === '/api/system/errors/resolve') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    getRequestBody(req, (err, body) => {
      const id = body && body.id ? String(body.id) : '';
      let updated = false;
      systemErrors.forEach(e => {
        if (e.status === 'active' && (!id || e.id === id)) {
          e.status = 'solved';
          e.solvedAt = new Date().toISOString();
          updated = true;
        }
      });
      if (updated) _saveSystemErrors();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, updated }));
    });
    return;
  }

  // POST /api/system/errors/clear (Clears ONLY solved errors; active unsolved errors stay locked!)
  if (reqPath === '/api/system/errors/clear') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const before = systemErrors.length;
    const activeOnly = systemErrors.filter(e => e.status !== 'solved');
    const clearedCount = before - activeOnly.length;
    systemErrors = activeOnly;
    _saveSystemErrors();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      success: true,
      clearedCount,
      remainingActive: activeOnly.length,
      message: activeOnly.length > 0
        ? `Cleared ${clearedCount} solved log(s). ${activeOnly.length} active error(s) kept until fixed!`
        : 'All solved logs cleared.'
    }));
  }

  // Search Registered Users API (GET /api/users/search?q=...)
  if (reqPath === '/api/users/search') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const q = (parsedUrl.searchParams.get('q') || '').replace(/^@/, '').trim().toLowerCase();
    const allUsers = loadRegisteredUsers();
    let matches = allUsers;

    if (q) {
      const qNorm = q.replace(/[@_\-\s\.]/g, '');
      matches = allUsers.filter(u => {
        const name = (u.name || u.full_name || '').toLowerCase();
        const uname = (u.username || '').replace(/^@/, '').toLowerCase();
        const email = (u.email || '').toLowerCase();
        const nNorm = name.replace(/[@_\-\s\.]/g, '');
        const uNorm = uname.replace(/[@_\-\s\.]/g, '');
        return name.includes(q) || uname.includes(q) || email.includes(q) ||
          (qNorm && (nNorm.includes(qNorm) || uNorm.includes(qNorm)));
      });
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, users: matches }));
  }

  // Register / Sync User Profile API (POST /api/users/register)
  if (reqPath === '/api/users/register') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    getRequestBody(req, async (err, payload) => {
      if (err || !payload || (!payload.username && !payload.name)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Invalid user payload' }));
      }

      const cleanUname = (payload.username || '').replace(/^@/, '').toLowerCase().trim();
      const FAKE_BUDDY_IDS = new Set([
        'usr_kevaldesai', 'usr_keyur', 'usr_brandify',
        'buddy_ananya', 'buddy_rohan', 'buddy_dev', 'buddy_simran',
        'dev-kapoor', 'ananya-sharma', 'rohan-meera', 'aarav-patel'
      ]);
      if (FAKE_BUDDY_IDS.has(payload.id) || FAKE_BUDDY_IDS.has(cleanUname)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Fake/dummy accounts are disallowed' }));
      }

      const allUsers = loadRegisteredUsers();
      const existingIdx = allUsers.findIndex(u =>
        (payload.id && u.id === payload.id) ||
        (cleanUname && (u.username || '').replace(/^@/, '').toLowerCase() === cleanUname) ||
        (payload.email && u.email && u.email.toLowerCase() === payload.email.toLowerCase())
      );

      const userRecord = {
        id: payload.id || 'usr_' + Date.now().toString(36),
        name: payload.name || payload.full_name || 'Buddy User',
        username: cleanUname,
        email: payload.email || '',
        avatar_color: payload.avatar_color || payload.color || '#6366F1',
        bio: payload.bio || 'Verified Member ✨',
        status: 'Active now',
        is_verified: payload.is_verified || false,
        is_private: payload.is_private !== undefined
          ? (payload.is_private === true || payload.is_private === 'true')
          : (existingIdx >= 0 ? Boolean(allUsers[existingIdx].is_private) : false),
        thought_note: payload.thought_note || (existingIdx >= 0 ? allUsers[existingIdx].thought_note : '') || '',
        created_at: payload.created_at || new Date().toISOString()
      };

      if (existingIdx >= 0) {
        allUsers[existingIdx] = { ...allUsers[existingIdx], ...userRecord };
      } else {
        allUsers.push(userRecord);
      }

      saveRegisteredUsers(allUsers);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, user: userRecord }));
    });
    return;
  }

  // ── SOCIAL GRAPH API: Follow / Unfollow / Remove Follower (POST /api/users/follow) ──
  if (reqPath === '/api/users/follow') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    getRequestBody(req, async (err, payload) => {
      try {
        if (err || !payload || !payload.followerUser || !payload.targetUser) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid follow payload' }));
        }

        const graph = loadSocialGraph();
        const fKey = getCleanUserKey(payload.followerUser);
        const tKey = getCleanUserKey(payload.targetUser);
        const action = payload.action || 'follow';

        if (!fKey || !tKey) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing user key' }));
        }

        graph.following[fKey] = graph.following[fKey] || [];
        graph.followers[tKey] = graph.followers[tKey] || [];

        const fUserClean = {
          id: payload.followerUser.id || fKey,
          name: payload.followerUser.name || fKey,
          username: (payload.followerUser.username || fKey).replace(/^@/, ''),
          avatar: payload.followerUser.avatar || '',
          avatar_color: payload.followerUser.avatar_color || '#6366F1',
          is_verified: !!payload.followerUser.is_verified,
          followed_at: Date.now()
        };

        const tUserClean = {
          id: payload.targetUser.id || tKey,
          name: payload.targetUser.name || tKey,
          username: (payload.targetUser.username || tKey).replace(/^@/, ''),
          avatar: payload.targetUser.avatar || '',
          avatar_color: payload.targetUser.avatar_color || '#6366F1',
          is_verified: !!payload.targetUser.is_verified,
          followed_at: Date.now()
        };

        if (action === 'follow') {
          // Enforce Private Account rule: cannot follow directly unless target is public OR request was accepted
          const regUsers = loadRegisteredUsers();
          const regTarget = regUsers.find(u => getCleanUserKey(u) === tKey || (payload.targetUser.id && u.id === payload.targetUser.id));
          const targetIsPrivate = Boolean((regTarget && regTarget.is_private) || payload.targetUser.is_private);
          if (targetIsPrivate) {
            const reqList = loadFollowRequests();
            const isAccepted = reqList.some(r =>
              r.status === 'accepted' &&
              getCleanUserKey(r.sender_key || r.sender_username || r.sender_id) === fKey &&
              getCleanUserKey(r.target_key || r.target_username || r.target_id) === tKey
            );
            const alreadyFollowing = (graph.followers[tKey] || []).some(u => isUserMatch(u, fUserClean));
            if (!isAccepted && !alreadyFollowing) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: false,
                requiresRequest: true,
                error: 'Account is private. Follow request must be accepted first.'
              }));
            }
          }

          // Add targetUser to follower's following
          if (!graph.following[fKey].some(u => isUserMatch(u, tUserClean))) {
            graph.following[fKey].unshift(tUserClean);
          }
          // Add followerUser to target's followers
          if (!graph.followers[tKey].some(u => isUserMatch(u, fUserClean))) {
            graph.followers[tKey].unshift(fUserClean);
          }
        } else if (action === 'unfollow') {
          // Remove targetUser from follower's following
          graph.following[fKey] = (graph.following[fKey] || []).filter(u => !isUserMatch(u, payload.targetUser) && getCleanUserKey(u) !== tKey);
          // Remove followerUser from target's followers
          graph.followers[tKey] = (graph.followers[tKey] || []).filter(u => !isUserMatch(u, payload.followerUser) && getCleanUserKey(u) !== fKey);

          // Clean UUID aliases if any
          const fId = payload.followerUser && payload.followerUser.id ? String(payload.followerUser.id).toLowerCase().trim() : '';
          const tId = payload.targetUser && payload.targetUser.id ? String(payload.targetUser.id).toLowerCase().trim() : '';
          if (fId && graph.following[fId]) {
            graph.following[fId] = graph.following[fId].filter(u => !isUserMatch(u, payload.targetUser) && getCleanUserKey(u) !== tKey);
          }
          if (tId && graph.followers[tId]) {
            graph.followers[tId] = graph.followers[tId].filter(u => !isUserMatch(u, payload.followerUser) && getCleanUserKey(u) !== fKey);
          }
        } else if (action === 'remove_follower') {
          // fKey removes follower tKey from their followers
          graph.followers[fKey] = (graph.followers[fKey] || []).filter(u => !isUserMatch(u, payload.targetUser) && getCleanUserKey(u) !== tKey);
          // remove fKey from tKey's following
          graph.following[tKey] = (graph.following[tKey] || []).filter(u => !isUserMatch(u, payload.followerUser) && getCleanUserKey(u) !== fKey);
        }

        saveSocialGraph(graph);

        // Sync follow/unfollow to Supabase `user_follows` table BEFORE res.end() (required for Vercel serverless)
        let supabaseSynced = false;
        try {
          if (action === 'follow') {
            const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_follows?on_conflict=follower_key,target_key`, {
              method: 'POST',
              headers: {
                'apikey': SUPABASE_CONFIG.anonKey,
                'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
                'Content-Type': 'application/json',
                'Prefer': 'resolution=merge-duplicates,return=minimal'
              },
              body: JSON.stringify({
                follower_key: fKey,
                target_key: tKey,
                follower_data: fUserClean,
                target_data: tUserClean
              }),
              signal: AbortSignal.timeout(4000)
            });
            supabaseSynced = sbRes.ok;
          } else if (action === 'unfollow') {
            const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_follows?follower_key=eq.${encodeURIComponent(fKey)}&target_key=eq.${encodeURIComponent(tKey)}`, {
              method: 'DELETE',
              headers: {
                'apikey': SUPABASE_CONFIG.anonKey,
                'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
              },
              signal: AbortSignal.timeout(4000)
            });
            supabaseSynced = sbRes.ok;
          } else if (action === 'remove_follower') {
            const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_follows?follower_key=eq.${encodeURIComponent(tKey)}&target_key=eq.${encodeURIComponent(fKey)}`, {
              method: 'DELETE',
              headers: {
                'apikey': SUPABASE_CONFIG.anonKey,
                'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
              },
              signal: AbortSignal.timeout(4000)
            });
            supabaseSynced = sbRes.ok;
          }
        } catch (sbFollowErr) { }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          supabaseSynced,
          action,
          targetFollowers: graph.followers[tKey] || [],
          followerFollowing: graph.following[fKey] || []
        }));
      } catch (socialErr) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: socialErr.message }));
      }
    });
    return;
  }

  // ── FOLLOW REQUESTS API: Create / Cancel / Accept / Reject (POST /api/users/follow-request) ──
  if (reqPath === '/api/users/follow-request') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    getRequestBody(req, async (err, payload) => {
      try {
        if (err || !payload || !payload.senderUser || !payload.targetUser) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid follow request payload' }));
        }
        const sKey = getCleanUserKey(payload.senderUser);
        const tKey = getCleanUserKey(payload.targetUser);
        const action = payload.action || 'create';
        if (!sKey || !tKey) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing user key' }));
        }

        const senderClean = {
          id: payload.senderUser.id || sKey,
          name: payload.senderUser.name || sKey,
          username: (payload.senderUser.username || sKey).replace(/^@/, ''),
          avatar: payload.senderUser.avatar || '',
          avatar_color: payload.senderUser.avatar_color || '#6366F1',
          is_verified: !!payload.senderUser.is_verified
        };
        const targetClean = {
          id: payload.targetUser.id || tKey,
          name: payload.targetUser.name || tKey,
          username: (payload.targetUser.username || tKey).replace(/^@/, ''),
          avatar: payload.targetUser.avatar || '',
          avatar_color: payload.targetUser.avatar_color || '#6366F1',
          is_verified: !!payload.targetUser.is_verified
        };

        let list = loadFollowRequests();
        let reqRecord = list.find(r => getCleanUserKey(r.sender_key || r.sender_username || r.sender_id) === sKey && getCleanUserKey(r.target_key || r.target_username || r.target_id) === tKey);

        if (action === 'create') {
          if (reqRecord) {
            reqRecord.status = 'pending';
            reqRecord.sender_data = senderClean;
            reqRecord.target_data = targetClean;
            reqRecord.created_at = new Date().toISOString();
          } else {
            reqRecord = {
              id: 'freq_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
              sender_key: sKey,
              target_key: tKey,
              sender_id: senderClean.id,
              sender_username: senderClean.username,
              sender_name: senderClean.name,
              sender_avatar: senderClean.avatar,
              sender_color: senderClean.avatar_color,
              target_id: targetClean.id,
              target_username: targetClean.username,
              target_name: targetClean.name,
              sender_data: senderClean,
              target_data: targetClean,
              status: 'pending',
              created_at: new Date().toISOString()
            };
            list.unshift(reqRecord);
          }
        } else if (action === 'cancel') {
          list = list.filter(r => !(getCleanUserKey(r.sender_key || r.sender_username || r.sender_id) === sKey && getCleanUserKey(r.target_key || r.target_username || r.target_id) === tKey));
        } else if (action === 'accept' || action === 'reject') {
          if (reqRecord) {
            reqRecord.status = action === 'accept' ? 'accepted' : 'rejected';
          }
          if (action === 'accept') {
            const graph = loadSocialGraph();
            graph.following[sKey] = graph.following[sKey] || [];
            graph.followers[tKey] = graph.followers[tKey] || [];
            if (!graph.following[sKey].some(u => isUserMatch(u, targetClean))) graph.following[sKey].unshift({ ...targetClean, followed_at: Date.now() });
            if (!graph.followers[tKey].some(u => isUserMatch(u, senderClean))) graph.followers[tKey].unshift({ ...senderClean, followed_at: Date.now() });
            saveSocialGraph(graph);
          }
        }
        saveFollowRequests(list);

        let supabaseSynced = false;
        try {
          if (action === 'create') {
            const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/follow_requests?on_conflict=sender_key,target_key`, {
              method: 'POST',
              headers: {
                'apikey': SUPABASE_CONFIG.anonKey,
                'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
                'Content-Type': 'application/json',
                'Prefer': 'resolution=merge-duplicates,return=minimal'
              },
              body: JSON.stringify({
                id: reqRecord.id,
                sender_key: sKey,
                target_key: tKey,
                status: 'pending',
                sender_data: senderClean,
                target_data: targetClean
              }),
              signal: AbortSignal.timeout(4000)
            });
            supabaseSynced = sbRes.ok;
          } else if (action === 'cancel') {
            const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/follow_requests?sender_key=eq.${encodeURIComponent(sKey)}&target_key=eq.${encodeURIComponent(tKey)}`, {
              method: 'DELETE',
              headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
              signal: AbortSignal.timeout(4000)
            });
            supabaseSynced = sbRes.ok;
          } else if (action === 'accept' || action === 'reject') {
            const newStatus = action === 'accept' ? 'accepted' : 'rejected';
            const sbRes = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/follow_requests?sender_key=eq.${encodeURIComponent(sKey)}&target_key=eq.${encodeURIComponent(tKey)}`, {
              method: 'PATCH',
              headers: {
                'apikey': SUPABASE_CONFIG.anonKey,
                'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
              },
              body: JSON.stringify({ status: newStatus }),
              signal: AbortSignal.timeout(4000)
            });
            supabaseSynced = sbRes.ok;
            if (action === 'accept') {
              await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_follows?on_conflict=follower_key,target_key`, {
                method: 'POST',
                headers: {
                  'apikey': SUPABASE_CONFIG.anonKey,
                  'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
                  'Content-Type': 'application/json',
                  'Prefer': 'resolution=merge-duplicates,return=minimal'
                },
                body: JSON.stringify({
                  follower_key: sKey,
                  target_key: tKey,
                  follower_data: senderClean,
                  target_data: targetClean
                }),
                signal: AbortSignal.timeout(4000)
              }).catch(() => { });
            }
          }
        } catch (e) { }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, supabaseSynced, action, request: reqRecord || null }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // ── GET FOLLOW REQUESTS FOR USER (GET /api/users/follow-requests?user=...) ──
  if (reqPath === '/api/users/follow-requests') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const rawParam = (parsedUrl.searchParams.get('user') || parsedUrl.searchParams.get('userId') || parsedUrl.searchParams.get('username') || '').trim();
    const userKey = getCleanUserKey(rawParam);
    const localList = loadFollowRequests();

    let incoming = localList.filter(r => r.status === 'pending' && getCleanUserKey(r.target_key || r.target_username || r.target_id) === userKey);
    let outgoing = localList.filter(r => r.status === 'pending' && getCleanUserKey(r.sender_key || r.sender_username || r.sender_id) === userKey);
    let supabaseSynced = false;

    (async () => {
      try {
        if (userKey) {
          const [inRes, outRes] = await Promise.all([
            fetch(`${SUPABASE_CONFIG.url}/rest/v1/follow_requests?target_key=eq.${encodeURIComponent(userKey)}&status=eq.pending&select=*`, {
              headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
              signal: AbortSignal.timeout(3000)
            }),
            fetch(`${SUPABASE_CONFIG.url}/rest/v1/follow_requests?sender_key=eq.${encodeURIComponent(userKey)}&status=eq.pending&select=*`, {
              headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
              signal: AbortSignal.timeout(3000)
            })
          ]);
          if (inRes.ok) {
            supabaseSynced = true;
            const rows = await inRes.json();
            if (Array.isArray(rows)) {
              rows.forEach(row => {
                const sData = row.sender_data || {};
                const tData = row.target_data || {};
                const formatted = {
                  id: row.id,
                  sender_key: row.sender_key,
                  target_key: row.target_key,
                  sender_id: sData.id || row.sender_key,
                  sender_username: sData.username || row.sender_key,
                  sender_name: sData.name || row.sender_key,
                  sender_avatar: sData.avatar || '',
                  sender_color: sData.avatar_color || '#6366F1',
                  target_id: tData.id || row.target_key,
                  target_username: tData.username || row.target_key,
                  target_name: tData.name || row.target_key,
                  status: row.status,
                  created_at: row.created_at
                };
                if (!incoming.some(x => getCleanUserKey(x.sender_key || x.sender_username || x.sender_id) === row.sender_key)) {
                  incoming.push(formatted);
                }
              });
            }
          }
          if (outRes.ok) {
            const rows = await outRes.json();
            if (Array.isArray(rows)) {
              rows.forEach(row => {
                const sData = row.sender_data || {};
                const tData = row.target_data || {};
                const formatted = {
                  id: row.id,
                  sender_key: row.sender_key,
                  target_key: row.target_key,
                  sender_id: sData.id || row.sender_key,
                  sender_username: sData.username || row.sender_key,
                  sender_name: sData.name || row.sender_key,
                  sender_avatar: sData.avatar || '',
                  sender_color: sData.avatar_color || '#6366F1',
                  target_id: tData.id || row.target_key,
                  target_username: tData.username || row.target_key,
                  target_name: tData.name || row.target_key,
                  status: row.status,
                  created_at: row.created_at
                };
                if (!outgoing.some(x => getCleanUserKey(x.target_key || x.target_username || x.target_id) === row.target_key)) {
                  outgoing.push(formatted);
                }
              });
            }
          }
        }
      } catch (e) { }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, supabaseSynced, userKey, incoming, outgoing }));
    })();
    return;
  }

  // ── ACTIVE 24H STORIES API (GET / POST /api/users/stories) ──
  if (reqPath === '/api/users/stories') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (req.method === 'GET') {
      const stories = loadStoriesStore();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, stories }));
    }

    getRequestBody(req, (err, payload) => {
      try {
        if (err || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid story payload' }));
        }
        let list = loadStoriesStore();
        if (payload.action === 'delete' && payload.id) {
          list = list.filter(s => s.id !== payload.id);
        } else if (payload.story && payload.story.id) {
          if (!list.some(s => s.id === payload.story.id)) {
            list.push(payload.story);
          }
        }
        saveStoriesStore(list);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, stories: list }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // ── STORY HIGHLIGHTS API (GET / POST /api/users/highlights) ──
  if (reqPath === '/api/users/highlights') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (req.method === 'GET') {
      const rawParam = (parsedUrl.searchParams.get('user') || parsedUrl.searchParams.get('userId') || '').trim();
      const userKey = getCleanUserKey(rawParam);
      const store = loadHighlightsStore();
      const list = store[userKey] || store[rawParam] || [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, userKey, highlights: Array.isArray(list) ? list : [] }));
    }

    getRequestBody(req, (err, payload) => {
      try {
        if (err || !payload || !payload.userId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid highlights payload' }));
        }
        const userKey = getCleanUserKey(payload.username || payload.userId);
        const store = loadHighlightsStore();
        store[userKey] = Array.isArray(payload.highlights) ? payload.highlights : [];
        if (payload.userId && payload.userId !== userKey) {
          store[payload.userId] = store[userKey];
        }
        saveHighlightsStore(store);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, userKey, highlights: store[userKey] }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // ── GET SOCIAL GRAPH FOR USER (GET /api/users/social?user=...) ──
  if (reqPath === '/api/users/social') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const rawParam = (parsedUrl.searchParams.get('user') || parsedUrl.searchParams.get('userId') || parsedUrl.searchParams.get('username') || '').trim();
    const target = getCleanUserKey(rawParam);
    const graph = loadSocialGraph();

    let followers = graph.followers[target] || [];
    let following = graph.following[target] || [];

    if (rawParam && rawParam.toLowerCase() !== target) {
      const altF = graph.followers[rawParam.toLowerCase()] || [];
      const altG = graph.following[rawParam.toLowerCase()] || [];
      if (altF.length > followers.length) followers = altF;
      if (altG.length > following.length) following = altG;
    }

    let supabaseSynced = false;
    // Also merge from Supabase `user_follows` if available
    (async () => {
      try {
        if (target) {
          const [fRes, gRes] = await Promise.all([
            fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_follows?target_key=eq.${encodeURIComponent(target)}&select=follower_key,follower_data,created_at`, {
              headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
              signal: AbortSignal.timeout(3000)
            }),
            fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_follows?follower_key=eq.${encodeURIComponent(target)}&select=target_key,target_data,created_at`, {
              headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
              signal: AbortSignal.timeout(3000)
            })
          ]);
          if (fRes.ok) {
            supabaseSynced = true;
            const sbFollowers = await fRes.json();
            if (Array.isArray(sbFollowers)) {
              sbFollowers.forEach(row => {
                const uObj = row.follower_data || { id: row.follower_key, username: row.follower_key };
                if (!followers.some(x => getCleanUserKey(x) === row.follower_key)) {
                  followers.push(uObj);
                }
              });
            }
          }
          if (gRes.ok) {
            const sbFollowing = await gRes.json();
            if (Array.isArray(sbFollowing)) {
              sbFollowing.forEach(row => {
                const uObj = row.target_data || { id: row.target_key, username: row.target_key };
                if (!following.some(x => getCleanUserKey(x) === row.target_key)) {
                  following.push(uObj);
                }
              });
            }
          }
        }
      } catch (e) { }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        supabaseSynced,
        userKey: target,
        followers: followers,
        following: following
      }));
    })();
    return;
  }

  // ── USER POSTS API (GET, POST, DELETE /api/posts) ──
  if (reqPath === '/api/posts') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (req.method === 'GET') {
      const rawUserId = (parsedUrl.searchParams.get('userId') || parsedUrl.searchParams.get('user') || '').trim().replace(/^c_/, '');
      const rawUsername = (parsedUrl.searchParams.get('username') || '').trim();
      let allPosts = loadPosts();

      const cleanIdKey = rawUserId ? getCleanUserKey(rawUserId) : '';
      const cleanUnameKey = rawUsername ? getCleanUserKey(rawUsername) : '';
      const targetUserKey = cleanUnameKey || cleanIdKey;

      // Also fetch & merge from Supabase `user_posts` for cross-device / Vercel persistence
      (async () => {
        try {
          const sbUrl = targetUserKey
            ? `${SUPABASE_CONFIG.url}/rest/v1/user_posts?user_key=eq.${encodeURIComponent(targetUserKey)}&select=id,post_data&order=created_at.desc`
            : `${SUPABASE_CONFIG.url}/rest/v1/user_posts?select=id,post_data&order=created_at.desc&limit=100`;
          const sbRes = await fetch(sbUrl, {
            headers: { 'apikey': SUPABASE_CONFIG.anonKey, 'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}` },
            signal: AbortSignal.timeout(3500)
          });
          if (sbRes.ok) {
            const rows = await sbRes.json();
            if (Array.isArray(rows)) {
              rows.forEach(r => {
                if (r && r.post_data && r.post_data.id) {
                  const idx = allPosts.findIndex(p => p && p.id === r.post_data.id);
                  if (idx === -1) allPosts.unshift(r.post_data);
                  else allPosts[idx] = { ...allPosts[idx], ...r.post_data };
                }
              });
            }
          }
        } catch (e) { }

        if (!rawUserId && !rawUsername) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, posts: allPosts }));
        }

        const filtered = allPosts.filter(p => {
          if (!p) return false;
          const pUid = p.user_id ? String(p.user_id).trim() : '';
          const pAid = p.author_id ? String(p.author_id).trim() : '';
          const pUidClean = pUid ? getCleanUserKey(pUid) : '';
          const pUnameClean = p.user_username ? getCleanUserKey(p.user_username) : '';
          const pAnameClean = p.author_username ? getCleanUserKey(p.author_username) : '';

          if (rawUserId && (pUid === rawUserId || pAid === rawUserId)) return true;
          if (cleanIdKey && (pUidClean === cleanIdKey || pUnameClean === cleanIdKey || pAnameClean === cleanIdKey)) return true;
          if (cleanUnameKey && (pUidClean === cleanUnameKey || pUnameClean === cleanUnameKey || pAnameClean === cleanUnameKey)) return true;
          return false;
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, posts: filtered }));
      })();
      return;
    }

    if (req.method === 'POST') {
      getRequestBody(req, async (err, payload) => {
        if (err || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid post payload' }));
        }
        const allPosts = loadPosts();
        if (Array.isArray(payload)) {
          let updatedCount = 0;
          payload.forEach(item => {
            if (item && item.id) {
              const idx = allPosts.findIndex(p => p && p.id === item.id);
              if (idx >= 0) allPosts[idx] = { ...allPosts[idx], ...item };
              else { allPosts.unshift(item); updatedCount++; }
            }
          });
          savePosts(allPosts);
          // Sync post to Supabase `user_posts` for cross-device visibility
          (async () => {
            try {
              const pUserKey = getCleanUserKey(payload.user_username || payload.user_id || '');
              await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_posts?on_conflict=id`, {
                method: 'POST',
                headers: {
                  'apikey': SUPABASE_CONFIG.anonKey,
                  'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
                  'Content-Type': 'application/json',
                  'Prefer': 'resolution=merge-duplicates,return=minimal'
                },
                body: JSON.stringify({
                  id: String(payload.id),
                  user_key: pUserKey,
                  post_data: payload
                }),
                signal: AbortSignal.timeout(5000)
              });
            } catch (e) { }
          })();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, count: allPosts.length }));
        } else if (payload.id) {
          const idx = allPosts.findIndex(p => p && p.id === payload.id);
          if (idx >= 0) {
            allPosts[idx] = { ...allPosts[idx], ...payload };
          } else {
            allPosts.unshift(payload);
          }
          savePosts(allPosts);
          // Sync post to Supabase `user_posts` for cross-device visibility
          (async () => {
            try {
              const pUserKey = getCleanUserKey(payload.user_username || payload.user_id || '');
              await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_posts?on_conflict=id`, {
                method: 'POST',
                headers: {
                  'apikey': SUPABASE_CONFIG.anonKey,
                  'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
                  'Content-Type': 'application/json',
                  'Prefer': 'resolution=merge-duplicates,return=minimal'
                },
                body: JSON.stringify({
                  id: String(payload.id),
                  user_key: pUserKey,
                  post_data: payload
                }),
                signal: AbortSignal.timeout(5000)
              });
            } catch (e) { }
          })();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, post: payload }));
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing post id' }));
        }
      });
      return;
    }

    if (req.method === 'DELETE') {
      const postId = (parsedUrl.searchParams.get('id') || '').trim();
      if (!postId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Missing id parameter' }));
      }
      let allPosts = loadPosts();
      const initialLen = allPosts.length;
      allPosts = allPosts.filter(p => p && p.id !== postId);
      savePosts(allPosts);
      // Delete from Supabase `user_posts` too
      (async () => {
        try {
          await fetch(`${SUPABASE_CONFIG.url}/rest/v1/user_posts?id=eq.${encodeURIComponent(postId)}`, {
            method: 'DELETE',
            headers: {
              'apikey': SUPABASE_CONFIG.anonKey,
              'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
            },
            signal: AbortSignal.timeout(4000)
          });
        } catch (e) { }
      })();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, deleted: postId, removed: initialLen !== allPosts.length }));
    }
  }

  // ── PRESENCE HEARTBEAT (POST /api/presence/heartbeat) ──
  if (reqPath === '/api/presence/heartbeat') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const now = Date.now();
        const uid = payload.userId ? String(payload.userId).toLowerCase().trim() : '';
        const uname = payload.username ? String(payload.username).replace(/^@/, '').toLowerCase().trim() : '';
        if (uid) LIVE_ONLINE_USERS.set(uid, { lastSeen: now, userId: payload.userId, username: payload.username });
        if (uname) LIVE_ONLINE_USERS.set(uname, { lastSeen: now, userId: payload.userId, username: payload.username });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: true, count: LIVE_ONLINE_USERS.size }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // ── GET LIVE ONLINE USERS (GET /api/presence) ──
  if (reqPath === '/api/presence') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const now = Date.now();
    const onlineList = [];
    for (const [key, val] of LIVE_ONLINE_USERS.entries()) {
      if (now - val.lastSeen <= 35000) {
        onlineList.push(key);
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, online: onlineList }));
  }

  // ── RADAR ONLINE PUBLIC BUDDIES (GET /api/radar/buddies?userId=...) ──
  if (reqPath === '/api/radar/buddies') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const myId = (parsedUrl.searchParams.get('userId') || '').toLowerCase().trim();
    const myUname = (parsedUrl.searchParams.get('username') || '').replace(/^@/, '').toLowerCase().trim();

    const now = Date.now();
    // 1. Get set of online user keys
    const onlineSet = new Set();
    for (const [key, val] of LIVE_ONLINE_USERS.entries()) {
      if (now - val.lastSeen <= 35000) {
        onlineSet.add(key.toLowerCase().trim());
      }
    }

    // 2. Filter registered users: MUST be ONLINE and MUST be PUBLIC (not private)
    const allUsers = loadRegisteredUsers();
    const onlinePublicBuddies = [];

    allUsers.forEach((u, i) => {
      const uId = (u.id || '').toLowerCase().trim();
      const uUname = (u.username || '').replace(/^@/, '').toLowerCase().trim();

      // Skip requester themself
      if ((myId && uId === myId) || (myUname && uUname === myUname)) return;

      // STRICT PRIVACY CHECK: Only PUBLIC allowed (Reject private IDs)
      if (u.is_private === true || u.is_private === 'true') return;

      // STRICT ONLINE CHECK: Must be currently online in LIVE_ONLINE_USERS
      const isOnline = onlineSet.has(uId) || onlineSet.has(uUname) || onlineSet.has('@' + uUname);
      if (!isOnline) return;

      onlinePublicBuddies.push({
        id: u.id,
        userId: u.id,
        name: u.name || u.username,
        username: u.username ? (u.username.startsWith('@') ? u.username : '@' + u.username) : '@buddy',
        avatar_color: u.avatar_color || '#6366f1',
        is_verified: !!u.is_verified,
        is_private: false,
        distance: `${(1.1 + ((i * 0.7) % 3.5)).toFixed(1)} km away`,
        vibe: u.thought_note || '☕ Open for Chat',
        category: (i % 2 === 0) ? 'chill' : 'couples',
        bio: u.bio || 'BUDDY Community Member',
        is_online: true
      });
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ success: true, buddies: onlinePublicBuddies }));
  }

  // 1. Resolve Image API endpoint (Resolves pin.it, Pinterest, Unsplash, Google URLs)
  if (reqPath === '/api/resolve-image') {
    const targetUrl = parsedUrl.searchParams.get('url');

    if (!targetUrl) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ success: false, error: 'Missing url parameter' }));
    }

    resolveImageUrl(targetUrl, (err, directUrl) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      if (err || !directUrl) {
        return res.end(JSON.stringify({ success: false, error: err ? err.message : 'No image found' }));
      }
      return res.end(JSON.stringify({ success: true, imageUrl: directUrl }));
    });
    return;
  }

  // 2. Proxy Image API endpoint (Bypasses any CORS/Referrer blocks)
  if (reqPath === '/api/proxy-image') {
    const targetUrl = parsedUrl.searchParams.get('url');

    if (!targetUrl) {
      res.writeHead(400, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
      return res.end('Missing url');
    }

    try {
      const u = new URL(targetUrl);
      const client = u.protocol === 'https:' ? https : http;
      client.get(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Referer': ''
        }
      }, (proxyRes) => {
        res.writeHead(proxyRes.statusCode, {
          'Content-Type': proxyRes.headers['content-type'] || 'image/jpeg',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=31536000'
        });
        proxyRes.pipe(res);
      }).on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Proxy error: ' + err.message);
      });
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Invalid URL');
    }
    return;
  }

  // 3. WebRTC Signaling API (Dual signaling along with Supabase Realtime)
  if (reqPath === '/api/call-signal') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    if (req.method === 'POST') {
      getRequestBody(req, (err, signal) => {
        try {
          if (err || !signal) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
          }
          const target = signal.targetUserId;
          if (target) {
            if (!callSignalQueues[target]) callSignalQueues[target] = [];
            callSignalQueues[target].push({ ...signal, timestamp: Date.now() });
            callSignalQueues[target] = callSignalQueues[target].filter(s => Date.now() - s.timestamp < 60000);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    if (req.method === 'GET') {
      const userId = parsedUrl.searchParams.get('userId');
      const since = parseInt(parsedUrl.searchParams.get('since') || '0', 10);
      const signals = (callSignalQueues[userId] || []).filter(s => s.timestamp > since);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, signals }));
    }
  }

  // 4. Unknown API route response (Returns JSON 404 instead of HTML)
  if (reqPath.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ success: false, error: 'API route not found' }));
  }

  // 5. Live Reload SSE stream (Local development only)
  if (reqPath === '/live-reload') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    res.write('data: connected\n\n');
    sseClients.push(res);
    req.on('close', () => {
      sseClients = sseClients.filter(c => c !== res);
    });
    return;
  }

  // 6. Static File Serving with SPA Fallback
  let filePath = path.join(ROOT, reqPath);

  if (filePath.endsWith(path.sep) || !path.extname(filePath)) {
    filePath = path.join(filePath, 'index.html');
  }

  const ext = path.extname(filePath).slice(1);
  const contentType = MIME[ext] || 'text/plain';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      // Fallback to index.html for Single Page Application navigation
      const indexPath = path.join(ROOT, 'index.html');
      fs.readFile(indexPath, (indexErr, indexContent) => {
        if (indexErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('404 Not Found');
        } else {
          res.writeHead(200, {
            'Content-Type': MIME.html,
            'Cache-Control': 'no-cache, no-store, must-revalidate'
          });
          res.end(indexContent);
        }
      });
    } else {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache, no-store, must-revalidate'
      });
      res.end(content);
    }
  });
}

const server = http.createServer(handleRequest);

// Listen only when run standalone from command line (e.g. node server.js), not when required by Vercel serverless
if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`BUDDY server running at http://localhost:${PORT}`);
  });
}

module.exports = handleRequest;
