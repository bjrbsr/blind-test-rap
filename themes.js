// Thèmes du jeu + tri des morceaux. Pour ajouter un artiste : son numéro est dans
// l'adresse de sa page Deezer (deezer.com/fr/artist/390 = Booba).

const A = {
  booba: 390, rohff: 750, kery: 5025, iam: 48, ntm: 752, oxmo: 7983, fouine: 12778, soprano: 13011,
  youssoupha: 13020, medine: 14289, sexion: 75001, lacrim: 4087782, kaaris: 388973, disiz: 292,
  orelsan: 259467, rimk: 256080, '113': 252, sinik: 751, diams: 388, sniper: 460, psy4: 753, solaar: 63,
  passi: 4975, ninho: 5542343, jul: 1191615, sch: 162665, pnl: 1519461, nekfeu: 1412564, damso: 9197980,
  niska: 5288900, gradur: 5876247, mhd: 881751, bigflo: 5497121, vald: 5175734, lomepal: 5111084,
  gims: 4429712, blackm: 4494623, alonzo: 259729, naps: 4842061, maes: 4448630, plk: 1479842,
  koba: 14621667, zola: 13962203, hamza: 171998, laylow: 4510044, josman: 7365500, freeze: 13755123,
  gazo: 8873540, tiakola: 13918545, sdm: 604107, werenoi: 121672292, ziak: 7668530, leto: 455796,
  heuss: 13645509, soolking: 10189104, kalash: 73018, kcriminel: 10452069, dosseh: 158083, sofiane: 89657,
  alpha: 4428187, dinos: 292949, algerino: 13501, soso: 5594859, rk: 323311, guy2: 11026886, moha: 13816509,
  timal: 74463, fave: 168275777, luidji: 5617685, lafeve: 102204242, sadek: 1270444, hooss: 6920971,
  gambi: 65303292, dauzi: 11884111, kofs: 5593078, ff: 2518, gyneco: 974, arsenik: 14497, lunatic: 3574,
  keny: 12168, mafiak1: 12986, tk: 261065, djadja: 9930130, lorenzo: 123503, oboy: 4986771, l2b: 13790723,
  lamano: 184573357, jolagreen: 132179322, r2: 249270492, nono: 194146027, kerchak: 162070292, theodora: 13820325,
  eminem: 13, pac: 167095, biggie: 2519, dre: 763, fifty: 66, jayz: 1309, kanye: 230, drake: 246791,
  kendrick: 525046, travis: 4495513, cole: 339209, post: 7543848, future: 165930, wayne: 74309, snoop: 3,
  nas: 73, asap: 1518490, wiz: 74804, tyler: 1194083, migos: 4962010, savage: 6853403, popsmoke: 58447102, juice: 14456487,
};
const ids = s => s.trim().split(/\s+/).map(k => { if (!A[k]) throw new Error('Artiste inconnu : ' + k); return A[k]; });

// Rééditions dont la date Deezer est fausse : numéro d'album -> vraie année.
const YEAR_FIX = {
  73913112: 2002, 42170651: 2016, 46827622: 2007, 180073042: 2001, 433610317: 2015, // Booba, Damso, Youssoupha, Kery James, Gradur
  7295343: 1997, 6942035: 1997, 9234621: 1993, 7441230: 2001, 12783678: 1996, // IAM x3, Fonky Family, Doc Gynéco
  257998812: 1994, 241447762: 1991, 271719672: 1997, 396148677: 1997, // MC Solaar x3, Passi
  62197802: 1998, 60745822: 2001, 60745782: 2006, 324003047: 2007, // Oxmo Puccino x3, Mafia K'1 Fry
  1384468: 2005, 1384467: 2006, 1384469: 2007, 9503714: 2009, // Sinik x3, Diam's
  77874622: 2018, 77126682: 2014, // Soprano x2
};

