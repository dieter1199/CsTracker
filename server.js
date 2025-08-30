
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs/promises');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const CATALOG_PATH = path.join(DATA_DIR, 'catalog.json');
const STARTER_PATH = path.join(DATA_DIR, 'starter_catalog.json');

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function parsePriceString(str) {
  if (!str || typeof str !== 'string') return null;
  let s = str.trim().replace(/\s/g, '').replace(/[^\d.,]/g, '');
  if (s.includes(',') && s.includes('.')) { s = s.replace(/\./g, '').replace(',', '.'); }
  else if (s.includes(',')) { s = s.replace(',', '.'); }
  const val = parseFloat(s);
  return Number.isFinite(val) ? val : null;
}

function composeImage(icon) { return icon ? `https://community.cloudflare.steamstatic.com/economy/image/${icon}/256x256` : null; }

function tagVal(tags, category) {
  if (!Array.isArray(tags)) return null;
  const t = tags.find(x => (x.category || '').toLowerCase() === category.toLowerCase());
  return t?.localized_tag_name || t?.name || t?.tag || null;
}
function detectCategory(tags, typeStr) {
  const lowType = (typeStr || '').toLowerCase();
  const t = (tagVal(tags,'type') || '').toLowerCase();
  if (/container|case|capsule|package/.test(t) || /container|case|capsule|package/.test(lowType)) return 'container';
  if (/sticker/.test(t) || /sticker/.test(lowType)) return 'sticker';
  if (/agent/.test(t) || /agent/.test(lowType)) return 'agent';
  if (/music/.test(t) || /music/.test(lowType)) return 'music';
  if (/graffiti/.test(t) || /graffiti/.test(lowType)) return 'graffiti';
  if (/patch/.test(t) || /patch/.test(lowType)) return 'patch';
  if (/key/.test(t) || /key/.test(lowType)) return 'key';
  if (/souvenir/.test(t) && /package|token|package/.test(lowType)) return 'souvenir';
  if (/gloves?/.test(t) || /gloves?/.test(lowType)) return 'gloves';
  if (/weapon|rifle|pistol|smg|shotgun|sniper|machinegun/.test(t) || /weapon|rifle|pistol|smg|shotgun|sniper|machinegun/.test(lowType)) return 'weapon';
  return 'other';
}
function normalizeExterior(ex) {
  if (!ex) return null;
  const s = String(ex).toLowerCase();
  if (s.includes('factory new')) return 'Factory New';
  if (s.includes('minimal wear')) return 'Minimal Wear';
  if (s.includes('field-tested')) return 'Field-Tested';
  if (s.includes('well-worn')) return 'Well-Worn';
  if (s.includes('battle-scarred')) return 'Battle-Scarred';
  return ex;
}
function detectMetaFromAsset(asset, hash_name) {
  const typeStr = asset?.type || null;
  let image = composeImage(asset?.icon_url_large || asset?.icon_url);
  const tags = asset?.tags;
  const rarity = tagVal(tags, 'rarity') || null;
  const exterior = normalizeExterior(tagVal(tags, 'exterior')) || null;
  const category = detectCategory(tags, typeStr);
  let weapon_base = null;
  if (category === 'weapon' && hash_name) {
    const parts = String(hash_name).split(' | ');
    if (parts.length >= 1) weapon_base = parts[0];
  }
  const is_container = category === 'container';
  return { image, typeStr, rarity, is_container, category, weapon_base, exterior };
}

