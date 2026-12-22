// Serveur du blind test : une page (index.html), des salons avec code, les manches et les scores.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { THEMES, buildPool, drawOrder, norm } = require('./themes.js');

const PORT = process.env.PORT || 3000;
const API = process.env.DEEZER_API || 'https://api.deezer.com';
const SPEED = Number(process.env.SPEED || 1); // sert aux tests
const YT = process.env.YOUTUBE_KEY || ''; // facultatif : affiche le clip à la réponse
const YT_API = process.env.YOUTUBE_API || 'https://www.googleapis.com/youtube/v3';
const T = { prepare: 1600, sing: 3000, reveal: 13000, clip: 22000, lyrics: 16000, passed: 8000, pick: 25000, grace: 350 };
const TIMES = { rapide: [10, 15, 20, 28], expert: [10, 15, 20, 28], paroles: [5, 10, 15], ecrire: [20, 30, 45] };
const USUAL = { rapide: 20, expert: 20, paroles: 10, ecrire: 30 };
const MAX_PLAYERS = 12;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wait = ms => sleep(ms / SPEED);
const rnd = n => crypto.randomInt(n);
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ---------- Deezer (50 requêtes maximum toutes les 5 secondes) ---------- */
const queue = [];
let pumping = false;
function deezer(url, urgent = true) {
  return new Promise((ok, ko) => { queue[urgent ? 'unshift' : 'push']({ url, ok, ko, tries: 0 }); pump(); });
}
async function pump() {
  if (pumping) return;
  pumping = true;
  while (queue.length) { run(queue.shift()); await sleep(120); }
  pumping = false;
}
async function run(q) {
  try {
    const r = await fetch(API + q.url, { signal: AbortSignal.timeout(9000) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message || 'Deezer'), { quota: j.error.code === 4 });
    q.ok(j);
  } catch (e) {
    if (q.tries++ < 2) { await sleep(e.quota ? 3000 : 500); queue.push(q); pump(); } else q.ko(e);
  }
}
const cache = new Map();
function cached(key, make, hours = 24) {
  const c = cache.get(key);
  if (c && c.exp > Date.now()) return c.p;
  if (cache.size > 1500) cache.delete(cache.keys().next().value);
  const p = make();
  cache.set(key, { p, exp: Date.now() + hours * 36e5 });
  p.catch(() => cache.delete(key));
  return p;
}
const artistData = (id, urgent) => cached('a' + id, async () => {
  const [top, albums] = await Promise.all([deezer(`/artist/${id}/top?limit=100`, urgent), deezer(`/artist/${id}/albums?limit=300`, urgent)]);
  const years = {};
  for (const a of albums.data || []) { const y = parseInt(a.release_date, 10); if (y) years[a.id] = y; }
  return { tracks: top.data || [], years };
});
const albumData = (id, urgent) => cached('l' + id, async () => {
  const a = await deezer(`/album/${id}`, urgent);
  const album = { id: a.id, title: a.title, cover_big: a.cover_big };
  return { tracks: a.tracks.data.map(t => ({ ...t, album })), years: { [a.id]: parseInt(a.release_date, 10) } };
});
async function getPool(theme, artist, progress = () => {}, urgent = true) {
  const list = artist ? [artist.id] : theme.albums || theme.artists;
  const load = theme.albums ? albumData : artistData;
  let done = 0;
  const parts = await Promise.all(list.map(id => load(id, urgent).catch(() => null).then(d => { progress(++done / list.length); return d; })));
  const ok = parts.filter(Boolean);
  const opts = { from: theme.from, to: theme.to, years: Object.assign({}, ...ok.map(d => d.years)) };
  if (theme.albums) Object.assign(opts, { perArtist: 9, size: 400 });
  else opts.only = list;
  if (artist) Object.assign(opts, { perArtist: 100, size: 100, sure: 100 });
  return buildPool(ok.flatMap(d => d.tracks), opts);
}
// Au démarrage, on prépare les thèmes en tâche de fond pour que les parties se lancent vite.
async function warmUp() {
  for (const t of THEMES) if (!t.custom) { const p = await getPool(t, null, undefined, false).catch(() => []); console.log(`${t.name} : ${p.length} titres`); }
}

