#!/usr/bin/env node
// Pulls dairy-related recalls from openFDA's food enforcement endpoint,
// stores them in `recalls`, and fuzzy-matches each one to a plant.
//
// Important: openFDA `firm_name` is usually the *recalling firm* (brand
// owner or distributor), not the manufacturing plant. Many recalls
// genuinely cannot be matched to a plant; those are stored with
// match_method='unmatched' and surfaced separately in the UI.

const crypto = require('crypto');

const BASE = 'https://api.fda.gov/food/enforcement.json';
// Dairy-ish search. Broad on purpose; we filter further by product text.
const SEARCH = '(product_description:milk+OR+product_description:cheese+OR+product_description:yogurt+OR+product_description:cream+OR+product_description:dairy)';
const PAGE_SIZE = 100;
const MAX_PAGES = parseInt(process.env.RECALL_MAX_PAGES || '10', 10);

const STATE_NAME_TO_ABBR = {
  alabama:'AL', alaska:'AK', arizona:'AZ', arkansas:'AR', california:'CA',
  colorado:'CO', connecticut:'CT', delaware:'DE', florida:'FL', georgia:'GA',
  hawaii:'HI', idaho:'ID', illinois:'IL', indiana:'IN', iowa:'IA',
  kansas:'KS', kentucky:'KY', louisiana:'LA', maine:'ME', maryland:'MD',
  massachusetts:'MA', michigan:'MI', minnesota:'MN', mississippi:'MS', missouri:'MO',
  montana:'MT', nebraska:'NE', nevada:'NV', 'new hampshire':'NH', 'new jersey':'NJ',
  'new mexico':'NM', 'new york':'NY', 'north carolina':'NC', 'north dakota':'ND', ohio:'OH',
  oklahoma:'OK', oregon:'OR', pennsylvania:'PA', 'rhode island':'RI', 'south carolina':'SC',
  'south dakota':'SD', tennessee:'TN', texas:'TX', utah:'UT', vermont:'VT',
  virginia:'VA', washington:'WA', 'west virginia':'WV', wisconsin:'WI', wyoming:'WY',
  'puerto rico':'PR', 'district of columbia':'DC',
};

function normState(s) {
  if (!s) return null;
  const t = s.trim();
  if (/^[A-Z]{2}$/i.test(t)) return t.toUpperCase();
  return STATE_NAME_TO_ABBR[t.toLowerCase()] || null;
}