// ====== PRICE ======
app.get('/api/price', async (req, res) => {
  try {
    const appid = encodeURIComponent(req.query.appid || '730');
    const currency = encodeURIComponent(req.query.currency || '3'); // EUR
    const name = req.query.name;
    if (!name) return res.status(400).json({ ok: false, error: 'Missing query param: name' });

    const url = `https://steamcommunity.com/market/priceoverview/?currency=${currency}&appid=${appid}&market_hash_name=${encodeURIComponent(name)}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CS-Invest-Tracker/1.7b)', 'Accept': 'application/json', 'Accept-Language':'en-US,en;q=0.9,de;q=0.8' }
    });
    if (!resp.ok) return res.status(resp.status).json({ ok: false, error: `Steam responded with ${resp.status}`, upstream_url: url });
    const data = await resp.json();
    const lowestNum = parsePriceString(data.lowest_price);
    const medianNum = parsePriceString(data.median_price);
    return res.json({ ok: true, steam_raw: data, lowest_price_num: lowestNum, median_price_num: medianNum });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message || 'Unknown error' });
  }
});

// ====== CATALOG store ======
async function ensureDataDir() { try { await fs.mkdir(DATA_DIR, { recursive: true }); } catch {} }
async function loadCatalog() {
  try { await ensureDataDir(); const txt = await fs.readFile(CATALOG_PATH, 'utf-8'); return JSON.parse(txt); }
  catch { return { updatedAt: 0, items: [] }; }
}
async function saveCatalog(cat) { await ensureDataDir(); await fs.writeFile(CATALOG_PATH, JSON.stringify(cat, null, 2), 'utf-8'); }
function mergeItems(cat, newItems) {
  const map = new Map(cat.items.map(i => [i.name, i]));
  for (const it of newItems) {
    const prev = map.get(it.name);
    map.set(it.name, prev ? { ...prev, ...it } : it);
  }
  cat.items = Array.from(map.values());
  return cat;
}

// Robust search parser (handles Cloudflare HTML)
async function fetchSearch(appid, query, start=0, count=100) {
  const url = `https://steamcommunity.com/market/search/render/?appid=${encodeURIComponent(appid)}&start=${start}&count=${count}&search_descriptions=1&norender=1&language=english&country=DE&query=${encodeURIComponent(query)}`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CS-Invest-Tracker/1.7b)', 'Accept': 'application/json', 'Accept-Language':'en-US,en;q=0.9,de;q=0.8' }
  });
  if (!resp.ok) return { items: [], warn: `HTTP ${resp.status}` };
  const text = await resp.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) {
    return { items: [], warn: 'Non-JSON from Steam (maybe rate limited or challenged)' };
  }
  if (!data || !data.results) return { items: [], warn: 'No results' };
  const items = [];
  for (const r of data.results) {
    const ad = r.asset_description || {};
    const info = detectMetaFromAsset({ ...ad, tags: ad.tags }, r.hash_name);
    items.push({
      appid: Number(appid),
      name: r.hash_name,
      image: info.image,
      rarity: info.rarity,
      category: info.category,
      weapon_base: info.weapon_base,
      exterior: info.exterior,
      type_text: info.typeStr || ad.type || null
    });
  }
  return { items };
}

// Manual refresh with seed queries + robust parse + fallback generic pages
app.post('/api/catalog/refresh', async (req, res) => {
  try {
    const appid = String(req.body?.appid || '730');
    const seeds = req.body?.seeds || [
      { q: 'case', pages: 3 },
      { q: 'capsule', pages: 2 },
      { q: 'sticker', pages: 2 },
      { q: 'music', pages: 1 },
      { q: 'graffiti', pages: 1 },
      { q: 'patch', pages: 1 },
      { q: 'souvenir', pages: 1 },
      { q: 'package', pages: 1 },
      // popular weapons
      { q: 'AK-47', pages: 2 },
      { q: 'M4A1-S', pages: 2 },
      { q: 'M4A4', pages: 2 },
      { q: 'AWP', pages: 2 },
      { q: 'Glock-18', pages: 1 },
      { q: 'Desert Eagle', pages: 1 },
      { q: 'USP-S', pages: 1 },
      { q: 'P250', pages: 1 },
      { q: 'MP9', pages: 1 },
      { q: 'P90', pages: 1 },
      { q: 'UMP-45', pages: 1 },
      { q: 'Galil AR', pages: 1 },
      { q: 'FAMAS', pages: 1 },
      { q: 'SSG 08', pages: 1 },
      { q: 'Nova', pages: 1 },
      { q: 'SCAR-20', pages: 1 },
      { q: 'M249', pages: 1 },
      { q: 'Gloves', pages: 1 },
      { q: 'Knife', pages: 1 }
    ];

    let cat = await loadCatalog();
    let total = 0, notes = [];

    for (const seed of seeds) {
      for (let p = 0; p < seed.pages; p++) {
        const start = p * 100;
        const out = await fetchSearch(appid, seed.q, start, 100);
        if (out.warn) notes.push(`${seed.q}[${p}]: ${out.warn}`);
        if (out.items && out.items.length) {
          total += out.items.length;
          cat = mergeItems(cat, out.items);
        } else {
          // stop paging this seed
          break;
        }
      }
    }

    // Fallback: try generic pages with empty query if still empty
    if ((cat.items?.length || 0) === 0) {
      for (let p = 0; p < 3; p++) {
        const start = p * 100;
        const out = await fetchSearch(appid, '', start, 100);
        if (out.warn) notes.push(`generic[${p}]: ${out.warn}`);
        if (out.items && out.items.length) {
          total += out.items.length;
          cat = mergeItems(cat, out.items);
        } else {
          break;
        }
      }
    }

    cat.updatedAt = Date.now();
    await saveCatalog(cat);
    res.json({ ok: true, updatedAt: cat.updatedAt, count: cat.items.length, totalAdded: total, notes });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || 'refresh failed' });
  }
});