/* ---------- Questions ---------- */
function gaps(text) {
  const chars = [...text];
  const spots = chars.map((c, i) => (/[\p{L}\p{N}]/u.test(c) ? i : -1)).filter(i => i >= 0);
  const show = new Set(shuffle(spots).slice(0, Math.max(1, Math.floor(spots.length * 0.35))));
  return chars.map((c, i) => (spots.includes(i) && !show.has(i) ? '_' : c)).join('');
}
function choices(right, others) {
  const seen = new Set([norm(right)]), out = [right];
  for (const o of shuffle(others)) { if (out.length === 4) break; if (!seen.has(norm(o))) { seen.add(norm(o)); out.push(o); } }
  return out.length === 4 ? shuffle(out) : null;
}
function makeQuestion(track, pool, mode, single) {
  const kinds = [];
  const isSingle = norm(track.album) === norm(track.title);
  if (mode !== 'trous') {
    if (!single) kinds.push('artiste', 'artiste');
    kinds.push('titre', 'titre');
    if (!isSingle) kinds.push('album');
  }
  if (mode !== 'choix') {
    const okLen = s => { const n = norm(s).length; return n >= 3 && n <= 24; };
    if (okLen(track.title)) kinds.push('trou-titre', 'trou-titre');
    if (!single && okLen(track.artist)) kinds.push('trou-artiste');
  }
  for (const kind of shuffle(kinds.length ? kinds : ['titre'])) {
    if (kind === 'artiste') {
      const names = track.names.map(norm);
      const c = choices(track.artist, pool.map(t => t.artist).filter(n => !names.includes(norm(n))));
      if (c) return { kind, ask: 'Qui est l\'artiste ?', options: c, answer: track.artist };
    } else if (kind === 'titre') {
      const near = pool.filter(t => t.artistId === track.artistId && t.id !== track.id);
      const c = choices(track.title, near.length >= 3 && rnd(2) ? near.map(t => t.title) : pool.map(t => t.title));
      if (c) return { kind, ask: 'Quel est le titre ?', options: c, answer: track.title };
    } else if (kind === 'album') {
      const c = choices(track.album, pool.filter(t => norm(t.album) !== norm(t.title)).map(t => t.album));
      if (c) return { kind, ask: 'Sur quel album ?', options: c, answer: track.album };
    } else {
      const title = kind === 'trou-titre', answer = title ? track.title : track.artist;
      return { kind, ask: title ? 'Complète le titre' : 'Complète l\'artiste', gap: gaps(answer), answer };
    }
  }
  return { kind: 'trou-titre', ask: 'Complète le titre', gap: gaps(track.title), answer: track.title };
}
function near(a, b) { // une faute de frappe tolérée sur les réponses longues
  a = norm(a); b = norm(b);
  if (a === b) return true;
  if (b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}

// Autres façons d'écrire un nom ou un titre : surnoms, et version sans les parenthèses.
const ALIAS = { gims: ['maitre gims'], suprementm: ['ntm'], thenotoriousbig: ['biggie', 'notorious big'], '2pac': ['tupac'], disiz: ['disiz la peste'], bigfloetoli: ['bigflo oli'], djadjaetdinaz: ['djadja dinaz'], psy4delarime: ['psy 4', 'psy4'], iam: ['i am'] };
const forms = s => { const short = s.replace(/\s*[([].*?[)\]]/g, '').trim(); return [s, ...(norm(short).length > 1 ? [short] : []), ...(ALIAS[norm(s)] || [])]; };
const says = (v, target) => forms(target).some(f => near(v, f));
const inside = (v, target) => forms(target).some(f => norm(f).length >= 4 && norm(v).includes(norm(f))); // "PNL deux frères" d'un coup

/* ---------- Clips YouTube (100 recherches gratuites par jour) ---------- */
let searchPausedUntil = 0, ytPausedUntil = 0;
const MIN_SUBS = 20000;
const unescape = s => String(s).replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
async function yt(path, params) {
  if (Date.now() < (path === 'search' ? searchPausedUntil : ytPausedUntil)) throw new Error('YouTube en pause : ' + path);
  const r = await fetch(`${YT_API}/${path}?${new URLSearchParams({ ...params, key: YT })}`, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) {
    if (r.status === 403 || r.status === 429) { if (path === 'search') searchPausedUntil = Date.now() + 36e5; else ytPausedUntil = Date.now() + 6e5; }
    throw new Error(`YouTube ${r.status} (${path})`);
  }
  return r.json();
}
const youtube = async (path, params) => (await yt(path, params)).items || [];
// La chaîne doit porter le nom de l'artiste et rien d'autre que « officiel », « VEVO », « TV »...
// « Jul Fan », « Best of PNL » ou « Rap Clips FR » sont donc refusées.
const CHANNEL = { soprano: ['sopranopsy4', 'sopranopsy4delarime'], gims: ['maitregims'], damso: ['thedamso'] };
function ownChannel(channel, names) {
  const ch = norm(channel);
  return names.some(name => [...forms(name).map(norm), ...(CHANNEL[norm(name)] || [])].some(a => {
    const at = ch.indexOf(a);
    if (a.length < 2 || at < 0) return false;
    return /^(officielle|officiel|official|vevo|tv|music|musique|chaine|channel|rappeur|\d{2,3})*$/.test(ch.slice(0, at) + ch.slice(at + a.length));
  }));
}
// Les chaînes d'un artiste, trouvées par leur adresse (@damsovevo, @niskaofficiel...). Ça ne compte pas dans les 100 recherches.
const learned = new Map(); // chaînes apprises grâce aux recherches
function channelsOf(name) {
  return cached('c' + norm(name), async () => {
    const bases = [...new Set([...forms(name).map(norm), ...(CHANNEL[norm(name)] || [])])].filter(b => b.length > 1);
    const found = await Promise.all(bases.flatMap(b => ['', 'vevo', 'officiel', 'official', 'tv', 'music'].map(x => b + x)).filter(h => h.length > 2)
      .map(h => youtube('channels', { part: 'snippet,statistics', forHandle: '@' + h })));
    return [...new Set(found.flat().filter(c => Number(c.statistics.subscriberCount) >= MIN_SUBS && ownChannel(unescape(c.snippet.title), [name])).map(c => c.id))];
  }, 24 * 7);
}
// Toutes les vidéos d'une chaîne, 500 au plus.
const uploads = id => cached('u' + id, async () => {
  const all = []; let page = '';
  for (let n = 0; n < 10; n++) {
    const d = await yt('playlistItems', { part: 'snippet', playlistId: 'UU' + id.slice(2), maxResults: '50', ...(page ? { pageToken: page } : {}) });
    for (const v of d.items || []) all.push({ id: v.snippet.resourceId.videoId, title: unescape(v.snippet.title), channel: unescape(v.snippet.channelTitle), by: id });
    if (!(page = d.nextPageToken)) break;
  }
  return all;
}, 48);
const NOT_CLIP = /\b(audio|visuali[sz]er|cover|lyrics?|paroles|karaok[eé]|reprise|type beat|instru\w*|remix|live|r[eé]action|making[ -]of|teaser|extrait|trailer|sped|slowed|8d|freestyle|planet[e]? rap|shorts?|interview|concert|album|tracklist|bonus|behind|coulisses)\b/i;
// Le titre du morceau doit être un bout entier du titre de la vidéo : « XS » ne doit pas tomber sur « Taxs ».
function sameSong(video, title) {
  const parts = video.replace(/[([].*?[)\]]/g, ' ').replace(/\b(feat|ft)\b.*$/i, ' ').replace(/\b(clip|video) (officiel|official)\w*.*$/i, ' ').split(/\s+[-–—|:]+\s+|\s*[-–—|:]+\s+|["“”«»]/).map(norm);
  return parts.some(x => x === title || (title.length >= 6 && (x.startsWith(title) || x.endsWith(title))));
}
async function bestClip(list, track, seconds) {
  const title = norm(forms(track.title)[1] || track.title), good = [];
  for (const v of list) {
    if (/ - topic$/i.test(v.channel) || !ownChannel(v.channel, track.names) || !sameSong(v.title, title)) continue;
    if (NOT_CLIP.test(v.title) && !NOT_CLIP.test(track.title)) continue;
    good.push({ id: v.id, by: v.by, label: `${v.title} | ${v.channel}`, score: /clip|official|officiel/i.test(v.title) ? 2 : 1 });
  }
  if (!good.length) return null;
  good.splice(15);
  for (const v of await youtube('videos', { part: 'contentDetails,status', id: good.map(g => g.id).join(',') })) {
    const m = v.contentDetails.duration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/), g = good.find(x => x.id === v.id);
    if (!g) continue;
    g.ok = !v.status || v.status.embeddable !== false;
    if (m) g.long = (m[1] || 0) * 3600 + (m[2] || 0) * 60 + Number(m[3] || 0);
    if (seconds && g.long) { g.gap = g.long - seconds; if (Math.abs(g.gap) <= 3) g.score += 3; else if (g.gap < -20) g.score -= 3; if (g.long < 75) g.ok = false; }
  }
  // Une copie peut prendre le nom de l'artiste, pas ses abonnés.
  const subs = Object.fromEntries((await youtube('channels', { part: 'statistics', id: [...new Set(good.map(g => g.by))].join(',') })).map(c => [c.id, Number(c.statistics.subscriberCount) || 0]));
  for (const g of good) g.subs = subs[g.by] || 0;
  return good.filter(g => g.ok && g.subs >= MIN_SUBS && /^[\w-]{11}$/.test(g.id)).sort((a, b) => b.score - a.score || b.subs - a.subs)[0] || null;
}
function findClip(track, seconds) {
  if (!YT) return Promise.resolve(null);
  return cached('y' + track.id, async () => {
    let best = null, how = 'chaîne', sure = true;
    try {
      const own = [...new Set((await Promise.all(track.names.slice(0, 3).map(async n => [...await channelsOf(n), ...(learned.get(norm(n)) || [])]))).flat())];
      best = await bestClip((await Promise.all(own.map(id => uploads(id).catch(() => [])))).flat(), track, seconds);
    } catch (e) { console.log(e.message); sure = false; }
    if (!best) {
      how = 'recherche';
      try {
        const items = await youtube('search', { part: 'snippet', type: 'video', maxResults: '15', videoEmbeddable: 'true', regionCode: 'FR', q: `${track.artist} ${track.title} clip officiel` });
        best = await bestClip(items.map(v => ({ id: v.id.videoId, title: unescape(v.snippet.title), channel: unescape(v.snippet.channelTitle), by: v.snippet.channelId })), track, seconds);
        if (best) for (const n of track.names) if (ownChannel(best.label.split(' | ').pop(), [n])) learned.set(norm(n), new Set([...(learned.get(norm(n)) || []), best.by]));
      } catch (e) { sure = false; if (!/pause/.test(e.message)) console.log(e.message); }
    }
    console.log(`Clip : ${track.artist} - ${track.title} => ${best ? `${best.label} (${how}, ${best.subs} abonnés, écart ${best.gap} s)` : 'aucun, pochette' + (sure ? '' : ' (recherche indisponible)')}`);
    if (!best && !sure) throw new Error('sans réponse'); // on réessaiera plus tard
    return best ? { id: best.id, exact: best.gap !== undefined && Math.abs(best.gap) <= 3 } : null;
  }, 24 * 7).catch(() => null);
}

/* ---------- Termine les paroles : où couper, et quels mots montrer ---------- */
const GROQ = process.env.GROQ_KEY || ''; // facultatif : sans clé, la coupure est au hasard et sans mots
const GROQ_API = process.env.GROQ_API || 'https://api.groq.com/openai/v1';
const LYRICS_API = process.env.LYRICS_API || 'https://lrclib.net/api'; // base ouverte de paroles minutées ligne par ligne
const LYRICS_UA = 'BlindTestRap/1.0 (https://blind-test-rap.onrender.com)';
const EARS = { 'whisper-large-v3': 0, 'whisper-large-v3-turbo': 0 }; // modèle -> en pause jusqu'à (chacun a son petit quota gratuit par jour)
const START = 48; // les extraits Deezer commencent à 48 s : c'est la position utilisée quand on ne peut pas écouter
const bare = w => String(w || '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();

// "[01:23.45] texte" -> lignes avec leur moment dans la chanson. Les ad-libs entre parenthèses sont ignorés.
function parseLines(lrc) {
  const out = [];
  for (const row of String(lrc || '').split('\n')) {
    const m = row.match(/^\s*\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (m) out.push({ t: m[1] * 60 + Number(m[2]), w: m[3].replace(/[([].*?[)\]]/g, ' ').split(/\s+/).map(bare).filter(Boolean) });
  }
  return out.sort((a, b) => a.t - b.t);
}
// Retrouve où l'extrait se situe dans la chanson : chaque mot entendu « vote » pour un décalage, le plus voté gagne.
function findOffset(heard, lines) {
  const where = new Map();
  lines.forEach((l, i) => {
    const span = Math.min((lines[i + 1] ? lines[i + 1].t : l.t + 4) - l.t, l.w.length * 0.4);
    l.w.forEach((w, k) => { const n = norm(w); if (n.length > 2) { if (!where.has(n)) where.set(n, []); where.get(n).push(l.t + span * k / l.w.length); } });
  });
  const votes = [];
  heard.forEach((h, k) => { const at = where.get(norm(h.t)); if (at) for (const t of at) votes.push({ d: t - h.a, k, p: 1 / Math.sqrt(at.length) }); });
  let best = null;
  for (const v of votes) {
    const close = votes.filter(x => Math.abs(x.d - v.d) < 0.8);
    const seen = new Set(), used = [];
    let p = 0;
    for (const x of close.sort((a, b) => Math.abs(a.d - v.d) - Math.abs(b.d - v.d))) if (!seen.has(x.k)) { seen.add(x.k); p += x.p; used.push(x.d); }
    if (!best || p > best.p) best = { p, n: seen.size, d: used.sort((a, b) => a - b)[used.length >> 1] };
  }
  // Un refrain revient plusieurs fois : si la position habituelle colle presque aussi bien, c'est elle.
  const usual = new Map(); for (const v of votes) if (Math.abs(v.d - START) < 3) usual.set(v.k, v.d);
  if (best && Math.abs(best.d - START) >= 3 && usual.size >= Math.max(6, best.n * 0.7)) { const ds = [...usual.values()].sort((a, b) => a - b); best = { n: usual.size, d: ds[ds.length >> 1] }; }
  const useful = heard.filter(h => norm(h.t).length > 2).length;
  return best && best.n >= 6 && best.n >= useful * 0.25 ? best.d : null; // sinon, calage pas assez sûr
}
// Choisit une ligne entière, jamais un morceau de ligne, et coupe juste avant son premier mot.
function chooseLine(heard, lines, d) {
  let best = null, top = -Infinity;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i], n = l.w.length, prev = lines[i - 1];
    if (n < 4 || n > 12 || !prev.w.length || l.w[0] === l.w[n - 1] || prev.w.join() === l.w.join()) continue;
    const p = l.t - d, end = (lines[i + 1] ? lines[i + 1].t : l.t + 5) - d;
    if (p < 8 || p > 18 || end > 28 || end - p > 9 || end - p < 0.8 || prev.t - d > p - 0.8) continue;
    // Moment exact : le premier mot (ou le deuxième) tel qu'il est entendu, sinon l'heure de la ligne.
    const hear = (w, from, to) => heard.filter(h => norm(h.t) === norm(w) && h.a > from && h.a < to).sort((x, y) => Math.abs(x.a - p) - Math.abs(y.a - p))[0];
    const h0 = hear(l.w[0], p - 0.9, p + 0.9), h1 = h0 ? null : hear(l.w[1], p - 0.6, p + 1.3);
    let at = h0 ? h0.a : h1 ? h1.a - 0.25 : p;
    const before = heard.filter(h => h.b <= at + 0.05).pop();
    const cut = before ? Math.max(at - 0.15, Math.min(before.b, at)) : at - 0.15;
    const score = (h0 ? 2 : h1 ? 1 : 0) - Math.abs(p - 11.5) * 0.25 - Math.abs(n - 7) * 0.15;
    if (score > top) { top = score; best = { cut, line: l.w, long: Math.min(9, end - p), from: Math.max(0, prev.t - d - 0.3), intro: [prev.w[0], prev.w[prev.w.length - 1]] }; }
  }
  return best;
}
// Ce que voient les joueurs : premier et dernier mot, ou juste une lettre de chaque côté si la ligne est courte.
function hintOf(p) {
  const n = p.line.length, a = p.line[0], z = p.line[n - 1], short = n <= 6;
  return { n, short, first: short ? a[0] : a, last: short ? z[z.length - 1] : z, intro: p.intro };
}
// Compare une réponse écrite : « j'suis » vaut « je suis », et une petite faute passe.
const SAME = { j: 'je', t: 'tu', te: 'tu', l: 'le', la: 'le', d: 'de', m: 'me', n: 'ne', s: 'se', c: 'ce', qu: 'que', y: 'il' };
const pieces = w => String(w).toLowerCase().split(/['’\-]/).map(norm).filter(Boolean).map(x => SAME[x] || x);
function correct(text, line) {
  const words = String(text || '').split(/\s+/).filter(x => norm(x)).slice(0, 40);
  const a = words.flatMap((w, i) => pieces(w).map(t => ({ t, i }))), b = line.flatMap(pieces);
  const eq = (x, y) => x === y || (y.length >= 5 && near(x, y));
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = eq(a[i].t, b[j]) ? 1 + L[i + 1][j + 1] : Math.max(L[i + 1][j], L[i][j + 1]);
  const ok = new Set();
  for (let i = 0, j = 0; i < a.length && j < b.length;) { if (eq(a[i].t, b[j]) && L[i][j] === 1 + L[i + 1][j + 1]) { ok.add(i++); j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
  const share = b.length ? ok.size / Math.max(b.length, a.length * 0.8) : 0; // écrire des mots au hasard ne rapporte pas
  return { share, points: share >= 0.9 ? 3 : share >= 0.65 ? 2 : share >= 0.35 ? 1 : 0, words: words.map((w, i) => ({ w, ok: a.some((x, k) => x.i === i) && a.every((x, k) => x.i !== i || ok.has(k)) })) };
}
async function timedLines(track, seconds) {
  const ask = async path => {
    const r = await fetch(LYRICS_API + path, { headers: { 'user-agent': LYRICS_UA }, signal: AbortSignal.timeout(9000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Paroles ' + r.status);
    return r.json();
  };
  const main = { artist_name: track.artist, track_name: track.title };
  const exact = await ask('/get?' + new URLSearchParams({ ...main, ...(seconds ? { duration: seconds } : {}) }));
  if (exact && exact.syncedLyrics) return parseLines(exact.syncedLyrics);
  const list = (await ask('/search?' + new URLSearchParams(main))) || [];
  const fit = list.filter(x => x.syncedLyrics && says(x.trackName || x.name || '', track.title) && (!seconds || Math.abs(x.duration - seconds) <= 4))
    .sort((a, b) => Math.abs(a.duration - seconds) - Math.abs(b.duration - seconds))[0];
  return fit ? parseLines(fit.syncedLyrics) : null;
}
// Écoute l'extrait et le situe dans la chanson : { lines, heard, d } (d = début de l'extrait), ou null si ce n'est pas sûr.
// Renvoie la ligne à chanter, null si les paroles ou le calage ne sont pas sûrs, ou lève une erreur si un service ne répond pas.
async function locate(track, now, language) {
  const say = x => console.log(`Paroles : ${track.artist} - ${track.title} => ${x}`);
  const lines = await cached('t' + track.id, () => timedLines(track, now.duration), 24 * 7);
  if (!lines || lines.length < 5) { say('pas de paroles minutées'); return null; }
  const exact = await cached('w' + track.id, async () => {
    const heard = await hearWords(now, language), d = findOffset(heard, lines);
    say(d === null ? 'calage pas assez sûr' : `extrait calé à ${d.toFixed(1)} s dans la chanson`);
    return d === null ? null : { lines, heard, d };
  }, 24 * 7).catch(e => { console.log(e.message); return undefined; });
  if (exact !== undefined) return exact;
  if (now.duration && now.duration < 85) return null; // morceau trop court pour la position habituelle
  say(`position habituelle, ${START} s`);
  return { lines, heard: [], d: START };
}
// Fait écouter l'extrait : les mots entendus avec leur moment. Lève une erreur si les quotas sont épuisés.
async function hearWords(now, language) {
  const model = Object.keys(EARS).find(m => Date.now() > EARS[m]);
  if (!GROQ || !model) throw new Error('Écoute en pause');
  const audio = await fetch(now.preview, { signal: AbortSignal.timeout(6000) });
  if (!audio.ok) throw new Error('Extrait ' + audio.status);
  const form = new FormData();
  form.append('file', new Blob([await audio.arrayBuffer()], { type: 'audio/mpeg' }), 'extrait.mp3');
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  form.append('temperature', '0');
  if (language) form.append('language', language);
  const r = await fetch(GROQ_API + '/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + GROQ }, body: form, signal: AbortSignal.timeout(12000) });
  if (r.ok) return ((await r.json()).words || []).map(x => ({ t: bare(x.word), a: Number(x.start), b: Number(x.end) })).filter(x => x.t);
  if (r.status === 429) { EARS[model] = Date.now() + Math.min(6 * 36e5, Math.max(60, Number(r.headers.get('retry-after')) || 300) * 1000); console.log(`Quota atteint : ${model}`); return hearWords(now, language); }
  if (r.status === 401) for (const m in EARS) EARS[m] = Date.now() + 36e5;
  throw new Error('Groq ' + r.status);
}
const listen = (track, now, language) => locate(track, now, language).then(w => w && chooseLine(w.heard, w.lines, w.d)); // la ligne reste sur le serveur
// Clip prêt à suivre la musique : son identifiant et la position de l'extrait dans la chanson.
async function readyClip(track, now, language) {
  const clip = await findClip(track, now.duration);
  if (!clip) return null;
  const known = cache.get('w' + track.id), w = known ? await known.p.catch(() => null) : null; // on n'use pas le quota d'écoute pour un clip
  return { ...clip, at: w ? w.d : START };
}

/* ---------- Salons ---------- */
const rooms = new Map();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function newCode() { let c; do c = Array.from({ length: 4 }, () => LETTERS[rnd(LETTERS.length)]).join(''); while (rooms.has(c)); return c; }

class Room {
  constructor() {
    this.code = newCode(); this.players = []; this.state = 'lobby'; this.run = 0;
    this.settings = { theme: 'fr1520', artist: null, count: 10, seconds: 20, mode: 'mix', game: 'rapide', clip: true };
    this.recent = []; this.touched = Date.now(); this.message = '';
    rooms.set(this.code, this);
  }
  get host() { return (this.players.find(p => p.ws) || {}).id; }
  online() { return this.players.filter(p => p.ws); }
  send(p, m) { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(m)); }
  cast(m) { for (const p of this.players) this.send(p, m); }
  view(p) {
    const r = this.round;
    return {
      t: 'state', code: this.code, you: p.id, host: this.host, state: this.state, settings: this.settings, message: this.message,
      progress: this.progress || 0,
      players: this.players.map(x => ({ id: x.id, name: x.name, wins: x.wins, malus: x.malus, on: !!x.ws, out: !!(r && r.out.has(x.id)), ok: !!(r && r.right && r.right.some(y => y.id === x.id)), got: r && r.need && this.state !== 'prepare' ? this.got(x.id).length : null })),
      round: r && this.state !== 'lobby' ? {
        n: this.n, total: this.total, ask: r.q.ask, options: r.q.options, gap: r.q.gap, preview: r.preview,
        left: ['play', 'sing', 'check'].includes(this.state) ? Math.max(0, r.endsAt - Date.now()) : 0, seconds: this.settings.seconds, span: r.span || this.settings.seconds * 1000,
        sing: r.lyrics ? { write: r.write, hint: ['sing', 'check', 'reveal'].includes(this.state) ? r.hint : null, by: r.singer, cut: r.cut, from: r.phrase ? r.phrase.from : null, replayed: !!r.replayed, title: r.track.title, artist: r.track.names.join(', '), cover: r.track.cover,
          voters: r.write ? [] : this.voters().map(x => x.id), votes: r.votes.size, voted: r.votes.has(p.id), ok: r.ok, sent: r.texts.has(p.id), count: r.texts.size,
          results: this.state === 'reveal' && r.write ? [...r.texts].map(([id, x]) => ({ id, points: x.points, share: Math.round(x.share * 100) })) : null,
          mine: ['check', 'reveal'].includes(this.state) && r.texts.has(p.id) ? r.texts.get(p.id).words : null } : null, locked: r.out.has(p.id), done: !!r.right && r.right.some(x => x.id === p.id),
        cover: r.lyrics ? null : r.track.cover, shots: r.shots || null, // images floues pendant la musique
        need: r.need, got: r.need ? this.got(p.id) : null,
        reveal: this.state === 'reveal' ? { id: r.track.id, answer: r.q.answer, skipped: !!r.skipped, title: r.track.title, artist: r.track.names.join(', '), album: r.track.album, year: r.track.year, cover: r.track.cover, link: r.track.link, winner: r.winner, ms: r.winMs, podium: r.podium || null, clip: this.settings.clip ? r.clip || null : null, malusTo: r.malusTo, picking: !!r.picking && !r.malusTo } : null,
      } : null,
    };
  }
  // Qui juge : tout le monde sauf le chanteur (ou lui-même s'il joue seul).
  voters() { const o = this.online().filter(x => x.id !== this.round.singer); return o.length ? o : this.online(); }
  phase(name, ms, alive) {
    const r = this.round;
    if (!alive() || r.skipped) return Promise.resolve();
    this.state = name; r.span = ms; r.startedAt = Date.now(); r.endsAt = Date.now() + ms / SPEED;
    return new Promise(done => { r.finish = done; r.timer = setTimeout(done, ms / SPEED); this.sync(); }).then(() => clearTimeout(r.timer));
  }
  // Termine les paroles : la musique se coupe, le chanteur continue, le son reprend au même endroit et les autres votent.
  async singRound(track, preview, alive) {
    const on = this.online();
    if (!on.length) { await wait(1000); return false; }
    const write = this.settings.game === 'ecrire';
    if (!write) this.turn = (this.turn || 0) + 1;
    const r = this.round = { track, preview, out: new Set(), right: [], winner: null, malusTo: null, lyrics: true, write, texts: new Map(), singer: write ? null : on[this.turn % on.length].id, phrase: this.phrase, hint: this.phrase ? hintOf(this.phrase) : null, cut: this.phrase ? this.phrase.cut : 9 + rnd(5), votes: new Map(), q: { ask: '', answer: track.title } };
    if (this.settings.clip) readyClip(track, this.now, this.language).then(c => { r.clip = c; });
    await this.phase('prepare', T.sing, alive);
    await this.phase('play', r.cut * 1000 + 700, alive);
    await this.phase('sing', this.settings.seconds * 1000, alive);
    if (!write) await this.phase('check', 20000, alive);
    if (!alive()) return false;
    if (write) {
      if (!r.skipped) for (const [id, x] of r.texts) { const p = this.players.find(y => y.id === id); if (p) p.wins += x.points; }
      const [id, top] = [...r.texts].filter(([, x]) => x.points >= 2).sort((a, b) => b[1].points - a[1].points || b[1].share - a[1].share || a[1].ms - b[1].ms)[0] || [];
      if (top && !r.skipped) r.winner = id;
      return true;
    }
    const yes = [...r.votes.values()].filter(Boolean).length;
    r.ok = !r.skipped && r.votes.size > 0 && yes * 2 >= r.votes.size; // égalité : on est sympa, c'est bon
    const w = this.players.find(p => p.id === r.singer);
    if (r.ok && w) { w.wins++; r.winner = w.id; }
    return true;
  }
  write(p, v) {
    const r = this.round;
    if (this.state !== 'sing' || !r.write || r.texts.has(p.id)) return;
    r.texts.set(p.id, { ...correct(String(v || '').slice(0, 240), r.phrase.line), ms: Date.now() - r.startedAt });
    if (this.online().every(x => r.texts.has(x.id))) r.finish(); else this.sync();
  }
  // Le chanteur réécoute l'intro une fois : tout le monde l'entend et le chrono s'allonge d'autant.
  again(p) {
    const r = this.round;
    if (this.state !== 'sing' || r.write || r.singer !== p.id || r.replayed || !r.phrase) return;
    r.replayed = true;
    const more = (r.cut - r.phrase.from) * 1000 + 400;
    clearTimeout(r.timer); r.endsAt += more; r.span = Math.max(r.span, r.endsAt - Date.now());
    r.timer = setTimeout(r.finish, r.endsAt - Date.now());
    this.sync(); this.cast({ t: 'again' });
  }
  vote(p, v) {
    const r = this.round;
    if (this.state !== 'check' || !r.singer || r.votes.has(p.id) || typeof v !== 'boolean' || !this.voters().includes(p)) return;
    r.votes.set(p.id, v);
    if (this.voters().every(x => r.votes.has(x.id))) r.finish(); else this.sync();
  }
  got(id) { return [...(this.round.found.get(id) || [])]; }
  sync() { this.touched = Date.now(); for (const p of this.players) this.send(p, this.view(p)); }

  // Morceaux déjà entendus, gardés sur l'appareil de celui qui lance.
  hear(ids) {
    if (Array.isArray(ids)) { const mine = new Set(this.recent); this.recent = [...ids.filter(x => Number.isInteger(x) && !mine.has(x)), ...this.recent].slice(-600); }
    return this;
  }
  async start() {
    if (this.state !== 'lobby' && this.state !== 'end') return;
    const theme = THEMES.find(t => t.id === this.settings.theme);
    if (theme.custom && !this.settings.artist) return;
    const run = ++this.run;
    const alive = () => run === this.run && rooms.get(this.code) === this;
    this.state = 'loading'; this.progress = 0; this.message = ''; this.round = null;
    for (const p of this.players) { p.wins = 0; p.malus = 0; }
    this.sync();
    let last = 0;
    const pool = await getPool(theme, theme.custom ? this.settings.artist : null, x => {
      if (alive() && x - last > 0.08) { last = x; this.progress = x; this.cast({ t: 'progress', x }); }
    }).catch(() => []);
    if (!alive()) return;
    if (pool.length < 8) {
      this.state = 'lobby';
      this.message = pool.length ? 'Pas assez de morceaux avec un extrait pour ce choix. Essaie un autre thème.' : 'Deezer ne répond pas. Réessaie dans un instant.';
      return this.sync();
    }
    // Tirage au hasard, en évitant les morceaux des dernières parties du salon.
    const bag = drawOrder(pool, this.recent, () => rnd(1e9) / 1e9);
    this.total = Math.min(this.settings.count, pool.length); this.n = 0;
    let misses = 0;
    const lyrics = ['paroles', 'ecrire'].includes(this.settings.game), language = theme.custom ? '' : theme.id === 'us' ? 'en' : 'fr';
    // Cherche le prochain morceau jouable. Lancé pendant la manche en cours, pour enchaîner sans attendre.
    const next = async () => {
      while (bag.length && alive()) {
        const track = bag.shift(), now = await deezer(`/track/${track.id}`).catch(() => null); // lien d'extrait neuf : il expire vite
        if (!alive()) return null;
        if (!now || !now.preview) continue;
        let phrase = null;
        if (lyrics) {
          const p = await listen(track, now, language).catch(e => { console.log(e.message); return undefined; });
          if (!alive()) return null;
          if (p === undefined) misses++; else misses = 0;
          // Pas de ligne sûre : morceau suivant. Si un service est en panne, on finit par jouer sans les mots.
          if (p === null || (p === undefined && misses < 4)) continue;
          if (!p && this.settings.game === 'ecrire') return { down: true };
          phrase = p || null;
        }
        const clip = this.settings.clip ? readyClip(track, now, language).catch(() => null) : null;
        return { track, now, phrase, clip };
      }
      return null;
    };
    let ahead = next();
    while (this.n < this.total) {
      const got = await ahead;
      if (!alive()) return;
      if (!got) break;
      if (got.down) { this.message = 'Le service de paroles ne répond pas. Réessaie dans quelques minutes.'; break; }
      this.phrase = got.phrase; this.now = got.now; this.language = language;
      this.recent = [...this.recent, got.track.id].slice(-600);
      this.n++;
      this.total = Math.min(this.total, this.n + bag.length);
      ahead = this.n < this.total ? next() : null;
      await this.playRound(got.track, got.now.preview, pool, !!theme.custom, alive, got.clip);
      if (!alive()) return;
    }
    this.state = 'end'; this.round = null;
    if (!this.n) { this.state = 'lobby'; this.message = this.message || 'Deezer ne répond pas. Réessaie dans un instant.'; }
    this.sync();
  }

  async playRound(track, preview, pool, single, alive, clip) {
    if (['paroles', 'ecrire'].includes(this.settings.game)) return (await this.singRound(track, preview, alive)) && this.reveal();
    const expert = this.settings.game === 'expert';
    const ready = clip ? await Promise.race([clip, wait(this.n > 1 ? 3000 : 9000)]) : null; // le clip sert dès la question : on l'attend un peu
    if (!alive()) return;
    const r = this.round = { track, preview, out: new Set(), right: [], winner: null, malusTo: null, clip: ready || null, shots: ready ? { id: ready.id, at: ready.at } : null };
    if (clip && !ready) clip.then(c => { if (c && !r.clip) r.clip = c; });
    if (expert) {
      const alb = norm(track.album), len = alb.length;
      const bonus = len >= 3 && len <= 32 && alb !== norm(track.title) && !alb.includes(norm(track.title)) && rnd(3) === 0; // environ une musique sur trois
      r.need = [...(single ? [] : ['artiste']), 'titre', ...(bonus ? ['album'] : [])];
      r.found = new Map();
      r.q = { ask: bonus ? 'Bonus album !' : single ? 'Quel est le titre ?' : 'Titre et artiste ?', answer: track.title };
    } else r.q = makeQuestion(track, pool, this.settings.mode, single);
    this.state = 'prepare'; this.sync();
    await Promise.race([wait(T.prepare), new Promise(done => { r.finish = done; })]);
    if (!alive()) return;
    r.startedAt = Date.now(); r.endsAt = r.startedAt + this.settings.seconds * 1000 / SPEED;
    this.state = 'play';
    if (!r.skipped) await new Promise(done => { r.finish = done; r.timer = setTimeout(done, r.endsAt - Date.now()); this.sync(); });
    clearTimeout(r.timer);
    if (!alive()) return;
    if (r.right.length) {
      r.podium = r.right.sort((a, b) => a.ms - b.ms).map((x, i) => ({ ...x, points: [3, 2, 1][i] || 0 })); // 3 points au premier, 2 au deuxième, 1 au troisième
      for (const x of r.podium) { const p = this.players.find(y => y.id === x.id); if (p) p.wins += x.points; }
      r.winner = r.podium[0].id; r.winMs = r.podium[0].ms;
    }
    return this.reveal();
  }
  async reveal() {
    const r = this.round;
    this.state = 'reveal';
    r.picking = !!r.winner && this.online().some(p => p.id !== r.winner);
    const picked = new Promise(ok => { r.picked = ok; });
    const skipped = new Promise(ok => { r.skip = ok; });
    const show = r.skipped ? T.passed : this.settings.clip && r.clip ? T.clip : r.lyrics ? T.lyrics : Math.min(T.reveal, Math.max(9000, 31000 - (Date.now() - r.startedAt))); // sans clip, on ne reste pas longtemps après la fin de l'extrait
    this.sync();
    await Promise.race([skipped, r.picking ? Promise.race([Promise.all([picked, wait(show)]), wait(T.pick)]) : wait(show)]);
    r.picking = false;
  }

  answer(p, m) {
    const r = this.round;
    if (this.state !== 'play' || !r || r.lyrics || r.out.has(p.id) || r.right.some(x => x.id === p.id)) return;
    if (r.need) return this.expert(p, String(m.v || '').slice(0, 80), Number(m.ms));
    const good = r.q.options ? m.v === r.q.answer : says(String(m.v || '').slice(0, 80), r.q.answer);
    if (!good) {
      if (r.q.options) { // choix multiples : un seul essai. À trous : essais illimités.
        r.out.add(p.id); this.cast({ t: 'out', id: p.id });
        if (this.answered()) setTimeout(r.finish, T.grace);
      }
      return this.send(p, { t: 'wrong' });
    }
    // On compare le temps écoulé depuis le début du son sur chaque téléphone, sans trop s'écarter de l'heure du serveur.
    const real = Date.now() - r.startedAt, said = Number(m.ms);
    const ms = Number.isFinite(said) ? Math.min(real, Math.max(said, real - 1500, 0)) : real;
    r.right.push({ id: p.id, ms: Math.round(ms) });
    this.send(p, { t: 'right' });
    this.cast({ t: 'found', id: p.id });
    if (this.answered()) setTimeout(r.finish, T.grace); // sinon la musique continue pour les autres
  }
  answered() { const r = this.round, on = this.online(); return on.length > 0 && on.every(x => r.out.has(x.id) || r.right.some(y => y.id === x.id)); }
  // Partir de rien : 1 point le titre, 1 point l'artiste, 2 points l'album bonus,
  // +1 point et le malus pour le premier qui a le titre et l'artiste.
  expert(p, v, said) {
    const r = this.round, mine = r.found.get(p.id) || new Set();
    const target = { titre: [r.track.title], artiste: r.track.names, album: [r.track.album] };
    const left = r.need.filter(k => !mine.has(k));
    let hits = left.filter(k => target[k].some(x => says(v, x)));
    if (!hits.length) hits = left.filter(k => target[k].some(x => inside(v, x)));
    if (!hits.length) return this.send(p, { t: 'wrong' });
    for (const k of hits) { mine.add(k); p.wins += k === 'album' ? 2 : 1; }
    r.found.set(p.id, mine);
    const base = r.need.filter(k => k !== 'album');
    if (!r.winner && base.every(k => mine.has(k))) {
      const real = Date.now() - r.startedAt;
      r.winner = p.id; r.winMs = Number.isFinite(said) ? Math.min(real, Math.max(said, real - 1500, 0)) : real; p.wins++;
    }
    this.cast({ t: 'got', id: p.id, n: mine.size, wins: p.wins, first: r.winner });
    this.send(p, { t: 'mine', got: [...mine] });
    if (this.online().every(x => this.got(x.id).length === r.need.length)) setTimeout(r.finish, T.grace);
  }
  malus(p, to) {
    const r = this.round;
    if (this.state !== 'reveal' || !r || !r.picking || r.malusTo || r.winner !== p.id || to === p.id) return;
    const target = this.players.find(x => x.id === to);
    if (!target) return;
    target.malus++; r.malusTo = to; this.sync(); r.picked();
  }
  stop() { this.run++; if (this.round && this.round.timer) clearTimeout(this.round.timer); this.round = null; this.state = 'lobby'; this.message = ''; this.sync(); }
  set(s) {
    if (this.state !== 'lobby' && this.state !== 'end') return;
    const c = this.settings;
    if (THEMES.some(t => t.id === s.theme)) c.theme = s.theme;
    if (s.artist && Number.isInteger(s.artist.id)) c.artist = { id: s.artist.id, name: String(s.artist.name).slice(0, 60) };
    if ([5, 10, 15, 20, 30].includes(s.count)) c.count = s.count;
    if (Object.hasOwn(TIMES, s.game) && s.game !== c.game && (s.game !== 'ecrire' || GROQ)) { c.game = s.game; c.seconds = USUAL[s.game]; }
    if (TIMES[c.game].includes(s.seconds)) c.seconds = s.seconds;
    if (typeof s.clip === 'boolean') c.clip = s.clip;
    if (['mix', 'choix', 'trous'].includes(s.mode)) c.mode = s.mode;
    this.message = ''; this.sync();
  }
}

/* ---------- Page et connexions ---------- */
const page = path.join(__dirname, 'index.html');
const VERSION = require('crypto').createHash('sha1').update(fs.readFileSync(page)).digest('hex').slice(0, 10);
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/ping') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (url !== '/' && url !== '/index.html') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(fs.readFileSync(page, 'utf8').replace('__VERSION__', VERSION));
});
const wss = new WebSocketServer({ server, maxPayload: 16384 });
const themesOut = THEMES.map(({ id, name, sub, color, custom }) => ({ id, name, sub, color, custom: !!custom }));

wss.on('connection', ws => {
  let room = null, me = null, budget = 40;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  const refill = setInterval(() => { budget = Math.min(40, budget + 10); }, 1000);
  const say = m => ws.readyState === 1 && ws.send(JSON.stringify(m));
  say({ t: 'hello', version: VERSION, themes: themesOut, times: TIMES, clips: !!YT, write: !!GROQ });
  ws.on('message', async raw => {
    if (--budget < 0) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join') {
      if (room) return;
      const back = typeof m.key === 'string' && m.key;
      let r = m.create ? (rooms.size < 500 ? new Room() : null) : rooms.get(String(m.code || '').toUpperCase());
      if (!r) return say({ t: 'nope', why: m.create ? 'Trop de parties en cours, réessaie plus tard.' : 'Aucune partie avec ce code.', back: !!m.quiet });
      let p = back && r.players.find(x => x.key === back);
      if (!p) {
        const name = String(m.name || '').replace(/\s+/g, ' ').trim().slice(0, 14);
        if (!name) return say({ t: 'nope', why: 'Choisis un pseudo.' });
        if (r.players.length >= MAX_PLAYERS) return say({ t: 'nope', why: 'Cette partie est complète (12 joueurs).' });
        if (r.players.some(x => x.name.toLowerCase() === name.toLowerCase())) return say({ t: 'nope', why: 'Ce pseudo est déjà pris dans la partie.' });
        p = { id: crypto.randomBytes(4).toString('hex'), key: crypto.randomBytes(16).toString('hex'), name, wins: 0, malus: 0 };
        r.players.push(p);
      }
      if (p.ws && p.ws !== ws) p.ws.close(4000, 'remplacé');
      p.ws = ws; room = r; me = p;
      say({ t: 'joined', code: r.code, key: p.key });
      return r.sync();
    }
    if (!room) return;
    room.touched = Date.now();
    const boss = room.host === me.id;
    if (m.t === 'answer') room.answer(me, m);
    else if (m.t === 'malus') room.malus(me, m.to);
    else if (m.t === 'set' && boss) room.set(m);
    else if (m.t === 'start' && boss) room.hear(m.heard).start().catch(e => { console.error(e); room.stop(); });
    else if (m.t === 'stop' && boss) room.stop();
    else if (m.t === 'next' && boss && room.state === 'reveal') room.round.skip();
    else if (m.t === 'next' && boss && room.round && room.round.finish && ['prepare', 'play', 'sing', 'check'].includes(room.state)) { room.round.skipped = true; room.round.finish(); }
    else if (m.t === 'done' && room.state === 'sing' && room.round.singer === me.id) room.round.finish();
    else if (m.t === 'vote') room.vote(me, m.v);
    else if (m.t === 'write') room.write(me, m.v);
    else if (m.t === 'again') room.again(me);
    else if (m.t === 'leave') ws.close();
    else if (m.t === 'search' && boss) {
      const q = String(m.q || '').trim().slice(0, 40);
      if (q.length < 2) return;
      const j = await cached('s' + q.toLowerCase(), () => deezer('/search/artist?limit=5&q=' + encodeURIComponent(q)), 6).catch(() => null);
      say({ t: 'artists', q, list: j ? (j.data || []).map(a => ({ id: a.id, name: a.name, pic: a.picture_medium })) : [] });
    }
    if (m.t === 'leave' && room.state === 'lobby') room.players = room.players.filter(p => p !== me);
  });
  ws.on('close', () => {
    clearInterval(refill);
    if (me && me.ws === ws) {
      me.ws = null;
      if (room.state === 'lobby') { const r = room, p = me; setTimeout(() => { if (!p.ws && r.state === 'lobby') { r.players = r.players.filter(x => x !== p); r.sync(); } }, 45000); }
      const r = room.round;
      if (r && r.write && room.state === 'sing') { if (room.online().length && room.online().every(x => r.texts.has(x.id))) r.finish(); }
      else if (r && r.singer && ['prepare', 'play', 'sing', 'check'].includes(room.state)) {
        if (r.singer === me.id) { r.skipped = true; r.finish(); } // le chanteur est parti
        else if (room.state === 'check' && r.votes.size && room.voters().every(x => r.votes.has(x.id))) r.finish();
      } else if (room.state === 'play' && r && r.need) { if (room.online().length && room.online().every(x => room.got(x.id).length === r.need.length)) r.finish(); }
      else if (room.state === 'play' && r && !r.lyrics && room.answered()) r.finish();
      room.sync();
    }
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 25000);
setInterval(() => { for (const r of rooms.values()) if (!r.online().length && Date.now() - r.touched > 10 * 60000) { r.run++; rooms.delete(r.code); } }, 60000);

server.listen(PORT, () => { console.log('Blind test prêt : http://localhost:' + PORT); if (!process.env.NO_WARMUP) warmUp(); });
