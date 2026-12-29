import { getPool, withTransaction } from '../db.js';

const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

export function mountContentCms(api, guard, json) {
  const handle = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (error) { console.error('[cms]', error.message); res.status(500).json({ error: 'Content tables unavailable. Import the two SQL files first.' }); }
  };
  api.get('/cms', guard, handle(async (req, res) => {
    const pool = getPool();
    const [rows] = await pool.query('SELECT e.id,e.type,e.entry_key,t.locale,t.draft_json,t.version FROM cms_entries e JOIN cms_translations t ON t.entry_id=e.id ORDER BY e.type,e.position');
    const [links] = await pool.query('SELECT r.from_id,r.kind,b.entry_key FROM cms_relations r JOIN cms_entries b ON b.id=r.to_id ORDER BY r.position');
    res.json({ rows: rows.map((r) => ({ ...r, draft_json: parse(r.draft_json) })), links });
  }));
  // Saves a draft only. The live site keeps reading overrides.json.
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
