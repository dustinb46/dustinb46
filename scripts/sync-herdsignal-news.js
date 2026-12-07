#!/usr/bin/env node
'use strict';
// Plant news from the HerdSignal daily brief.
//
// HerdSignal publishes one JSON file per issue in its public GitHub repo
// (issues/YYYY-MM-DD.json). Each item has a section, headline, body and a
// source link. This pulls the recent issues and keeps only items that are
// about a U.S. dairy plant opening, closing, expanding, being bought or
// getting new investment, and writes them to news_items with the original
// source link. Everything else in the brief (prices, policy) is skipped.
//
// The filter favours precision: an item needs the Processing section or an
// explicit plant word, a plant-change verb, and no foreign-country marker.
// Items it pulls are tagged added_by='herdsignal' so the seed CSV loader
// leaves them alone.
//
// Runs daily from src/scheduler.js. Safe to repeat.
//   HERDSIGNAL_REPO       owner/name (default dustinb46/herdsignal)
//   HERDSIGNAL_NEWS_DAYS  how far back to look (default 60)
//   HERDSIGNAL_LOCAL_DIR  read issue files from a folder instead (tests)
//   DRY_RUN=1             print what would be written, write nothing

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { STATE_NAMES } = require('../src/states');

const REPO = process.env.HERDSIGNAL_REPO || 'dustinb46/herdsignal';
const DAYS = parseInt(process.env.HERDSIGNAL_NEWS_DAYS || '60', 10);
const LOCAL = process.env.HERDSIGNAL_LOCAL_DIR || '';
const DRY = process.env.DRY_RUN === '1';

const PLANT_WORD = /\b(plants?|facility|facilities|creamery|factory|processing site)\b/i;
const FOREIGN = /\b(Europe|European|EU|China|Chinese|New Zealand|Australia|Australian|Ireland|Irish|Netherlands|Dutch|Germany|German|France|French|U\.?K\.?|Britain|British|Canada|Canadian|Mexico|Mexican|India|Indian|Brazil|Argentina)\b/;
// Rule notices and market items that use the same verbs.
const NOT_A_PLANT_CHANGE = /\b(comments? (close|due)|comment period|exempt|threshold|rulemaking|hearing)\b/i;
// Order matters: the first kind whose pattern hits wins.
const KINDS = [
  ['closure',     /\b(clos(e|es|ed|ing|ure|ures)|idl(e|es|ed|ing)|shut(s|ting)? down|shutter(s|ed|ing)?|layoffs?)\b/i],
  ['acquisition', /\b(acquir(e|es|ed|ing)|acquisition|buys (the |a )?\w+ (plant|creamery|facility|company))\b/i],
  ['opening',     /\b(open(s|ed|ing)|starts? up|started up|new plant|breaks? ground|broke ground)\b/i],
  ['expansion',   /\b(expan(d|ds|ded|ding|sion)|quadrupl\w*|doubl(e|es|ed|ing) (capacity|output)|adds? (a )?(line|capacity)|new line)\b/i],
  ['investment',  /\b(invest(s|ed|ing|ment)?|putting \$|\$\d[\d.,]*\s*(million|billion))\b/i],
];

function classify(item) {
  const text = `${item.headline} ${item.body}`;
  const processing = /process/i.test(item.section || '');
  if (!processing && !PLANT_WORD.test(item.headline)) return null;
  if (!PLANT_WORD.test(text)) return null;
  if (FOREIGN.test(text)) return null;
  if (NOT_A_PLANT_CHANGE.test(item.headline)) return null;
  for (const [kind, re] of KINDS) if (re.test(item.headline)) return kind;
  return null;
}

function findState(text) {
  for (const [abbr, name] of Object.entries(STATE_NAMES)) {
    if (new RegExp(`\\b${name}\\b`).test(text)) return abbr;
  }
  return null;
}

// "Lafayette, Louisiana" -> { city: 'Lafayette', state: 'LA' }
function findPlace(text) {
  for (const [abbr, name] of Object.entries(STATE_NAMES)) {
    const m = new RegExp(`\\b([A-Z][a-zA-Z.'-]+(?: [A-Z][a-zA-Z.'-]+){0,2}), ${name}\\b`).exec(text);
    if (m) return { city: m[1].replace(/^(?:In|At|Near) /, ''), state: abbr };
  }
  const state = findState(text);
  return state ? { city: null, state } : { city: null, state: null };
}