const GEN2015 = 'pnl jul sch nekfeu damso niska gradur mhd bigflo vald lomepal gims ninho kaaris lacrim booba orelsan maes plk koba zola hamza josman heuss soolking kalash kcriminel dosseh sofiane naps alonzo soprano blackm moha dinos rk timal leto';

const THEMES = [
  { id: 'fr1520', name: 'Rap FR 2015-2020', sub: 'PNL, Ninho, Damso, Jul', color: '#ffd23f', artists: ids(GEN2015), from: 2015, to: 2020 },
  { id: 'fr2020', name: 'Rap FR, année 2020', sub: 'Les gros sons de 2020', color: '#ff7a59', artists: ids(GEN2015 + ' laylow freeze gazo tiakola sdm soso kofs gambi dauzi alpha rimk'), from: 2020, to: 2020 },
  { id: 'recent', name: 'Rap FR depuis 2021', sub: 'Werenoi, Gazo, Tiakola, SDM', color: '#6fe3b0', artists: ids('werenoi gazo tiakola sdm ziak favé lafeve l2b lamano jolagreen r2 nono kerchak theodora ninho jul sch plk damso hamza zola leto guy2 laylow freeze josman booba naps soolking'.replace('favé', 'fave')), from: 2021, to: 2100 },
  { id: 'rookies15', name: 'Rookies 2015', sub: 'Ceux qui ont percé cette année-là', color: '#7cc8ff', artists: ids('pnl sch nekfeu gradur niska mhd jul bigflo damso vald djadja'), from: 2014, to: 2016 },
  { id: 'etablis', name: 'Rappeurs déjà établis', sub: 'Booba, Rohff, IAM, Kery James', color: '#ff9ccf', artists: ids('booba rohff kery iam ntm oxmo fouine soprano youssoupha medine sexion lacrim kaaris disiz orelsan rimk 113 sinik diams sniper psy4 solaar passi ff') },
  { id: 'premiers', name: 'Premiers albums', sub: 'Feu, Or noir, Trinity...', color: '#c9ef55', albums: [10565677, 13211126, 42170651, 288041982, 353993, 73913112, 7042876, 1116643932, 65413892, 12870014, 10519330, 7518196, 77133732, 46827622, 514869, 7152548, 7575033, 8493471, 329200907, 320556237, 224572432, 418449477, 90909262, 71492092, 11524812, 13263913, 1437704, 330817, 113418, 1471024, 62197802, 241447762, 396148677, 12783678, 1384468] },
  { id: 'fr1014', name: 'Rap FR 2010-2014', sub: 'Sexion, La Fouine, Kaaris', color: '#ffb14a', artists: ids('sexion fouine booba kaaris rohff gims blackm lacrim orelsan youssoupha soprano sinik jul gradur medine alonzo kery nekfeu sadek dosseh rimk disiz tk'), from: 2010, to: 2014 },
  { id: 'fr9009', name: 'Années 90 et 2000', sub: 'IAM, NTM, 113, Diam\'s', color: '#e8dcc0', artists: ids('iam ntm solaar ff 113 rohff booba lunatic sniper diams sinik psy4 kery oxmo disiz arsenik gyneco passi mafiak1 keny fouine soprano'), from: 1990, to: 2009 },
  { id: 'marseille', name: 'Rap marseillais', sub: 'Jul, SCH, IAM, Naps', color: '#59d5e8', artists: ids('jul sch iam ff psy4 soprano alonzo naps soso kofs algerino keny') },
  { id: 'us', name: 'Rap US', sub: 'Eminem, Drake, Kendrick', color: '#ff6f6f', artists: ids('eminem pac biggie dre fifty jayz kanye drake kendrick travis cole post future wayne snoop nas asap wiz tyler migos savage popsmoke juice') },
  { id: 'artiste', name: 'Spécial artiste', sub: 'Tu choisis qui tu veux', color: '#f4f1ea', custom: true },
];

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/œ/g, 'oe').replace(/&/g, 'et').replace(/[^a-z0-9]/g, '');
const cleanTitle = s => String(s || '').replace(/\s*[([](feat|ft|avec|with)\b.*?[)\]]/gi, '').replace(/\s+(feat|ft)\.? .*$/i, '').trim();
const JUNK = /\b(live|remix|instrumental|acoustique|acoustic|sped up|slowed|karaoke|a cappella|acapella|skit|interlude|intro|outro|commentary|mixed|version \w+)\b/i;

