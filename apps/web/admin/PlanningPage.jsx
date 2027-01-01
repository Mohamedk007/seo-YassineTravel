import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';

const STATUS = { draft: 'Brouillon', provisional: 'Provisoire', confirmed: 'Confirmée', planned: 'Prévue', completed: 'Terminée', cancelled: 'Annulée' };
const day = (value) => String(value || '').slice(0, 10);

// One agenda for both sources of dated work: tour bookings and proforma prestations.
export function PlanningPage({ canReadBookings, canReadQuotes, navigate }) {
	const [items, setItems] = useState(null);
	const [error, setError] = useState('');
	const [month, setMonth] = useState('');
	const load = useCallback(async () => {
		setError('');
		try {
			const [bookings, list] = await Promise.all([
				canReadBookings ? api.listBookings({ pageSize: 100 }) : { bookings: [] },
				canReadQuotes ? api.listProformas({ pageSize: 100 }) : { proformas: [] },
			]);
			const proformas = await Promise.all((list.proformas || []).filter((p) => p.status !== 'cancelled').map((p) => api.getProforma(p.publicId)));
			const rows = [
				...(bookings.bookings || []).map((b) => ({ key: b.publicId, date: day(b.startDate), kind: 'Réservation', title: b.customerName || b.staticTourId, detail: `${b.staticTourId || ''} · ${b.partySize} voyageur(s)`, status: b.status, open: { type: 'bookings', publicId: b.publicId } })),
				...proformas.flatMap((p) => (p.lines || []).map((l) => ({ key: l.publicId, date: day(l.serviceDate), kind: 'Prestation', title: p.customerName, detail: l.description, vehicle: l.vehicleLabelSnapshot, status: l.prestationStatus, open: { type: 'prestations' } }))),
			].sort((a, b) => a.date.localeCompare(b.date));
			const used = {};
			rows.filter((r) => r.vehicle && r.status !== 'cancelled').forEach((r) => { const id = `${r.date}|${r.vehicle}`; used[id] = (used[id] || 0) + 1; });
			setItems(rows.map((r) => ({ ...r, clash: used[`${r.date}|${r.vehicle}`] > 1 })));
		} catch (err) { setError(err.message); }
	}, [canReadBookings, canReadQuotes]);
	useEffect(() => { load(); }, [load]);
	const rows = (items || []).filter((r) => !month || r.date.startsWith(month));

	return <div className="adm-page">
		<header className="adm-toolbar">
			<div><h2>Planning</h2><p className="adm-muted">Réservations et prestations classées par date.</p></div>
			<div className="adm-row">
				<label className="adm-label">Mois<input className="adm-input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
				{canReadBookings ? <button type="button" className="adm-btn adm-btn-primary" onClick={() => navigate({ type: 'bookings' })}>Gérer les réservations</button> : null}
			</div>
		</header>
		{error ? <p className="adm-alert adm-alert-error">{error} <button type="button" className="adm-link" onClick={load}>Réessayer</button></p> : null}
		{!items && !error ? <p className="adm-muted">Chargement du planning…</p> : null}
		{items && !rows.length ? <p className="adm-muted">Aucune activité pour cette période.</p> : null}
		{rows.length ? <div className="adm-table-scroll"><table className="adm-table">
			<thead><tr><th>Date</th><th>Type</th><th>Client</th><th>Détail</th><th>Véhicule</th><th>Statut</th><th>Action</th></tr></thead>
			<tbody>{rows.map((r) => <tr key={r.key}>
				<td><strong>{r.date ? new Date(`${r.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Sans date'}</strong></td>
				<td>{r.kind}</td><td>{r.title}</td><td>{r.detail}</td>
				<td>{r.vehicle || '—'}{r.clash ? <span className="adm-status adm-status-lost"> Double affectation</span> : null}</td>
				<td>{STATUS[r.status] || r.status}</td>
				<td><button type="button" className="adm-btn adm-btn-small" onClick={() => navigate(r.open)}>Ouvrir</button></td>
			</tr>)}</tbody>
		</table></div> : null}
	</div>;
}