function normalize(s) {
  return (s || '')
    .toLowerCase()
    .replace(/\b(llc|inc|co|corp|corporation|company|cooperative|coop|the|of|usa|dba|d\/b\/a|ltd|holdings|group|brands|foods|dairy|dairies)\b/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words that say what kind of business a firm is, or where it is, but
// not which one. Two firms that share only these ("Mars Chocolate North
// America" and "Dairy Farmers of America", "Taylor Fresh Foods" and
// "Fresh Dairy Inc") are not the same firm, so these never count toward
// a name match. State names are here for the same reason.
const GENERIC = new Set(`
  america american americas north south east west central national united us
  farm farms fm fms creamery creameries cry cheese cheeses milk products product
  organic organics fresh family made supply chain ice cream plant dy
  companies markets market super beverage beverages salads specialty specialties
  international distributors distributing distribution sales services enterprises
  industries ingredients processing processors manufacturing new btu rs tr
  alabama alaska arizona arkansas california colorado connecticut delaware florida
  georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine
  maryland massachusetts michigan minnesota mississippi missouri montana nebraska
  nevada hampshire jersey mexico york carolina dakota ohio oklahoma oregon
  pennsylvania rhode island tennessee texas utah vermont virginia washington
  wisconsin wyoming puerto rico columbia
`.split(/\s+/).filter(Boolean));

function tokenSet(s) {
  return new Set(normalize(s).split(' ').filter(t => t.length >= 3));
}

function distinctive(tokens) {
  return new Set([...tokens].filter(t => !GENERIC.has(t)));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

// How alike two firm names are, 0 to 1, on the words that identify a firm.
// When neither name has any such word ("California Dairies Inc."), only an
// exact match of the whole cleaned name counts.
function nameSimilarity(a, b) {
  const ta = tokenSet(a), tb = tokenSet(b);
  const da = distinctive(ta), db = distinctive(tb);
  if (!da.size && !db.size) {
    const na = normalize(a), nb = normalize(b);
    return na && na === nb ? 1 : 0;
  }
  return jaccard(da, db);
}

// Minimum name similarity before geography is even considered.
const MIN_NAME = 0.5;
// Minimum final score for a match to be stored against a plant.
const MATCH_THRESHOLD = 0.6;

// Match a recalling firm to one plant, or return null.
//
// A recall names the firm that recalled the product, which is often a
// brand owner, retailer or distributor, not the plant that made it. A
// wrong match prints a plant's name over someone else's recall, so the
// rules lean hard toward "not identified":
//   - the names must share identifying words (MIN_NAME), not just
//     "Farms", "America" or a state name;
//   - the plant must be in the firm's state when the firm's state is
//     known; with no state, only an exact plant-name match counts;
//   - a match through the parent company alone needs the same state;
//   - if several plants tie and none is in the firm's city, the recall
//     cannot be pinned to one of them and is left unmatched.
function matchPlant(firmName, firmCity, firmState, plants) {
  if (!tokenSet(firmName).size) return null;
  const firmStateAbbr = normState(firmState);
  const city = (firmCity || '').trim().toLowerCase();
  const scored = [];
  for (const p of plants) {
    const plantState = (p.state || '').toUpperCase();
    if (firmStateAbbr && plantState && firmStateAbbr !== plantState) continue;
    const byName = nameSimilarity(firmName, p.name);
    const byParent = p.parent_company && p.parent_company !== p.name
      ? nameSimilarity(firmName, p.parent_company) : 0;
    const viaParent = byParent > byName;
    const nameScore = Math.max(byName, byParent);
    if (nameScore < MIN_NAME) continue;
    const sameState = Boolean(firmStateAbbr && plantState === firmStateAbbr);
    if (!sameState && (viaParent || nameScore < 1)) continue;
    const cityMatch = Boolean(city && p.city && city === p.city.trim().toLowerCase());
    let score = nameScore;
    if (sameState) score += 0.2;
    if (cityMatch) score += 0.15;
    scored.push({ plant: p, score, nameScore, cityMatch, viaParent });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const tied = scored.filter(s => Math.abs(s.score - best.score) < 1e-9);
  if (tied.length > 1 && !best.cityMatch) return null;
  return best;
}

function fmtDate(d) {
  // openFDA dates come as YYYYMMDD strings.
  if (!d || d.length !== 8) return null;
  return `${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6,8)}`;
}

module.exports = {
  normState, normalize, jaccard, nameSimilarity, matchPlant, fmtDate,
  STATE_NAME_TO_ABBR, MATCH_THRESHOLD,
};

// Everything below touches the DB and network; only run it as a script.
if (require.main !== module) return;

const { db } = require('../src/db');

(async () => {
  const runStarted = new Date().toISOString();
  const plants = db.prepare(
    `SELECT id, name, city, state, parent_company FROM plants`
  ).all();
  console.log(`[recalls] ${plants.length} plants available for matching`);

  const upsertRecall = db.prepare(`
    INSERT INTO recalls (recall_number, event_id, firm_name, firm_city, firm_state,
                         plant_id, match_confidence, match_method,
                         reason, classification, status,
                         recall_date, report_date, product_description, raw)
    VALUES (@recall_number, @event_id, @firm_name, @firm_city, @firm_state,
            @plant_id, @match_confidence, @match_method,
            @reason, @classification, @status,
            @recall_date, @report_date, @product_description, @raw)
    ON CONFLICT(recall_number) DO UPDATE SET
      event_id=excluded.event_id,
      firm_name=excluded.firm_name,
      firm_city=excluded.firm_city,
      firm_state=excluded.firm_state,
      -- Don't let fuzzy name matching clobber stronger evidence:
      -- plt_code comes from a plant code printed in the recall itself,
      -- manual comes from a human. Keep those.
      plant_id=CASE WHEN recalls.match_method IN ('plt_code','manual')
                    THEN recalls.plant_id ELSE excluded.plant_id END,
      match_confidence=CASE WHEN recalls.match_method IN ('plt_code','manual')
                    THEN recalls.match_confidence ELSE excluded.match_confidence END,
      match_method=CASE WHEN recalls.match_method IN ('plt_code','manual')
                    THEN recalls.match_method ELSE excluded.match_method END,
      reason=excluded.reason,
      classification=excluded.classification,
      status=excluded.status,
      recall_date=excluded.recall_date,
      report_date=excluded.report_date,
      product_description=excluded.product_description,
      raw=excluded.raw
  `);

  const applyOverride = db.prepare(`
    UPDATE recalls SET plant_id = (
      SELECT plant_id FROM recall_overrides WHERE recall_number = recalls.recall_number
    ),
    match_method = 'manual',
    match_confidence = 1.0
    WHERE recall_number IN (SELECT recall_number FROM recall_overrides)
  `);

  let totalIn = 0, totalWritten = 0, matched = 0, unmatched = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${BASE}?search=${SEARCH}&limit=${PAGE_SIZE}&skip=${page * PAGE_SIZE}`;
    console.log(`[recalls] GET page ${page + 1} / max ${MAX_PAGES}`);
    let res;
    try {
      res = await fetch(url);
    } catch (e) {
      console.error(`[recalls] network error: ${e.message}`);
      break;
    }
    if (res.status === 404) {
      console.log('[recalls] no more results');
      break;
    }
    if (!res.ok) {
      console.error(`[recalls] HTTP ${res.status} ${res.statusText}`);
      break;
    }
    const body = await res.json();
    const results = body.results || [];
    if (!results.length) break;
    totalIn += results.length;

    const writeBatch = db.transaction((rows) => {
      for (const r of rows) {
        const match = matchPlant(r.recalling_firm, r.city, r.state, plants);
        let plant_id = null, match_confidence = null, match_method = 'unmatched';
        if (match && match.score >= MATCH_THRESHOLD) {
          plant_id = match.plant.id;
          match_confidence = Math.min(1, match.score);
          match_method = match.cityMatch || match.score >= 0.9 ? 'name+geo' : 'name';
          matched++;
        } else {
          unmatched++;
        }
        // Records occasionally lack a recall_number. A random fallback
        // would duplicate the row on every re-sync, so derive a stable
        // key from identifying fields. event_id alone is not enough —
        // one event can span several product records — so hash the
        // product fields too.
        const fallbackKey = 'hash-' + crypto.createHash('sha1')
          .update([r.event_id, r.recalling_firm, r.recall_initiation_date, r.product_description].join('|'))
          .digest('hex').slice(0, 16);
        upsertRecall.run({
          recall_number: r.recall_number || fallbackKey,
          event_id: r.event_id || null,
          firm_name: r.recalling_firm || null,
          firm_city: r.city || null,
          firm_state: r.state || null,
          plant_id,
          match_confidence,
          match_method,
          reason: r.reason_for_recall || null,
          classification: r.classification || null,
          status: r.status || null,
          recall_date: fmtDate(r.recall_initiation_date),
          report_date: fmtDate(r.report_date),
          product_description: r.product_description || null,
          raw: JSON.stringify(r),
        });
        totalWritten++;
      }
    });
    writeBatch(results);

    if (results.length < PAGE_SIZE) break;
  }

  applyOverride.run();

  db.prepare(`
    INSERT INTO ingest_runs (source, started_at, finished_at, rows_in, rows_written, notes)
    VALUES ('openfda', ?, ?, ?, ?, ?)
  `).run(
    runStarted,
    new Date().toISOString(),
    totalIn,
    totalWritten,
    `matched=${matched} unmatched=${unmatched}`
  );

  console.log(`[recalls] done. in=${totalIn} written=${totalWritten} matched=${matched} unmatched=${unmatched}`);
})().catch(err => {
  console.error('[recalls] failed:', err);
  process.exit(1);
});