// raw : morceaux Deezer. years : numéro d'album -> année (null = pas de filtre).
function buildPool(raw, { from, to, years, only, size = 700, perArtist = 16, sure = 6, minRank = 420000 } = {}) {
  const best = new Map();
  for (const t of raw) {
    if (!t || !t.preview || !t.artist || !t.album || JUNK.test(t.title) || /\blive\b/i.test(t.album.title)) continue;
    if (only && !only.includes(t.artist.id)) continue; // artiste hors thème, arrivé par un feat
    const year = YEAR_FIX[t.album.id] || (years && years[t.album.id]) || t.year || null;
    if (from && (!year || year < from || year > to)) continue;
    const title = cleanTitle(t.title_short || t.title);
    if (norm(title).length < 2 || norm(title) === norm(t.artist.name)) continue;
    const key = t.artist.id + ':' + norm(title);
    const old = best.get(key);
    const row = { id: t.id, title, artist: t.artist.name, artistId: t.artist.id, album: t.album.title, year, rank: t.rank || 0,
      names: [t.artist.name, ...(t.contributors || []).map(c => c.name)].filter((n, i, a) => a.indexOf(n) === i),
      cover: t.album.cover_big || t.album.cover_medium || '', link: t.link || '' };
    // Même titre en single et sur l'album : on garde la version album, avec l'année la plus ancienne.
    if (old) {
      const keepOld = norm(old.album) !== norm(old.title) || norm(row.album) === norm(row.title);
      const kept = keepOld ? old : row;
      kept.rank = Math.max(old.rank, row.rank);
      if (old.year && row.year) kept.year = Math.min(old.year, row.year);
      best.set(key, kept);
    } else best.set(key, row);
  }
  const count = {};
  return [...best.values()].sort((a, b) => b.rank - a.rank)
    .filter(t => { const n = count[t.artistId] = (count[t.artistId] || 0) + 1; return n <= perArtist && (n <= sure || t.rank >= minRank); }).slice(0, size); // au-delà des plus gros titres de chacun, seulement s'ils sont assez écoutés
}

// Ordre de passage : jamais deux fois le même artiste de suite, tous les artistes ont leur chance,
// les morceaux déjà entendus passent à la fin (les plus anciens d'abord).
function drawOrder(pool, heard, random = Math.random) {
  const when = new Map(heard.map((id, i) => [id, i]));
  const order = tracks => {
    const by = new Map(), out = [], last = [];
    for (const t of tracks) by.set(t.artistId, [...(by.get(t.artistId) || []), t]);
    while (by.size) {
      const gap = Math.min(6, by.size - 1), away = [...by.keys()].filter(a => !last.slice(-gap || last.length + 1).includes(a) || !gap), from = away.length ? away : [...by.keys()];
      let x = random() * from.reduce((n, a) => n + Math.sqrt(by.get(a).length), 0), who = from[from.length - 1];
      for (const a of from) { x -= Math.sqrt(by.get(a).length); if (x < 0) { who = a; break; } }
      const list = by.get(who); // un peu plus souvent les titres connus
      out.push(list.splice(Math.min(Math.floor(random() * list.length), Math.floor(random() * list.length * 1.5)), 1)[0]);
      last.push(who); if (!list.length) by.delete(who);
    }
    return out;
  };
  const old = pool.filter(t => when.has(t.id)).sort((a, b) => when.get(a.id) - when.get(b.id)), half = Math.ceil(old.length / 2);
  return [...order(pool.filter(t => !when.has(t.id))), ...order(old.slice(0, half)), ...order(old.slice(half))];
}

module.exports = { THEMES, buildPool, drawOrder, norm, YEAR_FIX };