// Load starter catalog (merge) for offline/blocked cases
app.post('/api/catalog/load_starter', async (req, res) => {
  try {
    const starterTxt = await fs.readFile(STARTER_PATH, 'utf-8');
    const starter = JSON.parse(starterTxt);
    let cat = await loadCatalog();
    cat = mergeItems(cat, starter.items || []);
    cat.updatedAt = Date.now();
    await saveCatalog(cat);
    res.json({ ok: true, count: cat.items.length });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'load starter failed' });
  }
});

// Search suggestions with filters
app.get('/api/catalog/search', async (req, res) => {
  try {
    const q = (req.query.q || '').toLowerCase();
    const category = (req.query.category || '').toLowerCase();
    const weapon = (req.query.weapon || '').toLowerCase();
    const exterior = (req.query.exterior || '').toLowerCase();
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit || '20', 10)));

    let cat = await loadCatalog();
    let arr = cat.items || [];

    if (category) arr = arr.filter(i => (i.category || '').toLowerCase() === category);
    if (weapon)   arr = arr.filter(i => (i.weapon_base || '').toLowerCase() === weapon);
    if (exterior) arr = arr.filter(i => ((i.exterior || '').toLowerCase() === exterior));
    if (q)        arr = arr.filter(i => i.name.toLowerCase().includes(q));

    res.json({ ok: true, items: arr.slice(0, limit), updatedAt: cat.updatedAt });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || 'catalog search failed' });
  }
});

app.listen(PORT, () => {
  console.log(`CS Invest Tracker running on http://localhost:${PORT}`);
});


const PROGRESS_PATH = path.join(DATA_DIR, 'progress.json');

async function saveProgress(p){ await ensureDataDir(); await fs.writeFile(PROGRESS_PATH, JSON.stringify(p, null, 2), 'utf-8'); }
async function loadProgress(){
  try { const t = await fs.readFile(PROGRESS_PATH, 'utf-8'); return JSON.parse(t); }
  catch { return null; }
}
function makeDeepSeeds() {
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
  const digits = '0123456789'.split('');
  const extras = ['case','capsule','sticker','agent','music','graffiti','patch','souvenir','package','knife','glove','gloves'];
  const seeds = [...letters, ...digits, ...extras].map(q => ({ q, pages: 12, page: 0 })); // default 12 pages/seed = up to 1200 per seed
  return seeds;
}

app.post('/api/catalog/deep_prepare', async (req, res) => {
  try {
    const appid = String(req.body?.appid || '730');
    const maxPages = Math.max(1, Math.min(50, parseInt(req.body?.maxPages || '12', 10)));
    const provided = Array.isArray(req.body?.seeds) ? req.body.seeds : null;
    const seeds = (provided && provided.length) ? provided.map(q => ({ q, pages: maxPages, page: 0 })) : makeDeepSeeds().map(s => ({...s, pages: maxPages}));
    const prog = { appid, idx: 0, seeds, totalAdded: 0, finished: false, notes: [] };
    await saveProgress(prog);
    res.json({ ok: true, countSeeds: seeds.length, maxPages });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'deep prepare failed' });
  }
});

function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

