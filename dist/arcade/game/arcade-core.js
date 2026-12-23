/* CYP Arcade core (v1)
   The one shared learning system for every CYP Arcade game.
   Games load it with:
     <script src="/arcade/arcade-core.js"></script>
     <script src="/arcade/questions.js"></script>
   and then talk only to window.CYPArcade.

   What it owns:
   - Saved progress under localStorage "cypArcade": age, coins, misses, sound, games, plus "arcade" (learning stats, owned items).
     Every write re-reads the latest save first, so one game never wipes another game's data.
   - Old save formats from Worry Storm and Brave Quest are converted on read
     (ages "5-7"/"young"/6 -> "little", misses as a list -> { questionId: count }).
   - The question picker: filters by age and topic, never repeats within a session until the pool runs out,
     and weights missed questions (1 + 2 x misses), so a question missed twice shows up about 5x as often until it's answered right.
   - Coins: 10 for a right answer by default, never taken away for a wrong one.
   - A ready-made question card (CYPArcade.ask) with big buttons, a 🔊 Read it to me button, and a kind teach line.

   - Players: several children can share one device. The top-level save fields always belong to the ACTIVE child;
     the others wait in profiles[id]. whoIsPlaying() shows a picker; switchPlayer(id) swaps them.
   - Play log: loadGame(name) records which child played which game each month (plays[childId][YYYY-MM][game]).
     playReport() returns rows of { child, month, game, age, sessions } with no names, for program reporting.

   - Inside the arcade (/arcade/game/...), new play records are posted to /arcade/play with the child's first name,
     for Iowa CYP program records. Outside the arcade nothing leaves the device.
*/
(function (root) {
  'use strict';

  var KEY = 'cypArcade';
  var VERSION = 1;
  var ID_RE = /^[a-z]{3}-\d{3}$/;

  var AGES = {
    little: { key: 'little', label: 'Ages 5–7', short: '5–7', choices: 3, readAloud: true },
    middle: { key: 'middle', label: 'Ages 8–11', short: '8–11', choices: 4, readAloud: false },
    teen:   { key: 'teen',   label: 'Ages 12+',  short: '12+',  choices: 4, readAloud: false }
  };
  var AGE_ORDER = ['little', 'middle', 'teen'];

  var TOPICS = {
    dep: { label: 'Deployment & homecoming', icon: '🏠' },
    mil: { label: 'Guard life', icon: '🎖️' },
    fee: { label: 'Feelings', icon: '💛' },
    res: { label: 'Coping skills', icon: '🧠' },
    fri: { label: 'Friends & school', icon: '🤝' },
    rdy: { label: 'Be ready', icon: '🔦' },
    dig: { label: 'Online safety', icon: '🔒' },
    hlt: { label: 'Healthy habits', icon: '🍎' },
    mon: { label: 'Money smarts', icon: '🪙' }
  };
  // Older banks used full words for topics.
  var TOPIC_ALIAS = {
    deployment: 'dep', homecoming: 'dep', 'military life': 'mil', guard: 'mil', military: 'mil',
    feelings: 'fee', resilience: 'res', coping: 'res', friends: 'fri', friendship: 'fri', school: 'fri',
    readiness: 'rdy', ready: 'rdy', emergency: 'rdy', digital: 'dig', online: 'dig', opsec: 'dig',
    health: 'hlt', healthy: 'hlt', money: 'mon'
  };

  var COINS = { right: 10, wrong: 0, finish: 25 };

  var RIGHT_LINES = ['Nice work!', 'You got it!', 'That\'s right!', 'Great thinking!', 'Way to go!', 'Spot on!'];
  var WRONG_LINES = ['Good try!', 'Nice effort!', 'Close one!', 'Thanks for trying!', 'Good thinking. Here\'s the answer:'];

  /* ---------------- helpers ---------------- */
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

  /* ---------------- storage (with in-memory fallback) ---------------- */
  var memStore = null;
  function rawGet() {
    try { return root.localStorage.getItem(KEY); } catch (e) { return memStore; }
  }
  function rawSet(str) {
    memStore = str;
    try { root.localStorage.setItem(KEY, str); return true; } catch (e) { return false; }
  }

  /* ---------------- normalizing old formats ---------------- */
  var AGE_ALIAS = {
    little: 'little', l: 'little', young: 'little', kids: 'little', '5-7': 'little', '5–7': 'little', '4-7': 'little', '6-8': 'little',
    middle: 'middle', m: 'middle', mid: 'middle', '8-11': 'middle', '8–11': 'middle', '9-12': 'middle',
    teen: 'teen', t: 'teen', teens: 'teen', '12+': 'teen', '12-17': 'teen', '12–17': 'teen', '13+': 'teen', '13-17': 'teen'
  };
  function normAge(a) {
    if (a === null || a === undefined || a === '') return null;
    if (typeof a === 'number' && isFinite(a)) return a < 8 ? 'little' : a < 12 ? 'middle' : 'teen';
    var s = String(a).toLowerCase().trim();
    if (AGE_ALIAS[s]) return AGE_ALIAS[s];
    var n = parseInt(s, 10);
    if (!isNaN(n)) return n < 8 ? 'little' : n < 12 ? 'middle' : 'teen';
    return null;
  }
  function normTopic(t) {
    if (!t) return null;
    var s = String(t).toLowerCase().trim();
    if (TOPICS[s]) return s;
    return TOPIC_ALIAS[s] || s;
  }

  // Misses always become { questionId: count }. Lists from older games are counted up.
  function normMisses(m) {
    var out = {};
    function add(id, n) {
      if (!id || !ID_RE.test(id)) return;
      out[id] = (out[id] || 0) + (n || 1);
    }
    if (Array.isArray(m)) {
      m.forEach(function (e) {
        if (typeof e === 'string') {
          if (ID_RE.test(e)) add(e, 1);
          else { var byP = byPrompt[e.toLowerCase()]; if (byP) add(byP.id, 1); }
        } else if (isObj(e)) {
          if (e.id || e.qid) add(e.id || e.qid, 1);
          else if (typeof e.q === 'string') {
            if (ID_RE.test(e.q)) add(e.q, 1);
            else { var hit = byPrompt[e.q.toLowerCase()]; if (hit) add(hit.id, 1); }
          }
        }
      });
    } else if (isObj(m)) {
      Object.keys(m).forEach(function (k) {
        var v = m[k];
        if (ID_RE.test(k) && typeof v === 'number' && v > 0) out[k] = Math.min(20, Math.round(v));
      });
    }
    Object.keys(out).forEach(function (k) { out[k] = Math.min(20, out[k]); });
    return out;
  }

  function normalize(s) {
    if (!isObj(s)) s = {};
    s.age = normAge(s.age);
    s.coins = Math.max(0, Math.floor(Number(s.coins) || 0));
    s.misses = normMisses(s.misses);
    s.sound = s.sound !== false && s.sound !== 'off' && s.sound !== 0;
    if (!isObj(s.games)) s.games = {};
    var a = isObj(s.arcade) ? s.arcade : {};
    a.v = VERSION;
    a.asked = Math.max(0, Number(a.asked) || 0);
    a.right = Math.max(0, Number(a.right) || 0);
    a.streak = Math.max(0, Number(a.streak) || 0);
    a.bestStreak = Math.max(a.streak, Number(a.bestStreak) || 0);
    a.coinsEarned = Math.max(0, Number(a.coinsEarned) || 0);
    if (!isObj(a.topics)) a.topics = {};
    if (!isObj(a.byGame)) a.byGame = {};
    if (!Array.isArray(a.owned)) a.owned = [];
    s.arcade = a;
    // Players: the top-level fields are always the ACTIVE child's. Other children's fields wait in s.profiles[id].
    if (!Array.isArray(s.players)) s.players = [];
    s.players = s.players.filter(function (p) { return isObj(p) && p.id; });
    if (!s.players.length) { s.players.push({ id: newId(), name: 'Player 1', created: Date.now() }); s._fresh = true; }
    if (!s.activeId || !s.players.some(function (p) { return p.id === s.activeId; })) s.activeId = s.players[0].id;
    if (!isObj(s.profiles)) s.profiles = {};
    delete s.profiles[s.activeId];
    if (!isObj(s.plays)) s.plays = {};
    if (!isObj(s.reported)) s.reported = {};
    return s;
  }
  function newId() { return 'p' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4); }
  var PROFILE_FIELDS = ['age', 'coins', 'misses', 'sound', 'games', 'arcade'];
  function blankProfile(age) { return { age: normAge(age), coins: 0, misses: {}, sound: true, games: {}, arcade: {} }; }
  function monthKey(t) { var d = new Date(t || Date.now()); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }

  function read() {
    var s = null;
    try { s = JSON.parse(rawGet() || 'null'); } catch (e) { s = null; }
    s = normalize(s);
    if (s._fresh) { delete s._fresh; rawSet(JSON.stringify(s)); }
    return s;
  }

  var listeners = [];
  function emit(s, source) {
    listeners.forEach(function (fn) { try { fn(clone(s), source); } catch (e) { } });
  }

  // update(fn): read the newest save, let fn change it, write it back. Returns the saved state.
  function update(fn) {
    var s = read();
    var r = fn(s);
    if (r && isObj(r)) s = r;
    s = normalize(s);
    delete s._fresh;
    s.arcade.lastSaved = Date.now();
    rawSet(JSON.stringify(s));
    emit(s, 'local');
    return s;
  }

  if (root.addEventListener) {
    root.addEventListener('storage', function (e) {
      if (e.key === KEY) emit(read(), 'other-tab');
    });
  }

  /* ---------------- question bank ---------------- */
  var bank = [];
  var byId = {};
  var byPrompt = {};

  function cleanQuestion(q) {
    if (!isObj(q) || !q.id || !q.prompt || !q.correct || !Array.isArray(q.wrong) || !q.wrong.length) return null;
    var ages = (Array.isArray(q.ages) ? q.ages : [q.ages]).map(normAge).filter(Boolean);
    if (!ages.length) ages = AGE_ORDER.slice();
    return Object.freeze({
      id: String(q.id),
      topic: normTopic(q.topic) || String(q.id).split('-')[0],
      ages: Object.freeze(ages.filter(function (a, i) { return ages.indexOf(a) === i; })),
      prompt: String(q.prompt),
      correct: String(q.correct),
      wrong: Object.freeze(q.wrong.map(String).filter(function (w) { return w !== q.correct; })),
      teach: q.teach ? String(q.teach) : '',
      src: q.src || ''
    });
  }

  function registerQuestions(list) {
    var added = 0;
    (list || []).forEach(function (raw) {
      var q = cleanQuestion(raw);
      if (!q) return;
      if (byId[q.id]) bank.splice(bank.indexOf(byId[q.id]), 1);
      bank.push(q); byId[q.id] = q; byPrompt[q.prompt.toLowerCase()] = q;
      added++;
    });
    return added;
  }
  if (Array.isArray(root.CYP_QUESTIONS)) registerQuestions(root.CYP_QUESTIONS);

  function currentAge(opt) { return normAge(opt) || read().age || 'middle'; }

  function questions(filter) {
    filter = filter || {};
    var age = filter.age === 'all' ? null : currentAge(filter.age);
    var topics = filter.topics ? [].concat(filter.topics).map(normTopic) : null;
    return bank.filter(function (q) {
      if (age && q.ages.indexOf(age) < 0) return false;
      if (topics && topics.indexOf(q.topic) < 0) return false;
      return true;
    });
  }

  // Questions asked this page session, so nothing repeats until the pool runs out.
  var sessionSeen = {};
  var session = { asked: 0, right: 0, coins: 0, topics: {}, startedAt: Date.now() };

  function next(opt) {
    opt = opt || {};
    var pool = questions(opt);
    if (!pool.length && opt.topics) pool = questions({ age: opt.age }); // topic too narrow: fall back to any topic
    if (!pool.length) pool = questions({ age: 'all' });
    if (!pool.length) return null;
    var exclude = opt.exclude ? [].concat(opt.exclude) : [];
    var fresh = pool.filter(function (q) { return !sessionSeen[q.id] && exclude.indexOf(q.id) < 0; });
    if (!fresh.length) {
      pool.forEach(function (q) { delete sessionSeen[q.id]; });
      fresh = pool.filter(function (q) { return exclude.indexOf(q.id) < 0; });
      if (!fresh.length) fresh = pool;
    }
    var misses = read().misses;
    var total = 0;
    var weights = fresh.map(function (q) { var w = 1 + 2 * (misses[q.id] || 0); total += w; return w; });
    var r = Math.random() * total, chosen = fresh[fresh.length - 1];
    for (var i = 0; i < fresh.length; i++) { r -= weights[i]; if (r <= 0) { chosen = fresh[i]; break; } }
    sessionSeen[chosen.id] = true;
    return chosen;
  }

  // Shuffled answer choices: the right one plus (n - 1) wrong ones. n defaults to the age group's setting.
  function choices(q, n) {
    if (typeof q === 'string') q = byId[q];
    if (!q) return [];
    n = n || AGES[currentAge()].choices;
    n = Math.max(2, Math.min(n, q.wrong.length + 1));
    return shuffle([q.correct].concat(shuffle(q.wrong).slice(0, n - 1)));
  }

  // Record an answer. pick is the chosen text (or true/false). Returns { correct, teach, coins, streak, q }.
  function answer(q, pickValue, opt) {
    opt = opt || {};
    if (typeof q === 'string') q = byId[q];
    if (!q) return null;
    var correct = pickValue === true || pickValue === q.correct;
    var reward = correct ? (opt.coins != null ? opt.coins : COINS.right) : (opt.consolation != null ? opt.consolation : COINS.wrong);
    reward = Math.max(0, Math.floor(reward));
    var game = opt.game || 'arcade';
    var saved = update(function (s) {
      var m = s.misses;
      if (correct) { if (m[q.id]) { m[q.id] -= 1; if (m[q.id] <= 0) delete m[q.id]; } }
      else m[q.id] = Math.min(20, (m[q.id] || 0) + 1);
      var a = s.arcade;
      a.asked++; if (correct) a.right++;
      a.streak = correct ? a.streak + 1 : 0;
      a.bestStreak = Math.max(a.bestStreak, a.streak);
      var t = a.topics[q.topic] = isObj(a.topics[q.topic]) ? a.topics[q.topic] : { asked: 0, right: 0 };
      t.asked++; if (correct) t.right++;
      var g = a.byGame[game] = isObj(a.byGame[game]) ? a.byGame[game] : { asked: 0, right: 0 };
      g.asked++; if (correct) g.right++;
      s.coins += reward; a.coinsEarned += reward;
    });
    session.asked++; if (correct) session.right++;
    session.coins += reward;
    session.topics[q.topic] = (session.topics[q.topic] || 0) + 1;
    return { correct: correct, teach: q.teach, correctAnswer: q.correct, coins: reward, streak: saved.arcade.streak, q: q };
  }

  /* ---------------- wallet, settings, per-game data ---------------- */
  var api = {
    version: VERSION,
    KEY: KEY,
    AGES: AGES,
    AGE_ORDER: AGE_ORDER,
    TOPICS: TOPICS,
    COINS: COINS,

    get: function () { return clone(read()); },
    update: function (fn) { return clone(update(fn)); },
    onChange: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },

    age: function () { return read().age; },
    ageInfo: function () { return AGES[currentAge()]; },
    setAge: function (a) { var k = normAge(a); if (!k) return null; update(function (s) { s.age = k; }); return k; },

    sound: function () { return read().sound; },
    setSound: function (on) { update(function (s) { s.sound = !!on; }); return !!on; },

    coins: function () { return read().coins; },
    addCoins: function (n, game) {
      n = Math.floor(Number(n) || 0);
      if (n <= 0) return read().coins;
      return update(function (s) {
        s.coins += n; s.arcade.coinsEarned += n;
        if (game) { var g = s.arcade.byGame[game] = isObj(s.arcade.byGame[game]) ? s.arcade.byGame[game] : { asked: 0, right: 0 }; g.coins = (g.coins || 0) + n; }
      }).coins;
    },
    spendCoins: function (n) {
      n = Math.floor(Number(n) || 0);
      var ok = false;
      update(function (s) { if (n >= 0 && s.coins >= n) { s.coins -= n; ok = true; } });
      return ok;
    },
    owns: function (itemId) { return read().arcade.owned.indexOf(itemId) >= 0; },
    owned: function () { return read().arcade.owned.slice(); },
    buy: function (itemId, cost) {
      var ok = false;
      update(function (s) {
        if (s.arcade.owned.indexOf(itemId) >= 0) { ok = true; return; }
        cost = Math.max(0, Math.floor(Number(cost) || 0));
        if (s.coins >= cost) { s.coins -= cost; s.arcade.owned.push(itemId); ok = true; }
      });
      return ok;
    },

    // Per-game data lives at games[name]. load merges in defaults; save replaces only that game's entry.
    loadGame: function (name, defaults) {
      api.markPlayed(name);
      var g = read().games[name];
      var out = clone(defaults || {});
      if (isObj(g)) Object.keys(g).forEach(function (k) { out[k] = g[k]; });
      return out;
    },
    saveGame: function (name, data) { update(function (s) { s.games[name] = clone(data); }); },

    // Results belong to the active profile and stay on this device.
    recordResult: function (game, score, detail) {
      if (!Number.isFinite(score) || score < 0) return false;
      update(function (s) {
        var results = s.arcade.results;
        if (!isObj(results)) results = s.arcade.results = {};
        var history = Array.isArray(results[game]) ? results[game] : [];
        results[game] = [{ score: Math.floor(score), detail: String(detail || ''), at: Date.now() }].concat(history).slice(0, 20);
      });
      return true;
    },
    resultHistory: function () {
      var s = read();
      return clone(isObj(s.arcade.results) ? s.arcade.results : {});
    },

    // Questions
    registerQuestions: registerQuestions,
    questions: function (f) { return questions(f).slice(); },
    question: function (id) { return byId[id] || null; },
    next: next,
    choices: choices,
    answer: answer,
    missCount: function (id) { return read().misses[id] || 0; },
    session: function () { return clone(session); },
    stats: function () { var s = read(); return { asked: s.arcade.asked, right: s.arcade.right, streak: s.arcade.streak, bestStreak: s.arcade.bestStreak, topics: clone(s.arcade.topics), byGame: clone(s.arcade.byGame), coinsEarned: s.arcade.coinsEarned }; },

    // Read aloud
    canSpeak: function () { return !!(root.speechSynthesis && root.SpeechSynthesisUtterance); },
    speak: function (text, opt) {
      if (!api.canSpeak()) return false;
      try {
        root.speechSynthesis.cancel();
        var u = new root.SpeechSynthesisUtterance(String(text));
        u.rate = (opt && opt.rate) || 0.92; u.pitch = 1.05; u.lang = 'en-US';
        root.speechSynthesis.speak(u);
        return true;
      } catch (e) { return false; }
    },
    stopSpeaking: function () { try { root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) { } },

    // Test hooks
    _normalize: function (s) { return normalize(clone(s)); },
    _resetSession: function () { sessionSeen = {}; session = { asked: 0, right: 0, coins: 0, topics: {}, startedAt: Date.now() }; }
  };

  /* ---------------- players (one device, several children) ---------------- */
  function playerList(s) {
    return s.players.map(function (p) {
      var prof = p.id === s.activeId ? s : (s.profiles[p.id] || blankProfile());
      return { id: p.id, name: p.name, avatar: p.avatar || '', age: normAge(prof.age), coins: prof.coins || 0, active: p.id === s.activeId };
    });
  }
  var chosenThisSession = false;
  try { chosenThisSession = root.sessionStorage.getItem('cypArcadeChosen') === '1'; } catch (e) { }
  function markChosen() { chosenThisSession = true; try { root.sessionStorage.setItem('cypArcadeChosen', '1'); } catch (e) { } }

  api.players = function () { return playerList(read()); };
  api.player = function () { var s = read(); return playerList(s).filter(function (p) { return p.active; })[0]; };
  api.addPlayer = function (name, age, avatar) {
    var id = newId();
    update(function (s) {
      s.players.push({ id: id, name: String(name || 'Player ' + (s.players.length + 1)).slice(0, 20), avatar: avatar || '', created: Date.now() });
      s.profiles[id] = blankProfile(age);
    });
    return id;
  };
  api.renamePlayer = function (id, name, avatar) {
    update(function (s) {
      s.players.forEach(function (p) { if (p.id === id) { if (name) p.name = String(name).slice(0, 20); if (avatar != null) p.avatar = avatar; } });
      if (name) Object.keys(s.reported).forEach(function (k) { if (k.indexOf(id + '|') === 0) delete s.reported[k]; });
    });
    scheduleSync();
  };
  // Switch the active child: park the current child's fields in profiles, bring the chosen child's to the top level.
  api.switchPlayer = function (id) {
    var ok = false;
    update(function (s) {
      if (id === s.activeId) { ok = true; return; }
      if (!s.players.some(function (p) { return p.id === id; })) return;
      var park = {};
      PROFILE_FIELDS.forEach(function (f) { park[f] = s[f]; });
      s.profiles[s.activeId] = park;
      var next = isObj(s.profiles[id]) ? s.profiles[id] : blankProfile();
      PROFILE_FIELDS.forEach(function (f) { s[f] = next[f]; });
      delete s.profiles[id];
      s.activeId = id; ok = true;
    });
    if (ok) { markChosen(); sessionSeen = {}; }
    return ok;
  };
  api.removePlayer = function (id) {
    var ok = false;
    update(function (s) {
      if (id === s.activeId || s.players.length <= 1) return;
      s.players = s.players.filter(function (p) { return p.id !== id; });
      delete s.profiles[id]; delete s.plays[id]; ok = true;
    });
    return ok;
  };
  // Monthly play log per child: plays[childId]['2026-12'][game] = { first, last, n, age }. Names never go in here.
  api.markPlayed = function (game) {
    if (!game) return;
    update(function (s) {
      var by = s.plays[s.activeId] = isObj(s.plays[s.activeId]) ? s.plays[s.activeId] : {};
      var m = by[monthKey()] = isObj(by[monthKey()]) ? by[monthKey()] : {};
      var e = m[game] = isObj(m[game]) ? m[game] : { first: Date.now(), n: 0 };
      e.last = Date.now(); e.n++; e.age = s.age;
    });
    scheduleSync();
  };
  // For program reporting: one row per child per game per month. No names.
  api.playReport = function (month) {
    var s = read(), rows = [];
    Object.keys(s.plays).forEach(function (pid) {
      Object.keys(s.plays[pid]).forEach(function (mk) {
        if (month && mk !== month) return;
        Object.keys(s.plays[pid][mk]).forEach(function (g) {
          var e = s.plays[pid][mk][g];
          rows.push({ child: pid, month: mk, game: g, age: e.age || null, sessions: e.n, first: e.first, last: e.last });
        });
      });
    });
    return rows;
  };

  /* Sending play records (arcade only). Inside /arcade/game/ the core posts new or changed rows to /arcade/play:
     { child_id, child_name, age_group, game, month, sessions, first_played, last_played }.
     The site checks the family's signup cookie and forwards them to cyp-admin. A row is marked sent only after the server says ok,
     so records made offline go out the next time the arcade is online. */
  var reportUrl = null, syncTimer = 0, syncing = false;
  try { if (/^\/arcade\/game\//.test(root.location.pathname)) reportUrl = '/arcade/play'; } catch (e) { }
  function prevMonthKey() { var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return monthKey(d.getTime()); }
  function scheduleSync() { if (!reportUrl || !root.fetch) return; clearTimeout(syncTimer); syncTimer = setTimeout(function () { api.syncPlays(); }, 1500); }
  api.setReportUrl = function (u) { reportUrl = u || null; };
  api.namesShared = function () { return !!reportUrl; };
  api.pendingRecords = function () {
    var s = read(), names = {}, rows = [];
    s.players.forEach(function (p) { names[p.id] = p.name; });
    [monthKey(), prevMonthKey()].forEach(function (mk) {
      Object.keys(s.plays).forEach(function (pid) {
        var m = s.plays[pid] && s.plays[pid][mk]; if (!isObj(m) || !names[pid]) return;
        Object.keys(m).forEach(function (g) {
          var e = m[g]; if (s.reported[pid + '|' + mk + '|' + g] === e.n) return;
          rows.push({ child_id: pid, child_name: names[pid], age_group: normAge(e.age) || null, game: g, month: mk, sessions: e.n,
            first_played: new Date(e.first).toISOString(), last_played: new Date(e.last || e.first).toISOString() });
        });
      });
    });
    return rows.slice(0, 50);
  };
  api.syncPlays = function () {
    if (!reportUrl || syncing || !root.fetch) return Promise.resolve(false);
    var rows = api.pendingRecords();
    if (!rows.length) return Promise.resolve(true);
    syncing = true;
    return root.fetch(reportUrl, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ records: rows }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        syncing = false;
        if (!j || j.ok !== true) return false;
        update(function (s) { rows.forEach(function (r) { s.reported[r.child_id + '|' + r.month + '|' + r.game] = r.sessions; }); });
        return true;
      })
      .catch(function () { syncing = false; return false; });
  };
  if (root.addEventListener) root.addEventListener('online', function () { scheduleSync(); });

  // whoIsPlaying(): with one child, resolves right away. With more, shows a picker once per browser session
  // (or every time with { force: true }). Resolves with the chosen player. Games should reload their data after a switch.
  var PCSS = '.cypp-back{position:fixed;inset:0;z-index:2147483001;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(12,20,16,.7);font-family:var(--cypq-font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}' +
    '.cypp-card,.cypp-card *{box-sizing:border-box}.cypp-card{width:min(480px,100%);max-height:100%;overflow:auto;background:#fffdf7;color:#1e2a3a;border-radius:22px;border:3px solid #2f6b3a;padding:18px;box-shadow:0 18px 50px rgba(0,0,0,.35)}' +
    '.cypp-card h2{margin:0 0 12px;font-size:22px;text-align:center}.cypp-list{display:grid;gap:10px}' +
    '.cypp-p{display:flex;align-items:center;gap:12px;min-height:60px;padding:8px 14px;border-radius:16px;border:2px solid #cfd8cf;background:#fff;font:inherit;font-size:18px;font-weight:800;text-align:left;cursor:pointer;color:inherit}' +
    '.cypp-p .av{font-size:30px;width:40px;text-align:center}.cypp-p small{display:block;font-size:13px;font-weight:600;opacity:.7}.cypp-p.on{border-color:#2f6b3a;background:#eef6ec}' +
    '.cypp-add{margin-top:12px;display:grid;gap:8px}.cypp-add input{min-height:48px;border-radius:12px;border:2px solid #cfd8cf;padding:0 12px;font:inherit;font-size:17px}' +
    '.cypp-ages{display:flex;gap:6px;flex-wrap:wrap}.cypp-ages button{flex:1;min-height:44px;border-radius:12px;border:2px solid #cfd8cf;background:#fff;font:inherit;font-weight:800;cursor:pointer}' +
    '.cypp-ages button.on{background:#2f6b3a;color:#fff;border-color:#2f6b3a}.cypp-btn{min-height:50px;border:0;border-radius:14px;background:#2f6b3a;color:#fff;font:inherit;font-size:17px;font-weight:800;cursor:pointer}' +
    '.cypp-btn.ghost{background:#efe7d2;color:#1e2a3a}.cypp-note{font-size:13px;opacity:.75;text-align:center;margin-top:10px}';
  var AVATARS = ['🦊', '🐻', '🐼', '🐯', '🦁', '🐸', '🐵', '🦄', '🐙', '🦖', '🐧', '🐢'];
  api.AVATARS = AVATARS;
  api.whoIsPlaying = function (opt) {
    opt = opt || {};
    return new Promise(function (resolve) {
      var list = api.players();
      if (!root.document || (!opt.force && (list.length <= 1 || chosenThisSession))) { if (list.length <= 1) markChosen(); resolve(api.player()); return; }
      if (!root.document.getElementById('cypp-css')) { var st = root.document.createElement('style'); st.id = 'cypp-css'; st.textContent = PCSS; root.document.head.appendChild(st); }
      var back = el('div', 'cypp-back'); back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true'); back.setAttribute('aria-label', 'Who is playing?');
      var card = el('div', 'cypp-card'); back.appendChild(card);
      function done(p) { if (back.parentNode) back.parentNode.removeChild(back); markChosen(); resolve(p); }
      function render(adding) {
        card.innerHTML = '';
        card.appendChild(el('h2', '', adding ? 'Let\u2019s get you set up!' : 'Who\u2019s playing?'));
        if (!adding) {
          var l = el('div', 'cypp-list');
          api.players().forEach(function (p, i) {
            var b = el('button', 'cypp-p' + (p.active ? ' on' : '')); b.type = 'button';
            b.appendChild(el('span', 'av', p.avatar || AVATARS[i % AVATARS.length]));
            var t = el('span', '', p.name); t.appendChild(el('small', '', (p.age ? AGES[p.age].label : 'Age not set') + ' \u00b7 ' + p.coins + ' coins')); b.appendChild(t);
            b.addEventListener('click', function () { api.switchPlayer(p.id); done(api.player()); });
            l.appendChild(b);
          });
          card.appendChild(l);
          var add = el('button', 'cypp-btn ghost', '+ New player'); add.type = 'button'; add.style.marginTop = '12px'; add.style.width = '100%';
          add.addEventListener('click', function () { render(true); }); card.appendChild(add);
          card.appendChild(el('div', 'cypp-note', reportUrl ? 'Each player has their own coins and progress. First names are shared with Iowa CYP for program records.' : 'Each player has their own coins and progress. Names stay on this device.'));
          var first = card.querySelector('button'); if (first) first.focus();
        } else {
          var f = el('div', 'cypp-add'), age = null, av = AVATARS[api.players().length % AVATARS.length];
          var inp = el('input'); inp.placeholder = reportUrl ? 'Your first name' : 'Your first name or nickname'; inp.maxLength = 20; inp.setAttribute('aria-label', inp.placeholder);
          var ages = el('div', 'cypp-ages');
          AGE_ORDER.forEach(function (k) { var b = el('button', '', AGES[k].label); b.type = 'button'; b.addEventListener('click', function () { age = k; Array.prototype.forEach.call(ages.children, function (c) { c.classList.remove('on'); }); b.classList.add('on'); }); ages.appendChild(b); });
          var avs = el('div', 'cypp-ages'); avs.style.cssText = 'display:grid;grid-template-columns:repeat(6,1fr)';
          AVATARS.slice(0, 6).forEach(function (a) { var b = el('button', a === av ? 'on' : '', a); b.type = 'button'; b.style.fontSize = '22px'; b.addEventListener('click', function () { av = a; Array.prototype.forEach.call(avs.children, function (c) { c.classList.remove('on'); }); b.classList.add('on'); }); avs.appendChild(b); });
          var go = el('button', 'cypp-btn', 'Let\u2019s play!'); go.type = 'button';
          go.addEventListener('click', function () {
            if (!inp.value.trim()) { inp.focus(); return; }
            if (!age) { ages.firstChild.focus(); return; }
            var id = api.addPlayer(inp.value.trim(), age, av); api.switchPlayer(id); done(api.player());
          });
          var back2 = el('button', 'cypp-btn ghost', 'Back'); back2.type = 'button'; back2.addEventListener('click', function () { render(false); });
          f.appendChild(inp); f.appendChild(el('div', '', 'How old are you?')); f.appendChild(ages); f.appendChild(el('div', '', 'Pick your buddy')); f.appendChild(avs); f.appendChild(go); f.appendChild(back2);
          card.appendChild(f); inp.focus();
        }
      }
      render(opt.add === true);
      root.document.body.appendChild(back);
    });
  };

  /* ---------------- ready-made question card ---------------- */
  var CSS = '' +
    '.cypq-back{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;' +
    'background:rgba(12,20,16,.62);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);animation:cypq-fade .18s ease-out;' +
    'font-family:var(--cypq-font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}' +
    '.cypq-card,.cypq-card *{box-sizing:border-box}' +
    '.cypq-card{width:min(520px,100%);max-height:calc(100% - 8px);overflow:auto;background:var(--cypq-bg,#fffdf7);color:var(--cypq-ink,#1e2a3a);' +
    'border-radius:22px;box-shadow:0 18px 50px rgba(0,0,0,.35);border:3px solid var(--cypq-accent,#2f6b3a);padding:18px 18px 16px;animation:cypq-pop .22s cubic-bezier(.2,1.4,.4,1)}' +
    '.cypq-top{display:flex;align-items:center;gap:8px;margin-bottom:10px}' +
    '.cypq-chip{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;letter-spacing:.02em;padding:5px 10px;border-radius:999px;background:var(--cypq-chip,#e7efe6);color:var(--cypq-accent,#2f6b3a)}' +
    '.cypq-title{margin-left:auto;font-size:13px;font-weight:700;opacity:.7}' +
    '.cypq-prompt{font-size:clamp(19px,4.6vw,23px);line-height:1.3;font-weight:800;margin:4px 0 14px}' +
    '.cypq-say{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;margin:-4px 0 12px;border-radius:12px;border:2px solid var(--cypq-accent,#2f6b3a);' +
    'background:transparent;color:var(--cypq-accent,#2f6b3a);font:inherit;font-size:15px;font-weight:700;cursor:pointer}' +
    '.cypq-opts{display:grid;gap:10px}' +
    '.cypq-opt{display:flex;align-items:center;gap:12px;width:100%;min-height:54px;padding:10px 14px;border-radius:14px;border:2px solid #cfd8cf;background:#fff;color:inherit;' +
    'font:inherit;font-size:clamp(16px,4vw,18px);font-weight:650;text-align:left;cursor:pointer;transition:transform .08s,border-color .15s,background .15s}' +
    '.cypq-opt:hover:not(:disabled){border-color:var(--cypq-accent,#2f6b3a);transform:translateY(-1px)}' +
    '.cypq-opt:focus-visible,.cypq-say:focus-visible,.cypq-go:focus-visible{outline:3px solid #f2b705;outline-offset:2px}' +
    '.cypq-num{flex:0 0 30px;height:30px;border-radius:50%;display:grid;place-items:center;background:#eef2ee;font-size:14px;font-weight:800}' +
    '.cypq-opt:disabled{cursor:default}' +
    '.cypq-opt.is-right{border-color:#1f8a4c;background:#e3f6ea}' +
    '.cypq-opt.is-right .cypq-num{background:#1f8a4c;color:#fff}' +
    '.cypq-opt.is-wrong{border-color:#c2410c;background:#fdeee6}' +
    '.cypq-opt.is-wrong .cypq-num{background:#c2410c;color:#fff}' +
    '.cypq-opt.is-dim{opacity:.55}' +
    '.cypq-mark{margin-left:auto;font-size:14px;font-weight:800;white-space:nowrap}' +
    '.cypq-fb{margin-top:14px;padding:12px 14px;border-radius:14px;background:#f3f6f1;font-size:16px;line-height:1.4;animation:cypq-fade .2s}' +
    '.cypq-fb b{display:block;font-size:18px;margin-bottom:4px}' +
    '.cypq-coins{display:inline-block;margin-left:6px;font-weight:800;color:#8a5a00}' +
    '.cypq-go{display:block;width:100%;min-height:52px;margin-top:12px;border:0;border-radius:14px;background:var(--cypq-accent,#2f6b3a);color:#fff;font:inherit;font-size:18px;font-weight:800;cursor:pointer}' +
    '@keyframes cypq-fade{from{opacity:0}to{opacity:1}}' +
    '@keyframes cypq-pop{from{transform:scale(.92);opacity:0}to{transform:scale(1);opacity:1}}' +
    '@media (prefers-reduced-motion:reduce){.cypq-back,.cypq-card,.cypq-fb{animation:none}.cypq-opt{transition:none}}' +
    '@media (max-height:520px){.cypq-card{padding:12px 14px}.cypq-prompt{margin-bottom:8px}.cypq-opts{grid-template-columns:1fr 1fr;gap:8px}.cypq-opt{min-height:48px}}';

  function injectCss() {
    if (!root.document || root.document.getElementById('cypq-css')) return;
    var st = root.document.createElement('style');
    st.id = 'cypq-css'; st.textContent = CSS;
    root.document.head.appendChild(st);
  }
  function el(tag, cls, text) {
    var e = root.document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  var openCard = null;

  // ask(options) shows a question card and resolves with the answer result once the player taps Continue.
  // options: { age, topics, game, coins, consolation, title, q (id or question), readAloud (bool), accent, onAnswer(result) }
  api.ask = function (opt) {
    opt = opt || {};
    return new Promise(function (resolve) {
      if (!root.document) { resolve(null); return; }
      if (openCard) openCard.close();
      injectCss();
      var age = currentAge(opt.age);
      var q = opt.q ? (typeof opt.q === 'string' ? byId[opt.q] : cleanQuestion(opt.q)) : next({ age: age, topics: opt.topics, exclude: opt.exclude });
      if (!q) { resolve(null); return; }
      var opts = choices(q, opt.choices || AGES[age].choices);
      var lastFocus = root.document.activeElement;

      var back = el('div', 'cypq-back');
      back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true');
      var card = el('div', 'cypq-card');
      if (opt.accent) card.style.setProperty('--cypq-accent', opt.accent);
      back.appendChild(card);

      var top = el('div', 'cypq-top');
      var topic = TOPICS[q.topic] || { label: q.topic, icon: '❓' };
      top.appendChild(el('span', 'cypq-chip', topic.icon + ' ' + topic.label));
      top.appendChild(el('span', 'cypq-title', opt.title || 'Brave Question'));
      card.appendChild(top);

      var pr = el('div', 'cypq-prompt', q.prompt);
      pr.id = 'cypq-p-' + Math.random().toString(36).slice(2, 8);
      back.setAttribute('aria-labelledby', pr.id);
      card.appendChild(pr);

      var showSay = opt.readAloud != null ? opt.readAloud : true;
      if (showSay && api.canSpeak()) {
        var say = el('button', 'cypq-say', '🔊 Read it to me');
        say.type = 'button';
        say.addEventListener('click', function () {
          var t = q.prompt + '. ' + opts.map(function (o, i) { return 'Answer ' + (i + 1) + ': ' + o; }).join('. ');
          api.speak(t);
        });
        card.appendChild(say);
      }

      var list = el('div', 'cypq-opts');
      var buttons = opts.map(function (text, i) {
        var b = el('button', 'cypq-opt');
        b.type = 'button';
        b.appendChild(el('span', 'cypq-num', String(i + 1)));
        b.appendChild(el('span', '', text));
        b.addEventListener('click', function () { choose(i); });
        list.appendChild(b);
        return b;
      });
      card.appendChild(list);

      var done = false, result = null;
      function choose(i) {
        if (done) return;
        done = true;
        api.stopSpeaking();
        result = answer(q, opts[i], { game: opt.game, coins: opt.coins, consolation: opt.consolation });
        buttons.forEach(function (b, j) {
          b.disabled = true;
          if (opts[j] === q.correct) { b.classList.add('is-right'); b.appendChild(el('span', 'cypq-mark', '✓ Right answer')); }
          else if (j === i) { b.classList.add('is-wrong'); b.appendChild(el('span', 'cypq-mark', '✗ Your pick')); }
          else b.classList.add('is-dim');
        });
        var fb = el('div', 'cypq-fb');
        fb.setAttribute('role', 'status');
        var head = el('b', '', result.correct ? pick(RIGHT_LINES) : pick(WRONG_LINES));
        if (result.coins > 0) head.appendChild(el('span', 'cypq-coins', '+' + result.coins + ' 🪙'));
        fb.appendChild(head);
        fb.appendChild(el('span', '', q.teach || ('The answer is: ' + q.correct)));
        card.appendChild(fb);
        var go = el('button', 'cypq-go', 'Continue');
        go.type = 'button';
        go.addEventListener('click', close);
        card.appendChild(go);
        go.focus();
        if (showSay && age === 'little' && api.canSpeak() && read().sound) api.speak((result.correct ? 'Nice work! ' : 'Good try! ') + (q.teach || ''));
        if (typeof opt.onAnswer === 'function') { try { opt.onAnswer(result); } catch (e) { } }
      }

      function onKey(e) {
        if (!done && e.key >= '1' && e.key <= String(buttons.length)) { e.preventDefault(); choose(+e.key - 1); }
        else if (done && (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ')) { e.preventDefault(); close(); }
        else if (e.key === 'Tab') { // keep focus inside the card
          var f = Array.prototype.slice.call(card.querySelectorAll('button:not(:disabled)'));
          if (!f.length) return;
          var idx = f.indexOf(root.document.activeElement);
          if (e.shiftKey && idx <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && idx === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
        e.stopPropagation();
      }
      function close() {
        if (!done) return;
        api.stopSpeaking();
        root.document.removeEventListener('keydown', onKey, true);
        if (back.parentNode) back.parentNode.removeChild(back);
        openCard = null;
        try { lastFocus && lastFocus.focus && lastFocus.focus(); } catch (e) { }
        resolve(result);
      }

      root.document.addEventListener('keydown', onKey, true);
      // stop taps from reaching the game canvas underneath
      ['pointerdown', 'touchstart', 'mousedown', 'wheel'].forEach(function (t) { back.addEventListener(t, function (e) { e.stopPropagation(); }, { passive: true }); });
      root.document.body.appendChild(back);
      openCard = { close: function () { done = true; close(); } };
      buttons[0].focus({ preventScroll: true });
    });
  };
  api.isAsking = function () { return !!openCard; };

  root.CYPArcade = api;
})(typeof window !== 'undefined' ? window : this);