// Link an item to a plant only when it is unambiguous: exactly one
// processing plant in that city, and the plant's operator name appears in
// the item. Anything less stays unlinked (shown in lists, pinned to the
// city if the city is known).
function linkPlant(db, row) {
  if (!row.city || !row.state) return null;
  const plants = db.prepare(`SELECT id, plant_code, name FROM plants
    WHERE UPPER(city) = UPPER(?) AND UPPER(state) = UPPER(?)`).all(row.city, row.state)
    .filter(p => !/\(BTU\)/i.test(p.name || ''));
  if (plants.length !== 1) return null;
  const p = plants[0];
  const word = String(p.name || '').split(/\s+/).find(w => w.length > 3);
  if (!word) return null;
  const text = `${row.headline} ${row.body || ''}`.toLowerCase();
  return text.includes(word.toLowerCase().replace(/[^a-z0-9]/g, '')) ? p : null;
}

async function listIssues(since) {
  if (LOCAL) {
    return fs.readdirSync(LOCAL).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .filter(f => f.slice(0, 10) >= since)
      .map(f => ({ date: f.slice(0, 10), load: async () => JSON.parse(fs.readFileSync(path.join(LOCAL, f), 'utf8')) }));
  }
  const headers = { 'User-Agent': 'dairy-plant-atlas', Accept: 'application/vnd.github+json' };
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/issues`, { headers });
  if (!res.ok) throw new Error(`GitHub listing ${res.status}`);
  const files = await res.json();
  return files.filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f.name) && f.name.slice(0, 10) >= since)
    .map(f => ({
      date: f.name.slice(0, 10),
      load: async () => {
        const r = await fetch(f.download_url, { headers: { 'User-Agent': 'dairy-plant-atlas' } });
        if (!r.ok) throw new Error(`${f.name} ${r.status}`);
        return r.json();
      },
    }));
}

function pick(issue) {
  const out = [];
  for (const item of issue.items || []) {
    if (!item.headline || !item.url) continue;
    const kind = classify(item);
    if (!kind) continue;
    out.push({
      event_date: issue.date,
      kind,
      headline: item.headline,
      body: item.body || null,
      ...findPlace(`${item.headline} ${item.body}`),
      source_url: item.url,
      source_name: item.source_name ? `${item.source_name}, via HerdSignal` : 'HerdSignal',
      fingerprint: 'hs-' + crypto.createHash('sha1').update(issue.date + '|' + item.headline).digest('hex').slice(0, 14),
    });
  }
  return out;
}

async function main() {
  const started = new Date().toISOString();
  const since = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
  const issues = await listIssues(since);
  const rows = [];
  for (const i of issues) {
    try { rows.push(...pick(await i.load())); }
    catch (e) { console.warn(`[herdsignal-news] skipped ${i.date}: ${e.message}`); }
  }
  for (const r of rows) console.log(`  ${r.event_date} ${r.kind} ${[r.city, r.state].filter(Boolean).join(', ')}: ${r.headline}`);
  if (DRY) {
    console.log(`[herdsignal-news] ${issues.length} issues read, ${rows.length} plant items (dry run, nothing written)`);
    return;
  }
  const { db } = require('../src/db');
  const upsert = db.prepare(`
    INSERT INTO news_items (event_date, kind, headline, body, city, state, plant_id, plant_code,
                            source_url, source_name, added_by, fingerprint)
    VALUES (@event_date, @kind, @headline, @body, @city, @state, @plant_id, @plant_code,
            @source_url, @source_name, 'herdsignal', @fingerprint)
    ON CONFLICT(fingerprint) DO UPDATE SET kind = excluded.kind, body = excluded.body,
      city = excluded.city, state = excluded.state, plant_id = excluded.plant_id,
      plant_code = excluded.plant_code, source_url = excluded.source_url,
      source_name = excluded.source_name
  `);
  db.transaction(() => {
    for (const r of rows) {
      const p = linkPlant(db, r);
      upsert.run({ ...r, plant_id: p ? p.id : null, plant_code: p ? p.plant_code : null });
    }
  })();
  db.prepare(`INSERT INTO ingest_runs (source, started_at, finished_at, rows_in, rows_written, notes)
              VALUES ('herdsignal', ?, ?, ?, ?, ?)`)
    .run(started, new Date().toISOString(), issues.length, rows.length, `since ${since}`);
  console.log(`[herdsignal-news] ${issues.length} issues read, ${rows.length} plant items written`);
}

if (require.main === module) {
  main().catch(e => { console.error(`[herdsignal-news] failed: ${e.message}`); process.exit(1); });
}

module.exports = { classify, findState, findPlace, pick };
