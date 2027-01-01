import React, { useEffect, useState } from 'react';
import { api } from './api';

// Templates: [field, label, kind]. "list" is one item per line.
const TEMPLATES = {
	tour: [['title', 'Titre'], ['tagline', 'Accroche', 'long'], ['duration', 'Durée'], ['group', 'Groupe'], ['price', 'Prix à partir de (€)', 'number'], ['image', 'Image principale'], ['highlights', 'Points forts', 'list'], ['included', 'Inclus', 'list'], ['excluded', 'Non inclus', 'list']],
	service: [['title', 'Titre'], ['subtitle', 'Introduction', 'long'], ['image', 'Image principale'], ['heading', 'Titre de section'], ['description', 'Texte', 'long'], ['seoTitle', 'Titre Google'], ['metaDescription', 'Description Google', 'long']],
	destination: [['name', 'Nom'], ['summary', 'Résumé', 'long'], ['bestTimeToVisit', 'Meilleure période', 'long'], ['image', 'Image principale'], ['seoTitle', 'Titre Google']],
};
const NAMES = { destination: 'Destinations', tour: 'Circuits', service: 'Services' };

export function NewCms({ setDirty, openAdvanced }) {
	const [cms, setCms] = useState(null);
	const [images, setImages] = useState({});
	const [type, setType] = useState('tour');
	const [locale, setLocale] = useState('fr');
	const [id, setId] = useState(null);
	const [draft, setDraft] = useState(null);
	const [message, setMessage] = useState('');
	useEffect(() => {
		Promise.all([api.cmsList(), api.listContent()]).then(([c, i]) => { setCms(c); setImages(i.images); }).catch((e) => setMessage(e.status === 401 ? 'Session expirée. Reconnectez-vous.' : e.message));
	}, []);
	const rows = (cms?.rows || []).filter((r) => r.type === type && r.locale === locale);
	const row = rows.find((r) => r.id === id);
	useEffect(() => { setDraft(row ? row.draft_json : null); }, [id, locale, cms]);
	const dirty = Boolean(draft && row && JSON.stringify(draft) !== JSON.stringify(row.draft_json));
	useEffect(() => { setDirty(dirty); }, [dirty, setDirty]);
	const leave = () => !dirty || window.confirm('Abandonner les modifications non enregistrées ?');
	const publish = async () => {
		if (!window.confirm('Publier ce contenu sur le site en ligne ?')) return;
		try {
			const { changed } = await api.cmsPublish(row.id, locale);
			setMessage(changed ? 'Publié sur le site.' : 'Rien de nouveau à publier.');
		} catch (e) { setMessage(e.message); }
	};
	const src = (v) => (v?.startsWith('@img:') ? images[v.slice(5)] : v);
	const save = async () => {
		try {
			const { version } = await api.cmsSave(row.id, locale, draft, row.version);
			setCms({ ...cms, rows: cms.rows.map((r) => (r === row ? { ...r, draft_json: draft, version } : r)) });
			setMessage('Brouillon enregistré. Cliquez sur Publier pour le mettre en ligne.');
		} catch (e) { setMessage(e.message); }
	};
	return <div className="adm-page">
		<header className="adm-toolbar"><div><h2>Contenu du site</h2><p className="adm-muted">Enregistrez un brouillon, puis publiez. <button type="button" className="adm-link" onClick={openAdvanced}>Éditeur complet</button></p></div>
			<div className="adm-row">{Object.entries(NAMES).map(([k, v]) => <button type="button" key={k} className={`adm-btn${type === k ? ' adm-btn-primary' : ''}`} onClick={() => { if (leave()) { setType(k); setId(null); } }}>{v}</button>)}
				<select className="adm-input" aria-label="Langue" value={locale} onChange={(e) => { if (leave()) setLocale(e.target.value); }}><option value="fr">Français</option><option value="en">English</option></select></div></header>
		{message ? <p className="adm-alert adm-alert-warning" role="status">{message}</p> : null}
		<label className="adm-label">Élément ({rows.length})<select className="adm-input" value={id ?? ''} onChange={(e) => { if (leave()) setId(Number(e.target.value)); }}><option value="" disabled>Choisir…</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.draft_json.title || r.draft_json.name || r.entry_key}</option>)}</select></label>
		{draft && row ? <div className="adm-hub">
			<article>{TEMPLATES[type].map(([key, label, kind]) => <label className="adm-label" key={key}>{label}
				{kind === 'long' || kind === 'list'
					? <textarea className="adm-input" rows={kind === 'list' ? 6 : 3} value={kind === 'list' ? (draft[key] || []).join('\n') : draft[key] || ''} onChange={(e) => setDraft({ ...draft, [key]: kind === 'list' ? e.target.value.split('\n') : e.target.value })} />
					: <input className="adm-input" type={kind || 'text'} value={draft[key] ?? ''} onChange={(e) => setDraft({ ...draft, [key]: kind === 'number' ? Number(e.target.value) : e.target.value })} />}
			</label>)}<button type="button" className="adm-btn adm-btn-primary" onClick={save}>Enregistrer le brouillon</button><button type="button" className="adm-btn" onClick={publish} disabled={dirty}>Publier</button></article>
			<article aria-label="Aperçu">
				{src(draft.image) ? <img src={src(draft.image)} alt="" style={{ width: '100%', borderRadius: 8 }} /> : null}
				<h3>{draft.title || draft.name}</h3><p>{draft.tagline || draft.subtitle || draft.summary}</p>
				{type === 'tour' ? <strong>{draft.duration} · dès {draft.price} €</strong> : null}
				{['highlights', 'included', 'excluded'].map((k) => draft[k]?.length ? <div key={k}><h4>{TEMPLATES.tour.find((f) => f[0] === k)[1]}</h4><ul>{draft[k].filter(Boolean).map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null)}
				<p>Liens : {cms.links.filter((l) => l.from_id === row.id).map((l) => l.entry_key).join(', ') || 'aucun'}</p>
			</article>
		</div> : null}
	</div>;
}