app.post('/api/catalog/deep_run', async (req, res) => {
  try {
    const steps = Math.max(1, Math.min(200, parseInt(req.body?.steps || '40', 10)));
    let prog = await loadProgress();
    if (!prog) return res.status(400).json({ ok: false, error: 'No deep session. Call /api/catalog/deep_prepare first.' });
    let cat = await loadCatalog();
    let processed = 0, added = 0, localNotes = [];

    for (let s = 0; s < steps; s++) {
      if (prog.finished) break;
      if (prog.idx >= prog.seeds.length) { prog.finished = true; break; }
      const seed = prog.seeds[prog.idx];
      if (seed.page >= seed.pages) { prog.idx++; continue; }

      const start = seed.page * 100;
      const out = await fetchSearch(prog.appid, seed.q, start, 100);
      processed++;
      if (out.warn) { prog.notes.push(`${seed.q}[${seed.page}]: ${out.warn}`); localNotes.push(out.warn); }
      const got = out.items?.length || 0;
      if (got > 0) {
        const before = cat.items.length;
        cat = (function(cat, newItems) {
          const map = new Map(cat.items.map(i => [i.name, i]));
          for (const it of newItems) {
            const prev = map.get(it.name);
            map.set(it.name, prev ? { ...prev, ...it } : it);
          }
          cat.items = Array.from(map.values());
          return cat;
        })(cat, out.items);
        const after = cat.items.length;
        const diff = after - before;
        added += diff;
        prog.totalAdded += diff;
        seed.page++;
      } else {
        // No more results for this seed
        seed.page = seed.pages;
      }

      // gentle pacing to reduce rate-limit
      await sleep(180 + Math.floor(Math.random()*120));
    }

    cat.updatedAt = Date.now();
    await saveCatalog(cat);
    await saveProgress(prog);

    res.json({
      ok: true,
      processed, added, totalItems: cat.items.length,
      seedIndex: prog.idx,
      seedProgress: prog.seeds[prog.idx] ? { q: prog.seeds[prog.idx].q, page: prog.seeds[prog.idx].page, pages: prog.seeds[prog.idx].pages } : null,
      finished: prog.finished,
      notes: localNotes.slice(0,3)
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'deep run failed' });
  }
});

app.get('/api/catalog/deep_status', async (req, res) => {
  try {
    const prog = await loadProgress();
    const cat = await loadCatalog();
    if (!prog) return res.json({ ok: true, hasSession: false, totalItems: cat.items.length });
    res.json({ ok: true, hasSession: true, idx: prog.idx, seeds: prog.seeds.length, finished: prog.finished, totalItems: cat.items.length, notes: (prog.notes||[]).slice(-3) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'deep status failed' });
  }
});


// ====== External catalog sync (ByMykel CSGO-API) ======
async function fetchJSON(url){
  const resp = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CS-Invest-Tracker/2.0)', 'Accept': 'application/json' } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  return await resp.json();
}

function rarityNameToSimple(name){
  if (!name) return null;
  const s = String(name).toLowerCase();
  if (s.includes('consumer')) return 'consumer';
  if (s.includes('industrial')) return 'industrial';
  if (s.includes('mil-spec')) return 'mil-spec';
  if (s.includes('restricted') || s.includes('remarkable')) return 'restricted';
  if (s.includes('classified') || s.includes('exotic')) return 'classified';
  if (s.includes('covert') || s.includes('ancient')) return 'covert';
  if (s.includes('extraordinary') || s.includes('legendary')) return 'extraordinary';
  if (s.includes('contraband')) return 'contraband';
  return null;
}

