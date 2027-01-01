import { getPool, withTransaction } from '../db.js';

const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

const FIELDS = {
  tour: ['title', 'tagline', 'duration', 'group', 'price', 'image', 'highlights', 'included', 'excluded'],
  service: ['title', 'subtitle', 'image', 'heading', 'description', 'seoTitle', 'metaDescription'],
  destination: ['name', 'summary', 'bestTimeToVisit', 'image', 'seoTitle'],
};

export function mountContentCms(api, guard, json, publish) {
  const handle = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (error) { console.error('[cms]', error.message); res.status(500).json({ error: 'Content tables unavailable. Import the two SQL files first.' }); }
  };
  api.get('/cms', guard, handle(async (req, res) => {
    const pool = getPool();
    const [rows] = await pool.query('SELECT e.id,e.type,e.entry_key,t.locale,t.draft_json,t.version FROM cms_entries e JOIN cms_translations t ON t.entry_id=e.id ORDER BY e.type,e.position');
    const [links] = await pool.query('SELECT r.from_id,r.kind,b.entry_key FROM cms_relations r JOIN cms_entries b ON b.id=r.to_id ORDER BY r.position');
    res.json({ rows: rows.map((r) => ({ ...r, draft_json: parse(r.draft_json) })), links });
  }));
  // Publishes only the fields changed here since the last publish, so other live edits stay.
  api.post('/cms/:id/:locale/publish', guard, handle(async (req, res) => {
    const { id, locale } = req.params;
    const pool = getPool();
    const [[row]] = await pool.query('SELECT e.type,e.entry_key,t.draft_json,t.published_json FROM cms_entries e JOIN cms_translations t ON t.entry_id=e.id WHERE e.id=? AND t.locale=?', [id, locale]);
    if (!row || !FIELDS[row.type]) return res.status(404).json({ error: 'Entry not found.' });
    const draft = parse(row.draft_json);
    const before = parse(row.published_json) || {};
    const changes = Object.fromEntries(FIELDS[row.type]
      .filter((f) => draft[f] !== undefined && JSON.stringify(draft[f]) !== JSON.stringify(before[f]))
      .map((f) => [f, Array.isArray(draft[f]) ? draft[f].filter((x) => String(x).trim()) : draft[f]]));
    if (!Object.keys(changes).length) return res.json({ changed: 0 });
    const [status, body] = await publish(row.type, row.entry_key, locale, changes);
    if (status !== 200) return res.status(status).json(body);
    await pool.query('UPDATE cms_translations SET published_json=draft_json WHERE entry_id=? AND locale=?', [id, locale]);
    return res.json({ changed: Object.keys(changes).length });
  }));
  // Saves a draft; the live site changes only on publish.
  api.put('/cms/:id/:locale', guard, json, handle(async (req, res) => {
    const { id, locale } = req.params;
    const { data, version } = req.body || {};
    if (!['en', 'fr'].includes(locale) || !data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'Invalid content.' });
    const saved = await withTransaction(async (db) => {
      const [result] = await db.query('UPDATE cms_translations SET draft_json=?, version=version+1 WHERE entry_id=? AND locale=? AND version=?', [JSON.stringify(data), id, locale, version]);
      if (result.affectedRows) await db.query('INSERT INTO cms_revisions (entry_id,locale,data_json) VALUES (?,?,?)', [id, locale, JSON.stringify(data)]);
      return result.affectedRows > 0;
    });
    if (!saved) return res.status(409).json({ error: 'Someone else saved this entry. Reload the page.' });
    return res.json({ version: version + 1 });
  }));
}
