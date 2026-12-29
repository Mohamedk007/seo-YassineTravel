import React, { useState } from 'react';

export function HubPage({ title, description, sections, onOpen }) {
	const [query, setQuery] = useState('');
	const items = sections.flatMap((s) => s.items).filter((i) => `${i.label} ${i.help || ''}`.toLowerCase().includes(query.toLowerCase()));
	return <div className="adm-page">
		<header className="adm-toolbar"><div><h2>{title}</h2><p className="adm-muted">{description}</p></div>
			<input className="adm-input adm-filter" type="search" aria-label="Rechercher une rubrique" placeholder="Rechercher…" value={query} onChange={(e) => setQuery(e.target.value)} /></header>
		<div className="adm-hub">{items.map((item) => <article key={item.key}>
			<h3>{item.label}</h3><p>{item.help}</p>
			<div className="adm-row">{item.variants.map((v) => <button type="button" className="adm-btn" key={v.key} onClick={() => onOpen(v.key)}>{v.lang ? `Modifier en ${v.lang === 'fr' ? 'français' : 'anglais'}` : 'Modifier'}</button>)}</div>
		</article>)}</div>
		{items.length === 0 ? <p className="adm-muted">Aucune rubrique ne correspond.</p> : null}
	</div>;
}