app.post('/api/catalog/sync_bymykel', async (req, res) => {
  try {
    const lang = (req.body?.lang || 'en').trim();
    const base = `https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/${encodeURIComponent(lang)}`;
    const endpoints = {
      skins: `${base}/skins_not_grouped.json`,
      crates: `${base}/crates.json`,
      stickers: `${base}/stickers.json`,
      agents: `${base}/agents.json`,
      graffiti: `${base}/graffiti.json`,
      patches: `${base}/patches.json`,
      music: `${base}/music_kits.json`,
      keys: `${base}/keys.json`
    };

    let cat = await loadCatalog();
    let totalAdded = 0;
    const merged = [];

    // Skins (weapons)
    try {
      const skins = await fetchJSON(endpoints.skins);
      for (const s of skins) {
        merged.push({
          appid: 730,
          name: s.market_hash_name || s.name,
          image: s.image || null,
          category: 'weapon',
          weapon_base: s.weapon?.name || null,
          exterior: s.wear?.name || null,
          rarity: s.rarity?.name || null,
          type_text: s.style?.name || null
        });
      }
    } catch (e) { console.warn('skins sync failed', e.message); }

    // Crates (containers: cases, capsules, packages, music kit boxes, graffiti boxes)
    try {
      const crates = await fetchJSON(endpoints.crates);
      for (const c of crates) {
        merged.push({
          appid: 730,
          name: c.market_hash_name || c.name,
          image: c.image || null,
          category: 'container',
          weapon_base: null,
          exterior: null,
          rarity: null,
          type_text: c.type || 'Container'
        });
      }
    } catch (e) { console.warn('crates sync failed', e.message); }

    // Stickers
    try {
      const stickers = await fetchJSON(endpoints.stickers);
      for (const s of stickers) {
        merged.push({
          appid: 730,
          name: s.market_hash_name || s.name,
          image: s.image || null,
          category: 'sticker',
          weapon_base: null,
          exterior: null,
          rarity: s.rarity?.name || null,
          type_text: 'Sticker'
        });
      }
    } catch (e) { console.warn('stickers sync failed', e.message); }

    // Agents
    try {
      const agents = await fetchJSON(endpoints.agents);
      for (const a of agents) {
        merged.push({
          appid: 730,
          name: a.market_hash_name || a.name,
          image: a.image || null,
          category: 'agent',
          weapon_base: null,
          exterior: null,
          rarity: a.rarity?.name || null,
          type_text: 'Agent'
        });
      }
    } catch (e) { console.warn('agents sync failed', e.message); }

    // Graffiti
    try {
      const graf = await fetchJSON(endpoints.graffiti);
      for (const g of graf) {
        merged.push({
          appid: 730,
          name: g.market_hash_name || g.name,
          image: g.image || null,
          category: 'graffiti',
          weapon_base: null,
          exterior: null,
          rarity: g.rarity?.name || null,
          type_text: 'Graffiti'
        });
      }
    } catch (e) { console.warn('graffiti sync failed', e.message); }

    // Patches
    try {
      const patches = await fetchJSON(endpoints.patches);
      for (const p of patches) {
        merged.push({
          appid: 730,
          name: p.market_hash_name || p.name,
          image: p.image || null,
          category: 'patch',
          weapon_base: null,
          exterior: null,
          rarity: p.rarity?.name || null,
          type_text: 'Patch'
        });
      }
    } catch (e) { console.warn('patches sync failed', e.message); }

    // Music kits
    try {
      const music = await fetchJSON(endpoints.music);
      for (const m of music) {
        merged.push({
          appid: 730,
          name: m.market_hash_name || m.name,
          image: m.image || null,
          category: 'music',
          weapon_base: null,
          exterior: null,
          rarity: m.rarity?.name || null,
          type_text: 'Music Kit'
        });
      }
    } catch (e) { console.warn('music sync failed', e.message); }

    // Keys
    try {
      const keys = await fetchJSON(endpoints.keys);
      for (const k of keys) {
        merged.push({
          appid: 730,
          name: k.market_hash_name || k.name,
          image: k.image || null,
          category: 'key',
          weapon_base: null,
          exterior: null,
          rarity: null,
          type_text: 'Key'
        });
      }
    } catch (e) { console.warn('keys sync failed', e.message); }

    // Merge & save
    const before = (cat.items||[]).length;
    cat = mergeItems(cat, merged);
    const after = (cat.items||[]).length;
    totalAdded = after - before;
    cat.updatedAt = Date.now();
    await saveCatalog(cat);

    res.json({ ok: true, added: totalAdded, total: after });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message || 'sync failed' });
  }
});


app.get('/api/catalog/find', async (req, res) => {
  try {
    const name = (req.query.name || '').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'missing name' });
    const cat = await loadCatalog();
    const it = (cat.items || []).find(x => (x.name || '').toLowerCase() === name.toLowerCase());
    if (!it) return res.json({ ok: true, found: false });
    res.json({ ok: true, found: true, item: it });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});
