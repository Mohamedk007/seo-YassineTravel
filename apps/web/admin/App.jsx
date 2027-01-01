import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { buildNavigation, blogTranslationStatus, findCatalogItem } from './catalog';
import { DatasetEditor, EditorContext, ImagePicker } from './editor';
import { Archive, Briefcase, Calendar, Car, FileText, Globe, Image, Inbox, LayoutDashboard, Receipt, ScrollText, Settings, Users } from 'lucide-react';
import { PlanningPage } from './PlanningPage';
import { HubPage } from './HubPage';
import { useResponsiveTables } from './useResponsiveTables';
import { LeadsPage } from './LeadsPage';
import { OperationsPage } from './OperationsPage';
import { RowActions, SelectionCheckbox, SelectionToolbar } from './RowControls';
import { BUSINESS_DOCUMENT_SETTINGS } from '../src/data/site-config';

function formatDate(value) {
	if (!value) return '';
	try {
		return new Date(value).toLocaleString();
	} catch {
		return value;
	}
}

function formatSize(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function permissionAllowed(session, permission) {
	return session.permissions?.includes('*') || session.permissions?.includes(permission);
}

function confirmDeletion(label) {
	const confirmation = window.prompt(`Suppression définitive de ${label}. Tapez SUPPRIMER pour confirmer.`);
	if (confirmation !== 'SUPPRIMER') return null;
	const reason = window.prompt('Pourquoi cette suppression est-elle nécessaire ?');
	if (!reason?.trim()) return null;
	return { confirmation, reason: reason.trim() };
}

const NAV_LABELS = {
	dashboard: 'Aujourd’hui',
	leads: 'Demandes',
	customers: 'Clients',
	calendar: 'Calendrier',
	bookings: 'Réservations',
	audit: 'Journal',
	media: 'Médiathèque',
	backups: 'Sauvegardes',
};

function formatDashboardDate(value) {
	if (!value) return '—';
	try { return new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }); }
	catch { return String(value); }
}

function formatMad(value) {
	return `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0))} MAD`;
}

function madToCents(value) {
	const normalized = String(value ?? '0').trim().replace(',', '.');
	const [whole = '0', fraction = ''] = normalized.split('.');
	const sign = whole.startsWith('-') ? -1n : 1n;
	const absoluteWhole = whole.replace('-', '') || '0';
	return sign * (BigInt(absoluteWhole) * 100n + BigInt((fraction + '00').slice(0, 2)));
}

function centsToMad(cents) {
	const sign = cents < 0n ? '-' : '';
	const absolute = cents < 0n ? -cents : cents;
	return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

const MONTH_LABELS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

function DashboardKpis({ data }) {
	const finance = data?.unpaidAmounts?.totals;
	const totals = data?.summaries?.totals;
	const fleet = data?.vehicleDocuments?.totals;
	const cards = [
		['TTC prestations', formatMad(totals?.totalTtcMad), 'Chiffre d’affaires prestation'],
		['Coûts directs', formatMad(totals?.directCostsMad), 'Coûts saisis sur les prestations'],
		['Marge brute', formatMad(totals?.grossMarginMad), 'TTC moins coûts directs'],
		['Résultat estimé', formatMad(totals?.estimatedResultMad), 'Marge brute moins maintenance'],
		['Encaissé', formatMad(finance?.collectedMad), `${finance?.paidInvoices ?? 0} facture(s) réglée(s)`],
		['À recouvrer', formatMad(finance?.outstandingMad), `${finance?.unpaidInvoices ?? 0} facture(s) impayée(s)`],
		['Factures impayées', String(finance?.unpaidInvoices ?? '—'), 'À suivre dans la comptabilité'],
		['Prestations', String(totals?.prestations ?? '—'), 'Hors prestations annulées'],
		['Véhicules actifs', String(fleet?.activeVehicles ?? '—'), `${fleet?.alerts ?? 0} alerte(s) document`],
	];
	return <section className="adm-today-kpis" aria-label="Indicateurs du tableau de bord">{cards.map(([label, value, note]) => <article className="adm-today-kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>)}</section>;
}

function DashboardMonthlySummary({ data }) {
	if (!data?.summaries?.available) return null;
	return <section className="adm-today-section adm-today-summary"><div className="adm-today-section-head"><div><h3>Synthèse annuelle {data.year}</h3><p className="adm-muted adm-small">Prestations, coûts directs, marge et maintenance par mois.</p></div><span className="adm-muted adm-small">{data.summaries.totals?.prestations ?? 0} prestations</span></div><div className="adm-table-scroll"><table className="adm-table"><caption className="adm-sr-only">Synthèse mensuelle des prestations et de la maintenance</caption><thead><tr><th>Mois</th><th>Prestations</th><th>Total TTC</th><th>Coûts directs</th><th>Marge brute</th><th>Maintenance</th></tr></thead><tbody>{(data.summaries.months || []).map((row) => <tr key={row.month}><th scope="row">{MONTH_LABELS[row.month - 1]}</th><td>{row.prestations}</td><td>{formatMad(row.totalTtcMad)}</td><td>{formatMad(row.directCostsMad)}</td><td>{formatMad(row.grossMarginMad)}</td><td>{formatMad(row.maintenanceMad)}</td></tr>)}</tbody></table></div></section>;
}

function DashboardSection({ title, description, state, onOpen, renderItem, emptyMessage }) {
	return <section className="adm-today-section">
		<div className="adm-today-section-head"><div><h3>{title}</h3><p className="adm-muted adm-small">{description}</p></div>{state?.available && state.total > state.items.length ? <button className="adm-link" type="button" onClick={onOpen}>Voir tout</button> : null}</div>
		{!state ? <p className="adm-muted adm-state">Chargement…</p> : null}
		{state && !state.available ? <div className="adm-state adm-state-warning">{state.reason}</div> : null}
		{state?.available && state.items.length === 0 ? <p className="adm-muted adm-state">{emptyMessage}</p> : null}
		{state?.available && state.items.length > 0 ? <ul className="adm-today-list">{state.items.map(renderItem)}</ul> : null}
	</section>;
}

function TodayPage({ session, navigate }) {
	const [data, setData] = useState(null);
	const [error, setError] = useState('');
	const [search, setSearch] = useState('');
	const [results, setResults] = useState(null);
	const [searchError, setSearchError] = useState('');
	const load = useCallback(async () => {
		setError('');
		try { setData(await api.listDashboard()); }
		catch (err) { setError(err.message); }
	}, []);
	useEffect(() => { load(); }, [load]);
	useEffect(() => {
		if (!search.trim()) { setResults(null); setSearchError(''); return undefined; }
		const timer = setTimeout(async () => {
			try { setSearchError(''); setResults(await api.search({ search: search.trim() })); }
			catch (err) { setSearchError(err.message); setResults(null); }
		}, 250);
		return () => clearTimeout(timer);
	}, [search]);
	const openResult = (result) => {
		if (result.type === 'lead') navigate({ type: 'leads', publicId: result.publicId });
		else if (result.type === 'booking') navigate({ type: 'bookings', publicId: result.publicId });
		else navigate({ type: 'customers', publicId: result.publicId });
	};
	return <div className="adm-page adm-today">
		<header className="adm-toolbar adm-today-hero"><div><p className="adm-eyebrow">Centre de contrôle</p><h2>Aujourd’hui</h2><p className="adm-muted">Les éléments opérationnels réellement disponibles dans votre système.</p></div><button className="adm-btn" type="button" onClick={load}>Actualiser</button></header>
		<div className="adm-search-box"><label className="adm-label" htmlFor="adm-global-search">Recherche globale</label><input id="adm-global-search" className="adm-input adm-search-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nom, e-mail, référence ou tour…" />
			{searchError ? <p className="adm-alert adm-alert-error">{searchError}</p> : null}
			{results ? <div className="adm-search-results" role="region" aria-label="Résultats de recherche">{results.results.length ? results.results.map((result) => <button type="button" key={`${result.type}-${result.publicId}`} onClick={() => openResult(result)}><span className="adm-search-type">{result.type === 'lead' ? 'Demande' : result.type === 'booking' ? 'Réservation' : 'Client'}</span><strong>{result.title}</strong><span>{result.subtitle || result.status || result.publicId}</span></button>) : <p className="adm-muted adm-state">Aucun résultat.</p>}</div> : null}
		</div>
		{error ? <div className="adm-alert adm-alert-error"><strong>{error}</strong><button className="adm-btn adm-btn-small" type="button" onClick={load}>Réessayer</button></div> : null}
		{data ? <DashboardKpis data={data} /> : null}
		{data ? <DashboardMonthlySummary data={data} /> : null}
		<div className="adm-today-grid">
			<DashboardSection title="Nouvelles demandes" description="À traiter en priorité" state={data?.newLeads} onOpen={() => navigate({ type: 'leads' })} emptyMessage="Aucune nouvelle demande." renderItem={(lead) => <li key={lead.publicId} className="adm-today-item"><button type="button" onClick={() => navigate({ type: 'leads', publicId: lead.publicId })}><strong>{lead.fullName}</strong><span>{lead.email || lead.phone || 'Contact non renseigné'}</span><small>{lead.source} · {formatDate(lead.createdAt)}</small></button></li>} />
			<DashboardSection title="Prochains voyages" description="Réservations dans les 90 prochains jours" state={data?.upcomingTrips} onOpen={() => navigate({ type: 'bookings' })} emptyMessage="Aucun voyage à venir." renderItem={(booking) => <li key={booking.publicId} className="adm-today-item"><button type="button" onClick={() => navigate({ type: 'bookings', publicId: booking.publicId })}><strong>{booking.customerName || booking.staticTourId}</strong><span>{formatDashboardDate(booking.startDate)} · {booking.partySize} voyageur{booking.partySize === 1 ? '' : 's'}</span><small>{booking.status}</small></button></li>} />
			<DashboardSection title="Montants impayés" description="Suivi financier" state={data?.unpaidAmounts} emptyMessage="Aucun montant impayé enregistré." renderItem={(item) => <li key={item.id}>{item.label}</li>} />
			<DashboardSection title="Documents véhicules" description="Échéances à surveiller" state={data?.vehicleDocuments} emptyMessage="Aucun document de véhicule enregistré." renderItem={(item) => <li key={item.id}>{item.label}</li>} />
		</div>
	</div>;
}

function FleetPage({ canWrite = false }) {
	const [data, setData] = useState(null);
	const [error, setError] = useState('');
	const [busyId, setBusyId] = useState('');
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const load = useCallback(async () => {
		try { setData(await api.listFleet()); setError(''); }
		catch (err) { setError(err.message); }
	}, []);
	useEffect(() => { load(); }, [load]);
	const edit = async (vehicle, field, value) => {
		setBusyId(vehicle.publicId);
		setError('');
		try {
			await api.updateFleetVehicle(vehicle.publicId, { [field]: value });
			await load();
		} catch (err) { setError(err.message); }
		finally { setBusyId(''); }
	};
	const formatInsurance = (vehicle) => {
		if (!vehicle.insuranceExpiresOn) return 'Non renseignée';
		const formatted = new Date(`${vehicle.insuranceExpiresOn}T12:00:00Z`).toLocaleDateString('fr-FR');
		const label = vehicle.insuranceState === 'expired' ? 'Expirée' : vehicle.insuranceState === 'expiring' ? 'À renouveler bientôt' : 'Valide';
		return `${label} · ${formatted}`;
	};
	return <div className="adm-page">
		<header className="adm-toolbar"><div><h2>Flotte</h2><p className="adm-muted adm-small">{data ? `${data.total} véhicules enregistrés` : 'Registre des véhicules, documents et maintenance'}</p></div><button className="adm-btn" type="button" onClick={load}>Actualiser</button></header>
		{error ? <div className="adm-alert adm-alert-error"><strong>{error}</strong><button className="adm-btn adm-btn-small" type="button" onClick={load}>Réessayer</button></div> : null}
		{!data && !error ? <p className="adm-muted adm-pad">Chargement de la flotte…</p> : null}
		{data?.vehicles.length === 0 ? <p className="adm-muted adm-pad">Aucun véhicule enregistré.</p> : null}
		{data?.vehicles.length ? <div className="adm-card adm-table-scroll"><SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}><span className="adm-muted adm-small">Les véhicules sont gérés individuellement pour éviter la suppression de documents et de maintenance.</span></SelectionToolbar><table className="adm-table adm-fleet-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={data.vehicles.length > 0 && data.vehicles.every((vehicle) => selectedIds.has(vehicle.publicId))} onChange={() => setSelectedIds((current) => { const ids = data.vehicles.map((vehicle) => vehicle.publicId); const all = ids.every((id) => current.has(id)); const next = new Set(current); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; })} label="Sélectionner tous les véhicules" /></th><th>Code</th><th>Marque</th><th>Immatriculation</th><th>Places</th><th>Année</th><th>Chauffeur habituel</th><th>Statut</th><th>Km actuel</th><th>Assurance</th><th>Visite technique</th><th>Vignette</th><th>Maintenance récente</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>
			{data.vehicles.map((vehicle) => <tr key={vehicle.publicId}>
				<td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(vehicle.publicId)} onChange={() => setSelectedIds((current) => { const next = new Set(current); if (next.has(vehicle.publicId)) next.delete(vehicle.publicId); else next.add(vehicle.publicId); return next; })} label={`Sélectionner ${vehicle.registration}`} /></td><td>{vehicle.sourceCode}</td><td>{vehicle.make}</td><td><strong>{vehicle.registration}</strong></td><td>{vehicle.passengerCapacity}</td><td>{vehicle.modelYear}</td>
				<td>{canWrite ? <input className="adm-input adm-fleet-input" aria-label={`Chauffeur habituel ${vehicle.registration}`} defaultValue={vehicle.usualDriver || ''} placeholder="Non renseigné" onBlur={(event) => { const value = event.target.value.trim() || null; if (value !== (vehicle.usualDriver || null)) edit(vehicle, 'usualDriver', value); }} /> : vehicle.usualDriver || 'Non renseigné'}</td>
				<td>{canWrite ? <select className="adm-input adm-fleet-input" aria-label={`Statut ${vehicle.registration}`} value={vehicle.status} disabled={busyId === vehicle.publicId} onChange={(event) => edit(vehicle, 'status', event.target.value)}><option value="active">Actif</option><option value="maintenance">En maintenance</option><option value="inactive">Inactif</option></select> : vehicle.status === 'active' ? 'Actif' : vehicle.status === 'maintenance' ? 'En maintenance' : 'Inactif'}</td>
				<td>{canWrite ? <input className="adm-input adm-fleet-input" aria-label={`Kilométrage ${vehicle.registration}`} type="number" min="0" step="1" defaultValue={vehicle.odometerKm ?? ''} placeholder="Non renseigné" onBlur={(event) => { const value = event.target.value === '' ? null : Number(event.target.value); if (value !== vehicle.odometerKm) edit(vehicle, 'odometerKm', value); }} /> : vehicle.odometerKm == null ? 'Non renseigné' : new Intl.NumberFormat('fr-FR').format(vehicle.odometerKm)}</td>
				<td><span className={`adm-fleet-insurance adm-fleet-insurance-${vehicle.insuranceState}`}>{formatInsurance(vehicle)}</span>{canWrite ? <input className="adm-input adm-fleet-input" aria-label={`Échéance assurance ${vehicle.registration}`} type="date" value={vehicle.insuranceExpiresOn || ''} disabled={busyId === vehicle.publicId} onChange={(event) => edit(vehicle, 'insuranceExpiresOn', event.target.value || null)} /> : null}</td>
				<td><span className={`adm-fleet-insurance adm-fleet-insurance-${vehicle.technicalInspectionState}`}>{vehicle.technicalInspectionExpiresOn ? `${vehicle.technicalInspectionState === 'expired' ? 'Expirée' : vehicle.technicalInspectionState === 'expiring' ? 'À renouveler bientôt' : 'Valide'} · ${new Date(`${vehicle.technicalInspectionExpiresOn}T12:00:00Z`).toLocaleDateString('fr-FR')}` : 'Non renseignée'}</span>{canWrite ? <input className="adm-input adm-fleet-input" aria-label={`Visite technique ${vehicle.registration}`} type="date" value={vehicle.technicalInspectionExpiresOn || ''} onChange={(event) => edit(vehicle, 'technicalInspectionExpiresOn', event.target.value || null)} /> : null}</td>
				<td><span className={`adm-fleet-insurance adm-fleet-insurance-${vehicle.vignetteState}`}>{vehicle.vignetteExpiresOn ? `${vehicle.vignetteState === 'expired' ? 'Expirée' : vehicle.vignetteState === 'expiring' ? 'À renouveler bientôt' : 'Valide'} · ${new Date(`${vehicle.vignetteExpiresOn}T12:00:00Z`).toLocaleDateString('fr-FR')}` : 'Non renseignée'}</span>{canWrite ? <input className="adm-input adm-fleet-input" aria-label={`Vignette ${vehicle.registration}`} type="date" value={vehicle.vignetteExpiresOn || ''} onChange={(event) => edit(vehicle, 'vignetteExpiresOn', event.target.value || null)} /> : null}</td>
				<td>{vehicle.maintenance?.length ? <ul className="adm-maintenance-list">{vehicle.maintenance.map((entry) => <li key={entry.publicId}><strong>{entry.occurredOn}</strong> · {entry.description}{entry.costMad ? ` · ${entry.costMad} MAD` : ''}{entry.odometerKm != null ? ` · ${new Intl.NumberFormat('fr-FR').format(entry.odometerKm)} km` : ''}</li>)}</ul> : 'Aucune entrée'}{canWrite ? <MaintenanceForm onSave={async (body) => { await api.addFleetMaintenance(vehicle.publicId, body); await load(); }} /> : null}</td><td className="adm-actions-col"><RowActions onEdit={() => {}} onDelete={() => {}} canEdit={false} canDelete={false} disabledReason="Les véhicules et leur maintenance sont conservés pour l’historique" /></td>
			</tr>)}
		</tbody></table></div> : null}
	</div>;
}

function MaintenanceForm({ vehicle, onSave }) {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	return <div className="adm-maintenance-form">{open ? <form onSubmit={async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError(''); try { await onSave({ occurredOn: form.get('occurredOn'), category: form.get('category'), description: form.get('description'), costMad: form.get('costMad') || null, odometerKm: form.get('odometerKm') || null }); setOpen(false); } catch (err) { setError(err.message); } finally { setBusy(false); } }}><label className="adm-label">Date <input className="adm-input" type="date" name="occurredOn" required /></label><label className="adm-label">Type <select className="adm-input" name="category"><option value="service">Entretien</option><option value="repair">Réparation</option><option value="inspection">Inspection</option><option value="tires">Pneus</option><option value="other">Autre</option></select></label><label className="adm-label">Description <input className="adm-input" name="description" required maxLength="1000" /></label><label className="adm-label">Coût MAD <input className="adm-input" name="costMad" inputMode="decimal" /></label><label className="adm-label">Kilométrage <input className="adm-input" name="odometerKm" type="number" min="0" max="2000000" /></label>{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}<button className="adm-btn adm-btn-small" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></form> : <button className="adm-btn adm-btn-small" type="button" onClick={() => setOpen(true)}>Ajouter maintenance</button>}</div>;
}

function ProformasPage({ canWrite = false, canFinanceWrite = false, canCreateCustomer = false, canDelete = false }) {
	const [data, setData] = useState(null);
	const [customers, setCustomers] = useState([]);
	const [vehicles, setVehicles] = useState([]);
	const [error, setError] = useState('');
	const [customerError, setCustomerError] = useState('');
	const [loadingCustomers, setLoadingCustomers] = useState(true);
	const [busy, setBusy] = useState(false);
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const [customerPublicId, setCustomerPublicId] = useState('');
	const [showCustomerForm, setShowCustomerForm] = useState(false);
	const [newCustomer, setNewCustomer] = useState({ fullName: '', ice: '', address: '', phone: '', email: '' });
	const load = useCallback(async () => {
		setLoadingCustomers(true);
		try {
			const [proformas, clientOptions, fleet] = await Promise.all([api.listProformas(), api.listCustomers({ page: 1, pageSize: 100 }), api.listFleet()]);
			setData(proformas);
			setCustomers(Array.isArray(clientOptions.customers) ? clientOptions.customers : []);
			setCustomerPublicId((current) => current && clientOptions.customers?.some((customer) => customer.publicId === current) ? current : '');
			setVehicles(fleet.vehicles);
			setError('');
			setCustomerError('');
		} catch (err) {
			setError(err.message);
			setCustomerError(err.message);
		} finally {
			setLoadingCustomers(false);
		}
	}, []);
	useEffect(() => { load(); }, [load]);
	const changeStatus = async (proforma, status) => { try { setError(''); await api.updateProformaStatus(proforma.publicId, status); await load(); } catch (err) { setError(err.message); } };
	const validate = async (proforma) => { try { setError(''); await api.validateProforma(proforma.publicId); await load(); } catch (err) { setError(err.message); } };
	const shareQuote = async (proforma) => {
		try {
			setError('');
			const link = await api.issueProformaPublicLink(proforma.publicId, 7);
			const url = new URL(link.path, window.location.origin).toString();
			try {
				await navigator.clipboard.writeText(url);
				window.alert(`Lien de devis créé et copié. Il expire le ${formatDate(link.expiresAt)}. Ce lien ne sera plus affiché après fermeture de cette notification.`);
			} catch {
				window.prompt('Copiez ce lien sécurisé. Il ne sera plus affiché ensuite :', url);
			}
		} catch (err) { setError(err.message); }
	};
	const revokeQuote = async (proforma) => {
		if (!window.confirm('Révoquer le lien public actuel de ce devis ?')) return;
		try { setError(''); await api.revokeProformaPublicLink(proforma.publicId); window.alert('Le lien public du devis a été révoqué.'); }
		catch (err) { setError(err.message); }
	};
	const convertToInvoice = async (proforma) => { try { setError(''); await api.convertProformaToInvoice(proforma.publicId); await load(); } catch (err) { setError(err.message); } };
	const removeProforma = async (publicId) => { const body = confirmDeletion('cette proforma et sa facture éventuelle'); if (!body) return; try { setError(''); await api.deleteProforma(publicId, body); setSelectedIds((current) => { const next = new Set(current); next.delete(publicId); return next; }); await load(); } catch (err) { setError(err.message); } };
	const removeSelected = async () => { const ids = [...selectedIds]; if (!ids.length) return; const body = confirmDeletion(`${ids.length} proforma(s) et leurs factures éventuelles`); if (!body) return; try { setError(''); await api.deleteProformas(ids, body); setSelectedIds(new Set()); await load(); } catch (err) { setError(err.message); } };
	const toggleProforma = (publicId) => setSelectedIds((current) => { const next = new Set(current); if (next.has(publicId)) next.delete(publicId); else next.add(publicId); return next; });
		const toggleAllProformas = () => setSelectedIds((current) => { const ids = data?.proformas?.map((proforma) => proforma.publicId) || []; const all = ids.length > 0 && ids.every((id) => current.has(id)); const next = new Set(current); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; });
		const createCustomerInline = async () => {
		setBusy(true);
		setCustomerError('');
		try {
			const customer = await api.createCustomer({ fullName: newCustomer.fullName, ice: newCustomer.ice || null, address: newCustomer.address || null, phone: newCustomer.phone || null, email: newCustomer.email || null });
			setCustomers((current) => [...current, customer].sort((a, b) => a.fullName.localeCompare(b.fullName, 'fr')));
			setCustomerPublicId(customer.publicId);
			setNewCustomer({ fullName: '', ice: '', address: '', phone: '', email: '' });
			setShowCustomerForm(false);
		} catch (err) { setCustomerError(err.message); }
		finally { setBusy(false); }
	};
	const submit = async (event) => {
		event.preventDefault();
		const formElement = event.currentTarget;
		const form = new FormData(event.currentTarget);
		const customerPublicId = String(form.get('customerPublicId') || '');
		if (!/^(?:[a-f0-9]{26}|[a-f0-9]{32})$/i.test(customerPublicId)) {
			setError('Sélectionnez un client valide avant de créer la proforma.');
			return;
		}
		setBusy(true);
		setError('');
		try {
			const created = await api.createProforma({ customerPublicId, lines: [{ description: form.get('description'), serviceDate: form.get('serviceDate'), quantity: '1', unitPriceHtMad: '0', vatRate: '0', directCostMad: '0', prestationStatus: form.get('prestationStatus') }] });
			setData((current) => ({ ...current, proformas: [created, ...(current?.proformas || [])] }));
			formElement.reset();
		} catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const print = async (id) => {
		const w = window.open('', '_blank');
		try {
			if (!w) throw new Error('Autorisez la fenêtre d’impression.');
			w.opener = null;
			const p = await api.getProforma(id);
			const footerDetails = [
					`<strong>${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.legalName)}</strong>`,
					`ICE : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.ice)}`,
					`RC : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.commercialRegister)}`,
					`Patente / Taxe professionnelle : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.professionalTax)}`,
					`Tél. : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.phone)}`,
					`${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.address)}`,
				].map((value) => `<span>${value}</span>`).join('');
			const rows = p.lines.map((line) => `<tr><td>${escapeHtml(line.description)}</td><td>${escapeHtml(line.serviceDate || '—')}</td><td>${escapeHtml(line.quantity)}</td><td>${escapeHtml(line.unitPriceHtMad)} MAD</td><td>${escapeHtml(line.vatRate)}%</td><td>${escapeHtml(line.lineTotalMad)} MAD</td></tr>`).join('');
						w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(p.proformaNumber || 'Proforma')}</title><style>
				*{box-sizing:border-box}body{font:14px Arial,sans-serif;margin:0;color:#1d2733;background:#fff}.sheet{max-width:900px;margin:32px auto;padding:32px 38px;min-height:calc(100vh - 64px);display:flex;flex-direction:column}.brand{position:relative;text-align:center;border-bottom:2px solid #243b53;padding:0 118px 18px}.brand-logo{position:absolute;right:0;top:0;width:92px;height:58px;object-fit:contain}.brand h1{font-size:26px;letter-spacing:1.5px;margin:0;color:#17324d}.brand p{margin:6px 0 0;color:#65758b}.doc-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin:26px 0}.doc-heading h2{margin:0 0 7px;font-size:23px;text-transform:uppercase}.ref{text-align:right;line-height:1.7}.customer{border:1px solid #d5dce3;padding:14px 16px;border-radius:4px;line-height:1.65}.customer h3{font-size:12px;text-transform:uppercase;letter-spacing:.7px;color:#667789;margin:0 0 6px}.customer p{margin:0}table{width:100%;border-collapse:collapse;margin:24px 0}th{background:#edf2f6;color:#23384d;font-size:12px;text-transform:uppercase}td,th{border:1px solid #d5dce3;padding:10px;text-align:left}td:not(:first-child),th:not(:first-child){text-align:right}.totals{width:min(360px,100%);margin:8px 0 0 auto}.totals p{display:flex;justify-content:space-between;margin:9px 0}.totals .grand{border-top:2px solid #243b53;padding-top:12px;font-size:17px;font-weight:700}.draft{color:#8a4b08;background:#fff4db;border:1px solid #e8c889;border-radius:4px;padding:10px 12px}.footer{margin-top:auto;padding-top:28px}.footer-rule{border-top:1px solid #b8c2cc;margin-bottom:10px}.footer-details{display:flex;justify-content:center;flex-wrap:wrap;gap:5px 16px;text-align:center;color:#4e5e6d;font-size:11px}.wording{text-align:center;color:#596a7b;font-size:11px;margin:8px 0 0}.actions{text-align:center;margin:24px 0 0}.actions button{background:#17324d;color:white;border:0;border-radius:4px;padding:11px 20px;font-size:14px;cursor:pointer}@page{size:A4;margin:14mm}@media print{body{margin:0}.sheet{max-width:none;min-height:calc(297mm - 28mm);margin:0;padding:0}.actions{display:none!important}tr{break-inside:avoid}thead{display:table-header-group}.footer{break-inside:avoid}}
			</style></head><body><main class="sheet"><header class="brand"><img class="brand-logo" src="${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.logoUrl)}" alt="${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.legalName)}"><h1>${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.legalName)}</h1><p>Voyages · Transferts · Expériences au Maroc</p></header><section class="doc-heading"><div><h2>Proforma</h2><p class="draft">${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.proformaFooter)}</p></div><div class="ref"><strong>Référence :</strong> ${escapeHtml(p.proformaNumber || 'Brouillon sans numéro')}<br><strong>Date :</strong> ${escapeHtml(formatDate(p.createdAt))}<br><strong>Lieu d’émission :</strong> ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.cityOfIssue)}<br><strong>Devise :</strong> MAD</div></section><section class="customer"><h3>Facturé à</h3><strong>${escapeHtml(p.customerName)}</strong><p>${escapeHtml([p.customerAddress, p.customerCity].filter(Boolean).join(' · '))}</p><p>${p.customerIce ? `ICE : ${escapeHtml(p.customerIce)}` : ''}${p.customerPhone ? ` · Tél. : ${escapeHtml(p.customerPhone)}` : ''}${p.customerEmail ? ` · ${escapeHtml(p.customerEmail)}` : ''}</p></section><table><thead><tr><th>Désignation</th><th>Date</th><th>Qté</th><th>Prix unitaire HT</th><th>TVA</th><th>Total TTC</th></tr></thead><tbody>${rows}</tbody></table><section class="totals"><p><span>Total HT</span><strong>${escapeHtml(p.subtotalMad)} MAD</strong></p><p><span>TVA</span><strong>${escapeHtml(p.taxTotalMad)} MAD</strong></p><p class="grand"><span>Total TTC</span><strong>${escapeHtml(p.totalMad)} MAD</strong></p></section><footer class="footer"><div class="footer-rule"></div><div class="footer-details">${footerDetails}</div><p class="wording">${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.proformaFooter)}</p></footer><div class="actions"><button id="print-button" type="button">Imprimer / Enregistrer en PDF</button></div></main></body></html>`);
			w.document.close();
			w.document.getElementById('print-button').addEventListener('click', () => w.print());
		} catch (err) { w?.close(); setError(err.message); }
	};
	return <div className="adm-page"><header className="adm-toolbar"><div><h2>Proformas</h2><p className="adm-muted adm-small">Documents provisoires · montants MAD</p></div><button className="adm-btn" type="button" onClick={load}>Actualiser</button></header>{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}{canWrite ? <form className="adm-card adm-form-grid" onSubmit={submit}><h3>Nouvelle proforma</h3><label className="adm-label">Client<select className="adm-input" name="customerPublicId" value={customerPublicId} onChange={(event) => setCustomerPublicId(event.target.value)} required disabled={loadingCustomers || customers.length === 0}><option value="">{loadingCustomers ? 'Chargement des clients…' : customers.length === 0 ? 'Aucun client disponible' : 'Choisir…'}</option>{customers.map((customer) => <option key={customer.publicId} value={customer.publicId}>{customer.fullName}{customer.email ? ` · ${customer.email}` : ''}</option>)}</select></label>{canCreateCustomer ? <button className="adm-btn adm-btn-small" type="button" onClick={() => setShowCustomerForm((open) => !open)}>{showCustomerForm ? 'Fermer création client' : 'Créer un client ici'}</button> : null}{showCustomerForm && canCreateCustomer ? <div className="adm-inline-form"><label className="adm-label">Nom<input className="adm-input" name="newCustomerName" value={newCustomer.fullName} onChange={(event) => setNewCustomer((current) => ({ ...current, fullName: event.target.value }))} maxLength="160" /></label><label className="adm-label">ICE (facultatif)<input className="adm-input" name="newCustomerIce" value={newCustomer.ice} onChange={(event) => setNewCustomer((current) => ({ ...current, ice: event.target.value }))} maxLength="40" /></label><label className="adm-label">Adresse<input className="adm-input" name="newCustomerAddress" value={newCustomer.address} onChange={(event) => setNewCustomer((current) => ({ ...current, address: event.target.value }))} maxLength="300" /></label><label className="adm-label">Téléphone<input className="adm-input" name="newCustomerPhone" value={newCustomer.phone} onChange={(event) => setNewCustomer((current) => ({ ...current, phone: event.target.value }))} maxLength="40" /></label><label className="adm-label">E-mail<input className="adm-input" name="newCustomerEmail" type="email" value={newCustomer.email} onChange={(event) => setNewCustomer((current) => ({ ...current, email: event.target.value }))} maxLength="254" /></label><button className="adm-btn" type="button" onClick={createCustomerInline} disabled={busy || !newCustomer.fullName.trim()}>{busy ? 'Création…' : 'Créer et sélectionner'}</button></div> : null}{customerError ? <div className="adm-alert adm-alert-error">{customerError} <button className="adm-link" type="button" onClick={load}>Réessayer</button></div> : null}<label className="adm-label">Description<input className="adm-input" name="description" required maxLength="500" /></label><label className="adm-label">Date de prestation<input className="adm-input" name="serviceDate" type="date" required /></label><label className="adm-label">Statut<select className="adm-input" name="prestationStatus" defaultValue="planned"><option value="planned">Prévue</option><option value="confirmed">Confirmée</option><option value="completed">Terminée</option><option value="cancelled">Annulée</option></select></label><button className="adm-btn adm-btn-primary" disabled={busy || loadingCustomers || customers.length === 0}>{busy ? 'Création…' : 'Créer brouillon'}</button></form> : null}{data ? <div className="adm-card adm-table-scroll"><SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}>{canDelete ? <button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={removeSelected}>Supprimer la sélection</button> : <span className="adm-muted adm-small">Suppression réservée au propriétaire ou à l’administrateur.</span>}</SelectionToolbar><table className="adm-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={data.proformas.length > 0 && data.proformas.every((proforma) => selectedIds.has(proforma.publicId))} onChange={toggleAllProformas} label="Sélectionner toutes les proformas" /></th><th>Référence</th><th>Client</th><th>Statut</th><th>Facture</th><th>Document</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>{data.proformas.map((p) => <tr key={p.publicId}><td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(p.publicId)} onChange={() => toggleProforma(p.publicId)} label={`Sélectionner ${p.proformaNumber || p.publicId}`} /></td><td>{p.proformaNumber || 'Brouillon · sans numéro'}{p.enquiryReference ? <><br /><span className="adm-muted adm-small">{p.enquiryReference}</span></> : null}</td><td>{p.customerName}</td><td>{p.status}</td><td>{p.totalMad}</td><td>{formatDate(p.createdAt)}</td><td>{p.invoicePublicId ? <><strong>{p.invoiceReference || 'Facture liée'}</strong><br /><span className="adm-muted adm-small">{p.invoiceStatus === 'issued' ? 'Émise' : p.invoiceStatus}</span></> : <span className="adm-muted adm-small">Aucune facture</span>}</td><td><button className="adm-btn adm-btn-small" type="button" onClick={() => print(p.publicId)}>Imprimer / PDF</button>{canWrite && p.status === 'issued' ? <><button className="adm-btn adm-btn-small" type="button" onClick={() => shareQuote(p)}>Créer lien public · 7 j</button><button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={() => revokeQuote(p)}>Révoquer lien public</button></> : null}{canWrite && p.status === 'draft' ? <button className="adm-btn adm-btn-small" type="button" onClick={() => validate(p)}>Valider · attribuer PF</button> : null}{canWrite && p.status === 'draft' ? <button className="adm-btn adm-btn-small" type="button" onClick={() => changeStatus(p, 'cancelled')}>Annuler</button> : null}{canFinanceWrite && p.status === 'accepted' && !p.invoicePublicId ? <button className="adm-btn adm-btn-small adm-btn-primary" type="button" onClick={() => convertToInvoice(p)}>Créer la facture</button> : null}</td><td className="adm-actions-col"><RowActions onEdit={() => {}} onDelete={() => removeProforma(p.publicId)} canEdit={false} canDelete={canDelete} disabledReason="Suppression réservée au propriétaire ou à l’administrateur" /></td></tr>)}</tbody></table>{data.proformas.length === 0 ? <p className="adm-muted adm-pad">Aucune proforma.</p> : null}</div> : null}</div>;
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }

function PrestationsPage({ canWrite = false, canFinanceWrite = false, canDelete = false }) {
	const [data, setData] = useState(null);
	const [selected, setSelected] = useState(null);
	const [vehicles, setVehicles] = useState([]);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [showForm, setShowForm] = useState(false);
	const [editingLine, setEditingLine] = useState(null);
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const load = useCallback(async () => {
		try {
			const proformas = await api.listProformas({ pageSize: 100 });
			setData(proformas);
			try {
				const fleet = await api.listFleet();
				setVehicles(fleet.vehicles || []);
			} catch {
				setVehicles([]);
			}
			if (selected) {
				const refreshed = await api.getProforma(selected.publicId);
				setSelected(refreshed);
			}
			setError('');
		} catch (err) { setError(err.message); }
	}, [selected?.publicId]);
	useEffect(() => { load(); }, [load]);
	const openProforma = async (item) => {
		try { setSelected(await api.getProforma(item.publicId)); setError(''); }
		catch (err) { setError(err.message); }
	};
	const addLine = async (event) => {
		event.preventDefault();
		const formElement = event.currentTarget;
		const form = new FormData(event.currentTarget);
			const priceRaw = String(form.get('unitPriceTtcMad') || '').trim().replace(',', '.');
			const vatRaw = String(form.get('vatRate') || '').trim().replace(',', '.');
			if (!/^(?:\d+)(?:\.\d{1,2})?$/.test(priceRaw) || !/^(?:\d+)(?:\.\d{1,2})?$/.test(vatRaw)) { setError('Saisissez un prix TTC et une TVA valides.'); return; }
			const priceTtc = Number(priceRaw);
			const vatRate = Number(vatRaw);
			if (!Number.isFinite(priceTtc) || priceTtc < 0 || !Number.isFinite(vatRate) || vatRate < 0 || vatRate > 100) { setError('Le prix TTC doit être positif et la TVA comprise entre 0 et 100 %.'); return; }
			const unitPriceHtMad = (priceTtc / (1 + vatRate / 100)).toFixed(2);
		setBusy(true);
		setError('');
		try {
			const updated = await api.addProformaLine(selected.publicId, {
				description: form.get('description'), serviceDate: form.get('serviceDate'), vehiclePublicId: form.get('vehiclePublicId') || null,
				quantity: form.get('quantity'), unitPriceHtMad, vatRate, directCostMad: form.get('directCostMad') || '0', prestationStatus: 'planned'
			});
			setSelected(updated);
			setData((current) => ({ ...current, proformas: current.proformas.map((item) => item.publicId === updated.publicId ? { ...item, ...updated } : item) }));
			setShowForm(false);
			formElement.reset();
		} catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const duplicateLine = async (linePublicId) => {
			setBusy(true);
			setError('');
			try {
				const updated = await api.duplicateProformaLine(selected.publicId, linePublicId);
				setSelected(updated);
				setData((current) => ({ ...current, proformas: current.proformas.map((item) => item.publicId === updated.publicId ? { ...item, ...updated } : item) }));
			} catch (err) { setError(err.message); }
			finally { setBusy(false); }
		};
		const updateLine = async (event) => {
			event.preventDefault();
			const form = new FormData(event.currentTarget);
			setBusy(true);
			setError('');
			try {
				const updated = await api.updateProformaLine(selected.publicId, editingLine.publicId, { description: form.get('description'), serviceDate: form.get('serviceDate'), prestationStatus: form.get('prestationStatus') });
				setSelected(updated);
				setEditingLine(null);
				setData((current) => ({ ...current, proformas: current.proformas.map((item) => item.publicId === updated.publicId ? { ...item, ...updated } : item) }));
			} catch (err) { setError(err.message); }
			finally { setBusy(false); }
		};
		const deleteLine = async (line) => {
			if (!window.confirm(`Supprimer la prestation « ${line.description} » ?`)) return;
			setBusy(true);
			setError('');
			try {
				const updated = await api.deleteProformaLine(selected.publicId, line.publicId);
				setSelected(updated);
				setData((current) => ({ ...current, proformas: current.proformas.map((item) => item.publicId === updated.publicId ? { ...item, ...updated } : item) }));
			} catch (err) { setError(err.message); }
			finally { setBusy(false); }
		};
		const markPerformed = async () => {
		setBusy(true);
		setError('');
		try {
			const updated = await api.markProformaPerformed(selected.publicId);
			setSelected(updated);
			setData((current) => ({ ...current, proformas: current.proformas.map((item) => item.publicId === updated.publicId ? { ...item, ...updated } : item) }));
		} catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const createInvoice = async () => {
		setBusy(true);
		setError('');
		try { const invoice = await api.convertProformaToInvoice(selected.publicId); setSelected(null); setError(`Facture créée : ${invoice.invoiceReference}`); await load(); }
		catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const removePrestationProforma = async (publicId) => { const body = confirmDeletion('cette proforma et ses prestations'); if (!body) return; try { setError(''); await api.deleteProforma(publicId, body); setSelected(null); await load(); } catch (err) { setError(err.message); } };
	const removeSelectedPrestations = async () => { const ids = [...selectedIds]; if (!ids.length) return; const body = confirmDeletion(`${ids.length} proforma(s) et leurs prestations`); if (!body) return; try { setError(''); await api.deleteProformas(ids, body); setSelectedIds(new Set()); await load(); } catch (err) { setError(err.message); } };
	return <div className="adm-page">
		<header className="adm-toolbar"><div><h2>Prestations</h2><p className="adm-muted adm-small">Ajouter des prestations à une proforma, puis marquer leur réalisation avant facturation.</p></div><button className="adm-btn" type="button" onClick={load}>Actualiser</button></header>
		{error ? <p className="adm-alert adm-alert-error" role="status">{error}</p> : null}
		{data ? <div className="adm-card adm-table-scroll"><SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}>{canDelete ? <button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={removeSelectedPrestations}>Supprimer la sélection</button> : <span className="adm-muted adm-small">Suppression réservée au propriétaire ou à l’administrateur.</span>}</SelectionToolbar><table className="adm-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={data.proformas.length > 0 && data.proformas.every((item) => selectedIds.has(item.publicId))} onChange={() => setSelectedIds((current) => { const ids = data.proformas.map((item) => item.publicId); const all = ids.every((id) => current.has(id)); const next = new Set(current); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; })} label="Sélectionner toutes les prestations" /></th><th>Proforma</th><th>Client</th><th>État</th><th>Prestations</th><th>Total TTC</th><th>Action</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>{data.proformas.map((item) => <tr key={item.publicId}><td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(item.publicId)} onChange={() => setSelectedIds((current) => { const next = new Set(current); if (next.has(item.publicId)) next.delete(item.publicId); else next.add(item.publicId); return next; })} label={`Sélectionner ${item.proformaNumber || item.publicId}`} /></td><td>{item.proformaNumber || 'Brouillon'}</td><td>{item.customerName}</td><td>{item.status === 'accepted' ? 'Réalisée' : item.status}</td><td>{item.lines?.length ?? 'Ouvrir pour voir'}</td><td>{formatMad(item.totalMad)}</td><td><button className="adm-btn adm-btn-small" type="button" onClick={() => openProforma(item)}>Gérer</button></td><td className="adm-actions-col"><RowActions onEdit={() => openProforma(item)} onDelete={() => removePrestationProforma(item.publicId)} canDelete={canDelete} disabledReason="Suppression réservée au propriétaire ou à l’administrateur" /></td></tr>)}</tbody></table>{!data.proformas.length ? <p className="adm-muted adm-pad">Aucune proforma.</p> : null}</div> : null}
		{selected ? <section className="adm-card"><header className="adm-toolbar"><div><h3>{selected.proformaNumber || 'Proforma brouillon'} · {selected.customerName}</h3><p className="adm-muted adm-small">Total TTC : {formatMad(selected.totalMad)}</p></div><button className="adm-btn adm-btn-small" type="button" onClick={() => setSelected(null)}>Fermer</button></header>
			<div className="adm-table-scroll"><table className="adm-table"><thead><tr><th>Date</th><th>Proforma</th><th>Client</th><th>Désignation / service</th><th>Véhicule</th><th>Quantité</th><th>Prix unitaire TTC</th><th>Montant TTC</th><th>Coût direct</th><th>Marge</th><th>Statut</th><th>Actions</th></tr></thead><tbody>{(selected.lines || []).map((line) => <tr key={line.publicId}><td>{line.serviceDate || '—'}</td><td>{selected.proformaNumber || 'Brouillon'}</td><td>{selected.customerName}</td><td>{line.description}</td><td>{line.vehicleLabelSnapshot || '—'}</td><td>{line.quantity}</td><td>{formatMad(Number(line.unitPriceHtMad) * (1 + Number(line.vatRate) / 100))}</td><td>{formatMad(line.lineTotalMad)}</td><td>{formatMad(line.directCostMad)}</td><td>{formatMad(line.marginMad)}</td><td>{line.prestationStatus === 'completed' ? 'Réalisée' : line.prestationStatus === 'cancelled' ? 'Annulée' : line.prestationStatus === 'confirmed' ? 'Confirmée' : 'À réaliser'}</td><td>{canWrite && ['draft', 'issued'].includes(selected.status) ? <><button className="adm-btn adm-btn-small" type="button" onClick={() => setEditingLine(line)} disabled={busy}>Modifier</button><button className="adm-btn adm-btn-small" type="button" onClick={() => duplicateLine(line.publicId)} disabled={busy}>Dupliquer</button><button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={() => deleteLine(line)} disabled={busy}>Supprimer</button></> : null}</td></tr>)}</tbody></table></div>
				{editingLine ? <form className="adm-form-grid" onSubmit={updateLine}><h4>Modifier la prestation</h4><label className="adm-label">Description<input className="adm-input" name="description" defaultValue={editingLine.description} required maxLength="500" /></label><label className="adm-label">Date de prestation<input className="adm-input" name="serviceDate" type="date" defaultValue={editingLine.serviceDate || ''} required /></label><label className="adm-label">Statut<select className="adm-input" name="prestationStatus" defaultValue={editingLine.prestationStatus || 'planned'}><option value="planned">Prévue</option><option value="confirmed">Confirmée</option><option value="completed">Terminée</option><option value="cancelled">Annulée</option></select></label><button className="adm-btn adm-btn-primary" type="submit" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button><button className="adm-btn" type="button" onClick={() => setEditingLine(null)} disabled={busy}>Annuler</button></form> : null}
			{canWrite && ['draft', 'issued'].includes(selected.status) ? <button className="adm-btn adm-btn-small" type="button" onClick={() => setShowForm((open) => !open)}>{showForm ? 'Fermer' : 'Ajouter une prestation'}</button> : null}
			{showForm ? <form className="adm-form-grid" onSubmit={addLine}><label className="adm-label">Date<input className="adm-input" name="serviceDate" type="date" required /></label><label className="adm-label">Désignation / service<input className="adm-input" name="description" required maxLength="500" /></label><label className="adm-label">Véhicule<select className="adm-input" name="vehiclePublicId"><option value="">Aucun</option>{vehicles.map((vehicle) => <option key={vehicle.publicId} value={vehicle.publicId}>{vehicle.make} · {vehicle.registration}</option>)}</select></label><label className="adm-label">Quantité (jours, trajets)<input className="adm-input" name="quantity" inputMode="decimal" defaultValue="1" required /></label><label className="adm-label">Prix unitaire TTC (MAD)<input className="adm-input" name="unitPriceTtcMad" inputMode="decimal" required /></label><label className="adm-label">TVA (%)<input className="adm-input" name="vatRate" inputMode="decimal" defaultValue="10" required /></label><label className="adm-label">Coûts directs (interne, MAD)<input className="adm-input" name="directCostMad" inputMode="decimal" defaultValue="0" /></label><button className="adm-btn adm-btn-primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Ajouter à la proforma'}</button></form> : null}
			{canWrite && selected.status === 'issued' ? <button className="adm-btn adm-btn-primary" type="button" onClick={markPerformed} disabled={busy}>Prestation réalisée</button> : null}
			{canFinanceWrite && selected.status === 'accepted' ? <button className="adm-btn adm-btn-primary" type="button" onClick={createInvoice} disabled={busy}>Générer la facture</button> : null}
		</section> : null}
	</div>;
}
function BillingPage({ section = 'invoices', canWrite = false, canDelete = false }) {
	const [rules, setRules] = useState(null);
	const [sequences, setSequences] = useState([]);
	const [invoices, setInvoices] = useState(null);
	const [selectedInvoice, setSelectedInvoice] = useState(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const load = useCallback(async () => {
		try {
			const [ruleData, sequenceData, invoiceData] = await Promise.all([api.listTaxRules(), api.listInvoiceSequences(), api.listInvoices()]);
			setRules(ruleData);
			setSequences(sequenceData.sequences || []);
			setInvoices(invoiceData);
			setError('');
		} catch (err) { setError(err.message); }
	}, []);
	useEffect(() => { load(); }, [load]);
	const parseLegalFields = (value) => Object.fromEntries(String(value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
		const separator = line.indexOf(':');
		return separator > 0 ? [line.slice(0, separator).trim(), line.slice(separator + 1).trim()] : [line, line];
	}));
	const submitRule = async (event) => {
		event.preventDefault();
		const formElement = event.currentTarget;
		setBusy(true);
		setError('');
		try {
			const form = new FormData(event.currentTarget);
			await api.createTaxRule({ versionLabel: form.get('versionLabel'), effectiveOn: form.get('effectiveOn'), vatRates: form.get('vatRates'), exemptCases: form.get('exemptCases'), zeroRatedCases: form.get('zeroRatedCases'), legalFields: parseLegalFields(form.get('legalFields')), roundingMode: form.get('roundingMode'), invoiceWording: form.get('invoiceWording'), refundPolicy: form.get('refundPolicy') });
			await load();
			formElement.reset();
		} catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const initializeSequence = async (event) => {
		event.preventDefault();
		const formElement = event.currentTarget;
		setBusy(true);
		setError('');
		try {
			const form = new FormData(event.currentTarget);
			await api.initializeInvoiceSequence({ year: form.get('year'), lastNumber: form.get('lastNumber') });
			await load();
			formElement.reset();
		} catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const openInvoice = async (invoice) => {
		try { setSelectedInvoice(await api.getInvoice(invoice.publicId)); setError(''); }
		catch (err) { setError(err.message); }
	};
			const printInvoice = async (invoice) => {
			const w = window.open('', '_blank');
			try {
				if (!w) throw new Error('Autorisez la fenêtre d’impression.');
				w.opener = null;
				const detail = await api.getInvoice(invoice.publicId);
				const rows = (detail.lines || []).map((line) => `<tr><td>${escapeHtml(line.description)}</td><td>${escapeHtml(line.serviceDate || '—')}</td><td>${escapeHtml(line.quantity)}</td><td>${escapeHtml(line.unitPriceHtMad)} MAD</td><td>${escapeHtml(line.vatRate)}%</td><td>${escapeHtml(line.lineTotalMad)} MAD</td></tr>`).join('');
				const footerDetails = [`<strong>${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.legalName)}</strong>`, `ICE : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.ice)}`, `RC : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.commercialRegister)}`, `Patente / Taxe professionnelle : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.professionalTax)}`, `N° inscription / dossier / code : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.registrationCode)}`, `Tél. : ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.phone)}`, `${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.address)}`].map((value) => `<span>${value}</span>`).join('');
				w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(detail.invoiceReference || 'Facture')}</title><style>*{box-sizing:border-box}body{font:14px Arial,sans-serif;margin:0;color:#1d2733;background:#fff}.sheet{max-width:900px;margin:32px auto;padding:32px 38px;min-height:calc(100vh - 64px);display:flex;flex-direction:column}.brand{position:relative;text-align:center;border-bottom:2px solid #243b53;padding:0 118px 18px}.brand-logo{position:absolute;right:0;top:0;width:92px;height:58px;object-fit:contain}.brand h1{font-size:26px;letter-spacing:1.5px;margin:0;color:#17324d}.brand p{margin:6px 0 0;color:#65758b}.doc-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin:26px 0}.doc-heading h2{margin:0 0 7px;font-size:23px;text-transform:uppercase}.ref{text-align:right;line-height:1.7}.customer{border:1px solid #d5dce3;padding:14px 16px;border-radius:4px;line-height:1.65}.customer h3{font-size:12px;text-transform:uppercase;letter-spacing:.7px;color:#667789;margin:0 0 6px}.customer p{margin:0}table{width:100%;border-collapse:collapse;margin:24px 0}th{background:#edf2f6;color:#23384d;font-size:12px;text-transform:uppercase}td,th{border:1px solid #d5dce3;padding:10px;text-align:left}td:not(:first-child),th:not(:first-child){text-align:right}.totals{width:min(360px,100%);margin:8px 0 0 auto}.totals p{display:flex;justify-content:space-between;margin:9px 0}.totals .grand{border-top:2px solid #243b53;padding-top:12px;font-size:17px;font-weight:700}.footer{margin-top:auto;padding-top:28px}.footer-rule{border-top:1px solid #b8c2cc;margin-bottom:10px}.footer-details{display:flex;justify-content:center;flex-wrap:wrap;gap:5px 16px;text-align:center;color:#4e5e6d;font-size:11px}.wording{text-align:center;color:#596a7b;font-size:11px;margin:8px 0 0}.actions{text-align:center;margin:24px 0 0}.actions button{background:#17324d;color:white;border:0;border-radius:4px;padding:11px 20px;font-size:14px;cursor:pointer}@page{size:A4;margin:14mm}@media print{body{margin:0}.sheet{max-width:none;min-height:calc(297mm - 28mm);margin:0;padding:0}.actions{display:none!important}tr{break-inside:avoid}thead{display:table-header-group}.footer{break-inside:avoid}}</style></head><body><main class="sheet"><header class="brand"><img class="brand-logo" src="${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.logoUrl)}" alt="${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.legalName)}"><h1>${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.legalName)}</h1><p>Voyages · Transferts · Expériences au Maroc</p></header><section class="doc-heading"><div><h2>Facture</h2></div><div class="ref"><strong>Référence :</strong> ${escapeHtml(detail.invoiceReference)}<br><strong>Date :</strong> ${escapeHtml(formatDate(detail.issuedAt || detail.createdAt))}<br><strong>Lieu d’émission :</strong> ${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.cityOfIssue)}<br><strong>Devise :</strong> MAD</div></section><section class="customer"><h3>Facturé à</h3><strong>${escapeHtml(detail.customerName)}</strong><p>${escapeHtml([detail.customerAddress, detail.customerCity].filter(Boolean).join(' · '))}</p><p>${detail.customerIce ? `ICE : ${escapeHtml(detail.customerIce)}` : ''}${detail.customerPhone ? ` · Tél. : ${escapeHtml(detail.customerPhone)}` : ''}${detail.customerEmail ? ` · ${escapeHtml(detail.customerEmail)}` : ''}</p></section><table><thead><tr><th>Désignation</th><th>Date</th><th>Qté</th><th>Prix unitaire HT</th><th>TVA</th><th>Total TTC</th></tr></thead><tbody>${rows}</tbody></table><section class="totals"><p><span>Total HT</span><strong>${escapeHtml(detail.subtotalMad)} MAD</strong></p><p><span>TVA</span><strong>${escapeHtml(detail.taxTotalMad)} MAD</strong></p><p class="grand"><span>Total TTC</span><strong>${escapeHtml(detail.totalMad)} MAD</strong></p></section><footer class="footer"><div class="footer-rule"></div><div class="footer-details">${footerDetails}</div><p class="wording">${escapeHtml(BUSINESS_DOCUMENT_SETTINGS.invoiceFooter)}</p></footer><div class="actions"><button id="print-button" type="button">Imprimer / Enregistrer en PDF</button></div></main></body></html>`);
				w.document.close();
				w.document.getElementById('print-button').addEventListener('click', () => w.print());
			} catch (err) { w?.close(); setError(err.message); }
		};
		const changeInvoiceStatus = async (invoice, status) => {
		setBusy(true);
		setError('');
		try { setSelectedInvoice(await api.updateInvoiceStatus(invoice.publicId, status)); await load(); }
		catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const recordPayment = async (invoice, event) => {
		event.preventDefault();
		const formElement = event.currentTarget;
		setBusy(true);
		setError('');
		try {
			const form = new FormData(event.currentTarget);
			await api.addPayment(invoice.publicId, { entryType: form.get('entryType'), amountMad: form.get('amountMad'), paidOn: form.get('paidOn'), paymentMethod: form.get('paymentMethod'), reference: form.get('reference') || null, note: form.get('note') || null });
			await load();
			if (selectedInvoice?.publicId === invoice.publicId) setSelectedInvoice(await api.getInvoice(invoice.publicId));
			formElement.reset();
		} catch (err) { setError(err.message); }
		finally { setBusy(false); }
	};
	const toggleInvoice = (publicId) => setSelectedIds((current) => { const next = new Set(current); if (next.has(publicId)) next.delete(publicId); else next.add(publicId); return next; });
	const removeInvoice = async (publicId) => { const body = confirmDeletion('cette facture et ses mouvements comptables'); if (!body) return; try { setError(''); await api.deleteInvoice(publicId, body); setSelectedIds((current) => { const next = new Set(current); next.delete(publicId); return next; }); await load(); } catch (err) { setError(err.message); } };
	const removeSelectedInvoices = async () => { const ids = [...selectedIds]; if (!ids.length) return; const body = confirmDeletion(`${ids.length} facture(s) et leurs mouvements comptables`); if (!body) return; try { setError(''); await api.deleteInvoices(ids, body); setSelectedIds(new Set()); await load(); } catch (err) { setError(err.message); } };
		const toggleAllInvoices = () => setSelectedIds((current) => { const ids = invoices?.invoices?.map((invoice) => invoice.publicId) || []; const all = ids.length > 0 && ids.every((id) => current.has(id)); const next = new Set(current); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; });
		const active = rules?.taxRules?.find((rule) => rule.isActive) || null;
		const paymentRows = useMemo(() => {
			let remaining = selectedInvoice ? madToCents(selectedInvoice.totalMad) : 0n;
			return (selectedInvoice?.payments || []).map((payment) => {
				const amount = madToCents(payment.amountMad);
				remaining += payment.entryType === 'refund' ? amount : -amount;
				return { ...payment, remainingMad: centsToMad(remaining) };
			});
		}, [selectedInvoice]);
	return <div className="adm-page">
		<header className="adm-toolbar"><div><h2>{section === 'rules' ? 'Règles fiscales' : 'Factures'}</h2><p className="adm-muted adm-small">{section === 'rules' ? 'TVA et numérotation des factures' : 'Factures et paiements'}</p></div><button className="adm-btn" type="button" onClick={load}>Actualiser</button></header>
		{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}
		{section === 'rules' ? <>
		<section className="adm-card"><h3>Règle fiscale active</h3><p className="adm-muted">Saisissez uniquement les valeurs confirmées par le comptable. Aucune valeur par défaut ne sera considérée comme validée.</p>{active ? <dl className="adm-lead-meta"><dt>Version</dt><dd>{active.versionLabel} · effective le {active.effectiveOn}</dd><dt>Taux TVA</dt><dd>{active.vatRates.join(', ')} %</dd><dt>Arrondi</dt><dd>{active.roundingMode}</dd><dt>Remboursement</dt><dd>{active.refundPolicy}</dd></dl> : <p className="adm-alert adm-alert-warning">Aucune règle fiscale active. L’émission de factures reste bloquée.</p>}</section>
		{canWrite ? <form className="adm-card adm-form-grid" onSubmit={submitRule}><h3>Nouvelle version fiscale</h3><label className="adm-label">Libellé de version<input className="adm-input" name="versionLabel" required maxLength="80" placeholder="Ex. validation comptable 2026" /></label><label className="adm-label">Date d’effet<input className="adm-input" name="effectiveOn" type="date" required /></label><label className="adm-label">Taux TVA (%)<input className="adm-input" name="vatRates" required placeholder="Ex. 0, 5.5, 20" /></label><label className="adm-label">Cas exonérés<textarea className="adm-input" name="exemptCases" required rows="3" /></label><label className="adm-label">Cas à taux zéro<textarea className="adm-input" name="zeroRatedCases" required rows="3" /></label><label className="adm-label">Champs légaux (un par ligne, libellé: valeur)<textarea className="adm-input" name="legalFields" required rows="4" placeholder="ICE: ..." /></label><label className="adm-label">Règle d’arrondi<select className="adm-input" name="roundingMode" defaultValue=""><option value="" disabled>Choisir selon le comptable</option><option value="half_up">Demi-cent supérieur</option><option value="half_even">Demi-cent pair</option><option value="down">Troncature</option></select></label><label className="adm-label">Texte obligatoire<textarea className="adm-input" name="invoiceWording" required rows="3" /></label><label className="adm-label">Remboursements<select className="adm-input" name="refundPolicy" defaultValue=""><option value="" disabled>Choisir selon le comptable</option><option value="credit_note_required">Avoir obligatoire</option><option value="refund_record_only">Enregistrement de remboursement</option><option value="accountant_review">Validation comptable</option></select></label><button className="adm-btn adm-btn-primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Activer cette version'}</button></form> : null}
		{canWrite ? <form className="adm-card adm-form-grid" onSubmit={initializeSequence}><h3>Initialiser une séquence de factures</h3><p className="adm-muted">Cette action est irréversible pour l’année choisie. Vérifiez le dernier numéro avant de saisir 71 pour 2026.</p><label className="adm-label">Année<input className="adm-input" name="year" type="number" min="2000" max="2200" required /></label><label className="adm-label">Dernier numéro confirmé<input className="adm-input" name="lastNumber" type="number" min="0" required /></label><button className="adm-btn adm-btn-primary" disabled={busy}>Initialiser</button></form> : null}
		{sequences.length ? <section className="adm-card"><h3>Séquences initialisées</h3><ul className="adm-maintenance-list">{sequences.map((sequence) => <li key={sequence.year}>{sequence.year} · dernier numéro {sequence.lastNumber}</li>)}</ul></section> : null}
		</> : (
		<section className="adm-card adm-table-scroll"><h3>Factures</h3>{invoices?.invoices?.length ? <><SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}>{canDelete ? <button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={removeSelectedInvoices}>Supprimer la sélection</button> : <span className="adm-muted adm-small">Suppression réservée au propriétaire ou à l’administrateur.</span>}</SelectionToolbar><table className="adm-table adm-invoice-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={invoices.invoices.length > 0 && invoices.invoices.every((invoice) => selectedIds.has(invoice.publicId))} onChange={toggleAllInvoices} label="Sélectionner toutes les factures" /></th><th>Référence</th><th>Statut</th><th>Client</th><th>Total</th><th>Payé</th><th>Remboursé</th><th>Solde</th><th>Ajouter un mouvement</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>{invoices.invoices.map((invoice) => <tr key={invoice.publicId}><td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(invoice.publicId)} onChange={() => toggleInvoice(invoice.publicId)} label={`Sélectionner ${invoice.invoiceReference}`} /></td><td>{invoice.invoiceReference}</td><td>{canWrite ? <select className="adm-input adm-invoice-status" value={invoice.status} disabled={busy} aria-label={`Statut ${invoice.invoiceReference}`} onChange={(event) => changeInvoiceStatus(invoice, event.target.value)}><option value="issued">Émise</option><option value="cancelled">Annulée</option><option value="credited">Avoir</option></select> : invoice.status === 'issued' ? 'Émise' : invoice.status === 'cancelled' ? 'Annulée' : 'Avoir'}</td><td>{invoice.customerName}</td><td>{invoice.totalMad} MAD</td><td>{invoice.totalPaidMad} MAD</td><td>{invoice.totalRefundedMad} MAD</td><td>{invoice.balanceMad} MAD</td><td><div className="adm-invoice-movement-cell">{madToCents(invoice.balanceMad) > 0n ? <p className="adm-invoice-balance">Reste à payer : <strong>{invoice.balanceMad} MAD</strong></p> : <p className="adm-invoice-balance adm-invoice-balance-paid">Solde réglé</p>}{canWrite ? <form className="adm-inline-form" onSubmit={(event) => recordPayment(invoice, event)}><label className="adm-label">Type<select className="adm-input" name="entryType" defaultValue="payment" aria-label={`Type de mouvement ${invoice.invoiceReference}`}><option value="payment">Versement</option><option value="refund">Remboursement</option></select></label><label className="adm-label">Méthode<select className="adm-input" name="paymentMethod" defaultValue="cash" required aria-label={`Méthode de paiement ${invoice.invoiceReference}`}><option value="cash">Espèces</option><option value="cheque">Chèque</option><option value="bank_transfer">Virement bancaire</option><option value="card">Carte bancaire</option><option value="other">Autre</option></select></label><label className="adm-label">Montant (MAD)<input className="adm-input" name="amountMad" inputMode="decimal" placeholder="Montant MAD" required aria-label={`Montant ${invoice.invoiceReference}`} /></label><label className="adm-label">Date<input className="adm-input" name="paidOn" type="date" required aria-label={`Date ${invoice.invoiceReference}`} /></label><label className="adm-label">Référence<input className="adm-input" name="reference" placeholder="Référence" maxLength="160" aria-label={`Référence ${invoice.invoiceReference}`} /></label><label className="adm-label">Note<input className="adm-input" name="note" placeholder="Note" maxLength="1000" aria-label={`Note ${invoice.invoiceReference}`} /></label><button className="adm-btn adm-btn-small adm-invoice-submit" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></form> : <span>Lecture seule</span>}</div></td><td className="adm-actions-col adm-invoice-actions"><button className="adm-btn adm-btn-small" type="button" onClick={() => openInvoice(invoice)}>Mouvements</button><button className="adm-btn adm-btn-small" type="button" onClick={() => printInvoice(invoice)}>Imprimer / PDF</button><RowActions onEdit={() => {}} onDelete={() => removeInvoice(invoice.publicId)} canEdit={false} canDelete={canDelete} disabledReason="Suppression réservée au propriétaire ou à l’administrateur" /></td></tr>)}</tbody></table>{selectedInvoice ? <section className="adm-card adm-invoice-detail"><header className="adm-toolbar"><div><h3>Mouvements · facture {selectedInvoice.invoiceReference}</h3><p className="adm-muted adm-small">Total {formatMad(selectedInvoice.totalMad)} · payé {formatMad(selectedInvoice.totalPaidMad)} · solde {formatMad(selectedInvoice.balanceMad)}</p></div><button className="adm-btn adm-btn-small" type="button" onClick={() => setSelectedInvoice(null)}>Fermer</button></header><div className="adm-table-scroll"><table className="adm-table"><thead><tr><th>Date</th><th>Type</th><th>Montant</th><th>Méthode</th><th>Référence</th><th>Note</th><th>Reste après mouvement</th></tr></thead><tbody>{paymentRows.map((payment) => <tr key={payment.publicId}><td>{payment.paidOn}</td><td>{payment.entryType === 'payment' ? 'Versement' : 'Remboursement'}</td><td>{formatMad(payment.amountMad)}</td><td>{payment.paymentMethod}</td><td>{payment.reference || '—'}</td><td>{payment.note || '—'}</td><td><strong className={madToCents(payment.remainingMad) > 0n ? 'adm-invoice-balance-text' : 'adm-invoice-balance-text adm-invoice-balance-paid'}>{payment.remainingMad} MAD</strong></td></tr>)}</tbody></table></div>{!(selectedInvoice.payments || []).length ? <p className="adm-muted adm-pad">Aucun mouvement enregistré.</p> : null}</section> : null}</> : <p className="adm-muted adm-pad">Aucune facture enregistrée.</p>}</section>)}
	</div>;
}

function CustomersPage({ notify, initialPublicId = '', canWrite = false, canDelete = false }) {
	const [data, setData] = useState(null);
	const [selected, setSelected] = useState(null);
	const [search, setSearch] = useState('');
	const [error, setError] = useState('');
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const load = useCallback(async () => {
		try { setData(await api.listCustomers({ search, pageSize: 25 })); setError(''); }
		catch (err) { setError(err.message); }
	}, [search]);
	useEffect(() => { load(); }, [load]);
	useEffect(() => {
		if (initialPublicId) api.getCustomer(initialPublicId).then(setSelected).catch((err) => setError(err.message));
	}, [initialPublicId]);
	const open = async (customer) => {
		try { setSelected(await api.getCustomer(customer.publicId)); }
		catch (err) { setError(err.message); }
	};
	const toggleCustomer = (publicId) => setSelectedIds((current) => { const next = new Set(current); if (next.has(publicId)) next.delete(publicId); else next.add(publicId); return next; });
	const removeCustomer = async (publicId) => { const body = confirmDeletion('ce client, ses proformas, factures et mouvements'); if (!body) return; try { setError(''); await api.deleteCustomer(publicId, body); setSelected(null); setSelectedIds((current) => { const next = new Set(current); next.delete(publicId); return next; }); await load(); } catch (err) { setError(err.message); } };
	const removeSelectedCustomers = async () => { const ids = [...selectedIds]; if (!ids.length) return; const body = confirmDeletion(`${ids.length} client(s), leurs proformas, factures et mouvements`); if (!body) return; try { setError(''); await api.deleteCustomers(ids, body); setSelected(null); setSelectedIds(new Set()); await load(); } catch (err) { setError(err.message); } };
	const toggleAllCustomers = () => setSelectedIds((current) => { const ids = data?.customers?.map((customer) => customer.publicId) || []; const all = ids.length > 0 && ids.every((id) => current.has(id)); const next = new Set(current); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; });
	return <div className="adm-page">
		<header className="adm-toolbar"><div><h2>Clients</h2><p className="adm-muted adm-small">Fiches clients et historique des demandes</p></div><button className="adm-btn" type="button" onClick={load}>Refresh</button></header>
			{canWrite ? <form className="adm-card adm-form-grid" onSubmit={async (event) => { event.preventDefault();
		const formElement = event.currentTarget; const form = new FormData(event.currentTarget); const body = Object.fromEntries(form.entries()); try { const customer = selected ? await api.updateCustomer(selected.customer.publicId, body) : await api.createCustomer(body); setSelected({ customer, leads: selected?.leads || [] }); formElement.reset(); await load(); } catch (err) { setError(err.message); } }}><h3>{selected ? 'Modifier le client' : 'Créer un client'}</h3><label className="adm-label">Nom<input className="adm-input" name="fullName" required defaultValue={selected?.customer.fullName || ''} maxLength="160" /></label><label className="adm-label">E-mail<input className="adm-input" name="email" type="email" defaultValue={selected?.customer.email || ''} /></label><label className="adm-label">Téléphone<input className="adm-input" name="phone" defaultValue={selected?.customer.phone || ''} /></label><label className="adm-label">Ville<input className="adm-input" name="city" defaultValue={selected?.customer.city || ''} /></label><label className="adm-label">Adresse<input className="adm-input" name="address" defaultValue={selected?.customer.address || ''} /></label><label className="adm-label">ICE<input className="adm-input" name="ice" defaultValue={selected?.customer.ice || ''} maxLength="40" /></label><button className="adm-btn adm-btn-primary">{selected ? 'Enregistrer le client' : 'Créer le client'}</button></form> : null}
		<div className="adm-lead-filters"><input className="adm-input" type="search" placeholder="Nom, e-mail, téléphone, ICE…" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
		{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}
		{data ? <div className="adm-card adm-table-scroll"><SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}>{canDelete ? <button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={removeSelectedCustomers}>Supprimer la sélection</button> : <span className="adm-muted adm-small">Suppression réservée au propriétaire ou à l’administrateur.</span>}</SelectionToolbar><table className="adm-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={data.customers.length > 0 && data.customers.every((customer) => selectedIds.has(customer.publicId))} onChange={toggleAllCustomers} label="Sélectionner tous les clients" /></th><th>Nom</th><th>Contact</th><th>Ville</th><th>ICE</th><th>Mis à jour</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>{data.customers.map((customer) => <tr key={customer.publicId} onClick={() => open(customer)}><td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(customer.publicId)} onChange={() => toggleCustomer(customer.publicId)} label={`Sélectionner ${customer.fullName}`} /></td><td><strong>{customer.fullName}</strong></td><td>{customer.email || customer.phone || '—'}</td><td>{customer.city || '—'}</td><td>{customer.ice || '—'}</td><td>{formatDate(customer.updatedAt)}</td><td className="adm-actions-col"><RowActions onEdit={() => open(customer)} onDelete={() => removeCustomer(customer.publicId)} canDelete={canDelete} disabledReason="Suppression réservée au propriétaire ou à l’administrateur" /></td></tr>)}</tbody></table>{data.customers.length === 0 ? <p className="adm-muted adm-pad">No customers match this search.</p> : null}</div> : <p className="adm-muted adm-pad">Loading customers…</p>}
		{selected ? <aside className="adm-card adm-lead-detail"><div className="adm-lead-detail-head"><div><h3>{selected.customer.fullName}</h3><span className="adm-muted adm-small">{selected.customer.publicId}</span></div><button className="adm-btn adm-btn-small" onClick={() => setSelected(null)}>Close</button></div><dl className="adm-lead-meta"><dt>Email</dt><dd>{selected.customer.email || '—'}</dd><dt>Phone</dt><dd>{selected.customer.phone || '—'}</dd><dt>City</dt><dd>{selected.customer.city || '—'}</dd><dt>ICE</dt><dd>{selected.customer.ice || '—'}</dd><dt>Notes</dt><dd>{selected.customer.notes || '—'}</dd></dl><h4>Lead history</h4>{selected.leads.length ? <div className="adm-lead-events">{selected.leads.map((lead) => <div key={lead.publicId}><strong>{lead.source} · {lead.status}</strong><small>{formatDate(lead.createdAt)} · {lead.requestedDates || 'No dates'}</small></div>)}</div> : <p className="adm-muted">No lead history.</p>}</aside> : null}
	</div>;
}

function AuditPage() {
	const [data, setData] = useState(null);
	const [error, setError] = useState('');
	const load = useCallback(async () => { try { setData(await api.listAudit({ page: 1, pageSize: 50 })); setError(''); } catch (err) { setError(err.message); } }, []);
	useEffect(() => { load(); }, [load]);
	return <div className="adm-page"><header className="adm-toolbar"><div><h2>Journal</h2><p className="adm-muted adm-small">Operational changes recorded by the platform</p></div><button className="adm-btn" type="button" onClick={load}>Refresh</button></header>{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}{data ? <div className="adm-card adm-table-scroll"><table className="adm-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label="Sélection du journal indisponible" disabled /></th><th>Date</th><th>Auteur</th><th>Action</th><th>Élément</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>{data.events.map((event) => <tr key={event.id}><td className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label={`Sélectionner l’événement ${event.action}`} disabled /></td><td>{formatDate(event.createdAt)}</td><td>{event.actorUsername || 'system'}</td><td>{event.action}</td><td>{event.entityType}{event.entityId ? ` · ${event.entityId}` : ''}</td><td className="adm-actions-col"><RowActions onEdit={() => {}} onDelete={() => {}} canEdit={false} canDelete={false} disabledReason="Le journal est immuable pour préserver la traçabilité" /></td></tr>)}</tbody></table>{data.events.length === 0 ? <p className="adm-muted adm-pad">No audit events yet.</p> : null}</div> : <p className="adm-muted adm-pad">Loading audit history…</p>}</div>;
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function LoginScreen({ onLoggedIn, disabledMessage }) {
	const [username, setUsername] = useState('admin');
	const [password, setPassword] = useState('');
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);

	const submit = async (event) => {
		event.preventDefault();
		setBusy(true);
		setError('');
		try {
			const session = await api.login(username, password);
			onLoggedIn(session);
		} catch (err) {
			setError(err.message);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="adm-login">
			<form className="adm-login-card" onSubmit={submit}>
				<h1>
					Yassine <span>Travel</span>
				</h1>
				<p className="adm-muted">Website administration</p>
				{disabledMessage ? <p className="adm-alert adm-alert-error">{disabledMessage}</p> : null}
				<label className="adm-label" htmlFor="adm-user">
					Username
				</label>
				<input id="adm-user" className="adm-input" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
				<label className="adm-label" htmlFor="adm-pass">
					Password
				</label>
				<input
					id="adm-pass"
					className="adm-input"
					type="password"
					autoComplete="current-password"
					value={password}
					onChange={(event) => setPassword(event.target.value)}
					autoFocus
				/>
				{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}
				<button type="submit" className="adm-btn adm-btn-primary adm-btn-block" disabled={busy || !password}>
					{busy ? 'Signing in...' : 'Sign in'}
				</button>
			</form>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Content editor page
// ---------------------------------------------------------------------------

function ContentPage({ contentKey, routes, onSaved, setDirty, notify }) {
	const { item, lang } = findCatalogItem(contentKey);
	const [state, setState] = useState({ loading: true });
	const [draft, setDraft] = useState(null);
	const [original, setOriginal] = useState('');
	const [mode, setMode] = useState('form');
	const [jsonText, setJsonText] = useState('');
	const [jsonError, setJsonError] = useState('');
	const [counterpartDraft, setCounterpartDraft] = useState(null);
	const [translationStatus, setTranslationStatus] = useState(null);
	const [filter, setFilter] = useState('');
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState(null);

	const load = useCallback(async () => {
		setState({ loading: true });
		setSaveError(null);
		try {
			const data = await api.getContent(contentKey);
			setDraft(data.value);
			setOriginal(JSON.stringify(data.value));
			setState({ loading: false, overridden: data.overridden, updatedAt: data.updatedAt });
		} catch (err) {
			setState({ loading: false, error: err.message });
		}
	}, [contentKey]);

	useEffect(() => {
		load();
	}, [load]);

	useEffect(() => {
		if (!/^blog\.(?:en|fr)$/.test(contentKey)) {
			setCounterpartDraft(null);
			setTranslationStatus(null);
			return undefined;
		}
		const counterpartKey = contentKey === 'blog.en' ? 'blog.fr' : 'blog.en';
		let active = true;
		api
			.getContent(counterpartKey)
			.then((data) => {
				if (active) setCounterpartDraft(data.value);
			})
			.catch(() => {
				if (active) setCounterpartDraft(null);
			});
		return () => {
			active = false;
		};
	}, [contentKey]);

	useEffect(() => {
		setTranslationStatus(blogTranslationStatus(draft, counterpartDraft));
	}, [draft, counterpartDraft]);

	const dirty = draft !== null && JSON.stringify(draft) !== original;
	useEffect(() => {
		setDirty(dirty);
	}, [dirty, setDirty]);

	const previewLang = lang || 'en';
	const previewFor = useMemo(() => {
		if (!item.preview || !routes?.[previewLang]?.[item.preview]) return null;
		const pattern = routes[previewLang][item.preview];
		return (entity) => (entity?.slug ? `/${previewLang}${pattern.replace(':slug', entity.slug)}` : null);
	}, [item.preview, routes, previewLang]);

	const switchMode = (next) => {
		if (next === 'json') {
			setJsonText(JSON.stringify(draft, null, 2));
			setJsonError('');
		} else if (mode === 'json') {
			try {
				setDraft(JSON.parse(jsonText));
			} catch (err) {
				setJsonError(`Invalid JSON: ${err.message}`);
				return;
			}
		}
		setMode(next);
	};

	const save = async () => {
		let value = draft;
		if (mode === 'json') {
			try {
				value = JSON.parse(jsonText);
				setDraft(value);
			} catch (err) {
				setJsonError(`Invalid JSON: ${err.message}`);
				return;
			}
		}
		setSaving(true);
		setSaveError(null);
		try {
			const result = await api.saveContent(contentKey, value);
			const saved = result.sanitized ? result.value : value;
			if (result.sanitized) {
				setDraft(saved);
				setJsonText(JSON.stringify(saved, null, 2));
			}
			setOriginal(JSON.stringify(saved));
			setState((prev) => ({ ...prev, overridden: true, updatedAt: result.updatedAt }));
			notify(
				`Saved and published. ${result.checkedPages} pages were checked and render correctly.` +
					(result.sanitized ? ' Some custom HTML was cleaned up (scripts, event handlers or unsupported embeds were removed).' : '')
			);
			onSaved();
		} catch (err) {
			setSaveError(err);
		} finally {
			setSaving(false);
		}
	};

	const reset = async () => {
		if (!window.confirm('Restore the original built-in content for this section? Your edits here will be removed (a backup is kept).')) return;
		setSaving(true);
		try {
			await api.resetContent(contentKey);
			notify('Restored to the original content.');
			onSaved();
			await load();
		} catch (err) {
			setSaveError(err);
		} finally {
			setSaving(false);
		}
	};

	const discard = () => {
		if (!window.confirm('Discard your unsaved changes?')) return;
		setDraft(JSON.parse(original));
		setJsonText(JSON.stringify(JSON.parse(original), null, 2));
		setSaveError(null);
	};

	if (state.loading) return <p className="adm-muted adm-pad">Loading...</p>;
	if (state.error) return <p className="adm-alert adm-alert-error">{state.error}</p>;

	const entityLabel = item.entityLabel || item.label.toLowerCase().replace(/s$/, '');

	return (
		<div className="adm-page">
			<header className="adm-toolbar">
				<div>
					<h2>
						{item.label} {lang ? <span className="adm-lang">{lang.toUpperCase()}</span> : null}
					</h2>
					<p className="adm-muted adm-small">
						{state.overridden ? `Edited ${formatDate(state.updatedAt)}` : 'Original content (never edited)'}
						{dirty ? <strong className="adm-unsaved"> - unsaved changes</strong> : null}
					</p>
				</div>
				<div className="adm-row adm-wrap">
					<input className="adm-input adm-filter" type="search" placeholder="Chercher un champ…" value={filter} onChange={(event) => setFilter(event.target.value)} disabled={mode === 'json'} />
					<div className="adm-segmented">
						<button type="button" className={mode === 'form' ? 'is-active' : ''} onClick={() => switchMode('form')}>
							Form
						</button>
						<button type="button" className={mode === 'json' ? 'is-active' : ''} onClick={() => switchMode('json')}>
							JSON
						</button>
					</div>
					{lang ? (
						<a className="adm-btn adm-btn-ghost" href={`/${lang}`} target="_blank" rel="noreferrer">
							View site
						</a>
					) : null}
					{state.overridden ? (
						<button type="button" className="adm-btn adm-btn-ghost" onClick={reset} disabled={saving}>
							Reset to original
						</button>
					) : null}
					{dirty ? (
						<button type="button" className="adm-btn" onClick={discard} disabled={saving}>
							Discard
						</button>
					) : null}
					<button type="button" className="adm-btn adm-btn-primary" onClick={save} disabled={saving || (!dirty && mode !== 'json')}>
						{saving ? 'Vérification…' : 'Enregistrer et publier'}
					</button>
				</div>
			</header>

			{item.help ? <p className="adm-help">{item.help}</p> : null}

			{translationStatus ? (
				<div className={`adm-alert ${translationStatus.missingInCounterpart.length || translationStatus.missingInCurrent.length ? 'adm-alert-warning' : 'adm-alert-success'}`}>
					<strong>Translation pairing:</strong>{' '}
					{translationStatus.missingInCounterpart.length || translationStatus.missingInCurrent.length
						? `${translationStatus.missingInCounterpart.length} article(s) in this language are not in the other language, and ${translationStatus.missingInCurrent.length} article(s) exist only in the other language.`
						: `All ${translationStatus.currentCount} article IDs are paired in both languages.`}
					{translationStatus.missingInCounterpart.length ? <span> Missing there: {translationStatus.missingInCounterpart.join(', ')}.</span> : null}
					{translationStatus.missingInCurrent.length ? <span> Missing here: {translationStatus.missingInCurrent.join(', ')}.</span> : null}
				</div>
			) : null}

			{saveError ? (
				<div className="adm-alert adm-alert-error">
					<strong>{saveError.message}</strong>
					{saveError.details?.length ? (
						<ul>
							{saveError.details.map((detail) => (
								<li key={detail}>{detail}</li>
							))}
						</ul>
					) : null}
				</div>
			) : null}

			{mode === 'json' ? (
				<div className="adm-json">
					{jsonError ? <p className="adm-alert adm-alert-error">{jsonError}</p> : null}
					<textarea className="adm-input adm-code" spellCheck={false} value={jsonText} onChange={(event) => setJsonText(event.target.value)} />
				</div>
			) : (
				<EditorFilter filter={filter} hints={typeof item.fields === 'function' ? item.fields(lang) : item.fields}>
					<DatasetEditor
						value={draft}
						onChange={setDraft}
						previewFor={previewFor}
						entityLabel={entityLabel}
						newItem={item.newItem}
						itemTypes={item.itemTypes}
						itemTitle={item.itemTitle}
					/>
				</EditorFilter>
			)}
		</div>
	);
}

// Narrows the shared editor context to the page's current search text and the
// dataset's field hints (labels, help, optional fields - see catalog.js).
function EditorFilter({ filter, hints = null, children }) {
	const parent = React.useContext(EditorContext);
	const value = useMemo(() => ({ ...parent, filter: filter.trim().toLowerCase(), hints }), [parent, filter, hints]);
	return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

// ---------------------------------------------------------------------------
// Médiathèque
// ---------------------------------------------------------------------------

function MediaPage({ notify }) {
	const [files, setFiles] = useState(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const input = useRef(null);

	const load = useCallback(() => {
		api
			.listMedia()
			.then((data) => setFiles(data.files))
			.catch((err) => setError(err.message));
	}, []);
	useEffect(load, [load]);

	const upload = async (event) => {
		const selected = [...(event.target.files || [])];
		event.target.value = '';
		setBusy(true);
		setError('');
		try {
			for (const file of selected) await api.uploadMedia(file);
			notify(`${selected.length} image(s) uploaded.`);
			load();
		} catch (err) {
			setError(err.message);
		} finally {
			setBusy(false);
		}
	};

	const remove = async (name) => {
		if (!window.confirm(`Delete ${name}?`)) return;
		try {
			await api.deleteMedia(name);
			load();
		} catch (err) {
			setError(err.message);
		}
	};

	const copy = async (url) => {
		try {
			await navigator.clipboard.writeText(url);
			notify('Image address copied.');
		} catch {
			window.prompt('Copy this address:', url);
		}
	};

	return (
		<div className="adm-page">
			<header className="adm-toolbar">
				<div>
					<h2>Médiathèque</h2>
					<p className="adm-muted adm-small">Upload photos here, then pick them from any image field (JPEG, PNG, WebP, AVIF or GIF, max 10 MB). Prefer WebP under 300 KB for fast pages.</p>
				</div>
				<div className="adm-row">
					<button type="button" className="adm-btn adm-btn-primary" disabled={busy} onClick={() => input.current?.click()}>
						{busy ? 'Uploading...' : 'Upload images'}
					</button>
					<input ref={input} type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/avif" multiple hidden onChange={upload} />
				</div>
			</header>
			{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}
			{files === null ? <p className="adm-muted">Loading...</p> : null}
			{files && files.length === 0 ? <p className="adm-muted">No uploaded images yet.</p> : null}
			<div className="adm-media-grid">
				{(files || []).map((file) => (
					<figure key={file.name}>
						<img src={file.url} alt="" loading="lazy" />
						<figcaption>
							<span className="adm-ellipsis" title={file.name}>
								{file.name}
							</span>
							<span className="adm-muted adm-small">{formatSize(file.size)}</span>
							<div className="adm-row">
								<button type="button" className="adm-btn adm-btn-small" onClick={() => copy(file.url)}>
									Copy URL
								</button>
								<button type="button" className="adm-btn adm-btn-small adm-btn-danger" onClick={() => remove(file.name)}>
									Delete
								</button>
							</div>
						</figcaption>
					</figure>
				))}
			</div>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Backups / import / export
// ---------------------------------------------------------------------------

function BackupsPage({ notify, onChanged }) {
	const [backups, setBackups] = useState(null);
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);
	const input = useRef(null);

	const load = useCallback(() => {
		api
			.listBackups()
			.then((data) => setBackups(data.backups))
			.catch((err) => setError(err));
	}, []);
	useEffect(load, [load]);

	const restore = async (name) => {
		if (!window.confirm(`Restore all website content to the backup "${name}"? The current content is backed up first.`)) return;
		setBusy(true);
		setError(null);
		try {
			await api.restoreBackup(name);
			notify('Backup restored.');
			onChanged();
			load();
		} catch (err) {
			setError(err);
		} finally {
			setBusy(false);
		}
	};

	const importFile = async (event) => {
		const file = event.target.files?.[0];
		event.target.value = '';
		if (!file) return;
		if (!window.confirm('Replace ALL edited website content with this file? The current content is backed up first.')) return;
		setBusy(true);
		setError(null);
		try {
			const data = JSON.parse(await file.text());
			await api.importContent(data);
			notify('Content imported.');
			onChanged();
			load();
		} catch (err) {
			setError(err);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="adm-page">
			<header className="adm-toolbar">
				<div>
					<h2>Sauvegardes</h2>
					<p className="adm-muted adm-small">A backup is created automatically before every change (the last 30 are kept).</p>
				</div>
				<div className="adm-row">
					<a className="adm-btn" href={api.exportUrl}>
						Download all edits (JSON)
					</a>
					<button type="button" className="adm-btn" disabled={busy} onClick={() => input.current?.click()}>
						Import file...
					</button>
					<input ref={input} type="file" accept="application/json,.json" hidden onChange={importFile} />
				</div>
			</header>
			{error ? (
				<div className="adm-alert adm-alert-error">
					<strong>{error.message}</strong>
					{error.details?.length ? (
						<ul>
							{error.details.map((detail) => (
								<li key={detail}>{detail}</li>
							))}
						</ul>
					) : null}
				</div>
			) : null}
			{backups === null ? <p className="adm-muted">Loading...</p> : null}
			{backups && backups.length === 0 ? <p className="adm-muted">No backups yet - one is created at the first change after the first save.</p> : null}
			{backups && backups.length ? (
				<table className="adm-table">
					<thead>
						<tr>
							<th className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label="Sélection des sauvegardes indisponible" disabled /></th><th>Backup</th>
							<th>Date</th>
							<th>Size</th>
							<th>Restore</th><th className="adm-actions-col">Actions</th>
						</tr>
					</thead>
					<tbody>
						{backups.map((backup) => (
							<tr key={backup.name}>
								<td className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label={`Sélectionner la sauvegarde ${backup.name}`} disabled /></td><td className="adm-mono">{backup.name}</td>
								<td>{formatDate(backup.createdAt)}</td>
								<td>{formatSize(backup.size)}</td>
								<td>
									<button type="button" className="adm-btn adm-btn-small" disabled={busy} onClick={() => restore(backup.name)}>
										Restore
									</button>
								</td>
								<td className="adm-actions-col"><RowActions onEdit={() => {}} onDelete={() => {}} canEdit={false} canDelete={false} disabledReason="Les sauvegardes sont gérées par la politique de rétention" /></td>
							</tr>
						))}
					</tbody>
				</table>
			) : null}
		</div>
	);
}

// ---------------------------------------------------------------------------
// Aujourd’hui
// ---------------------------------------------------------------------------

function Dashboard({ sections, onOpen }) {
	const all = sections.flatMap((section) => section.items.flatMap((item) => item.variants.map((variant) => ({ ...variant, label: item.label }))));
	const edited = all.filter((entry) => entry.overridden).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

	return (
		<div className="adm-page">
			<header className="adm-toolbar">
				<div>
					<h2>Aujourd’hui</h2>
					<p className="adm-muted adm-small">Pick any section on the left to edit it. Every save is checked against all pages of the site in both languages before it goes live.</p>
				</div>
				<a className="adm-btn adm-btn-ghost" href="/en" target="_blank" rel="noreferrer">
					Open website
				</a>
			</header>

			<div className="adm-cards">
				{sections.map((section) => (
					<div className="adm-card" key={section.id}>
						<h3>{section.title}</h3>
						<ul>
							{section.items.map((item) => (
								<li key={item.key}>
									<span>{item.label}</span>
									<span className="adm-row">
										{item.variants.map((variant) => (
											<button type="button" key={variant.key} className={`adm-chip${variant.overridden ? ' is-edited' : ''}`} onClick={() => onOpen(variant.key)}>
												{variant.lang ? variant.lang.toUpperCase() : 'Edit'}
											</button>
										))}
									</span>
								</li>
							))}
						</ul>
					</div>
				))}
			</div>

			<h3 className="adm-section-title">Recently edited</h3>
		{edited.length === 0 ? (
			<p className="adm-muted">Nothing has been edited yet - the website shows its original content.</p>
		) : (
			<table className="adm-table">
				<thead><tr><th className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label="Sélection du contenu indisponible" disabled /></th><th>Page</th><th>Updated</th><th className="adm-actions-col">Actions</th></tr></thead>
				<tbody>
					{edited.map((entry) => (
						<tr key={entry.key}>
							<td className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label={'Sélectionner ' + entry.label} disabled /></td>
							<td><button type="button" className="adm-link" onClick={() => onOpen(entry.key)}>{entry.label} {entry.lang ? '(' + entry.lang.toUpperCase() + ')' : ''}</button></td>
							<td>{formatDate(entry.updatedAt)}</td>
							<td className="adm-actions-col"><RowActions onEdit={() => onOpen(entry.key)} onDelete={() => {}} canDelete={false} disabledReason="Le contenu est géré depuis son éditeur et ses sauvegardes" /></td>
						</tr>
					))}
				</tbody>
			</table>
		)}
		</div>
	);
}

// ---------------------------------------------------------------------------
// Push to repo
// ---------------------------------------------------------------------------

function plural(count, word) {
	return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function PushToRepo({ notify, refreshKey }) {
	const [status, setStatus] = useState(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(() => {
		api
			.gitStatus()
			.then(setStatus)
			.catch((err) => setStatus({ available: false, reason: err.message }));
	}, []);
	useEffect(() => {
		load();
	}, [load, refreshKey]);

	const push = async () => {
		const message = window.prompt(
			`Commit the saved website edits and push the "${status.branch}" branch to ${status.remote}?\n\nCommit message (optional):`,
			''
		);
		if (message === null) return;
		setBusy(true);
		try {
			const result = await api.gitPush(message);
			notify(result.nothingToPush ? 'Nothing to push: the repository is already up to date.' : `Pushed to ${result.remote}/${result.branch}${result.commit ? ` (${result.commit})` : ''}.`);
		} catch (err) {
			notify(err.message);
		} finally {
			setBusy(false);
			load();
		}
	};

	let summary = 'Checking git...';
	if (status && !status.available) summary = status.reason;
	else if (status) {
		const parts = [];
		if (status.changes) parts.push(`${plural(status.changes, 'file')} to commit`);
		if (status.ahead) parts.push(`${plural(status.ahead, 'commit')} to push`);
		if (status.ahead === null) parts.push('branch not on remote yet');
		summary = `${status.branch}: ${parts.length ? parts.join(', ') : 'up to date'}`;
	}

	return (
		<div className="adm-push">
			<button type="button" className="adm-btn adm-btn-small adm-btn-primary adm-btn-block" disabled={busy || !status?.available} onClick={push}>
				{busy ? 'Pushing...' : 'Push to repo'}
			</button>
			<span className="adm-muted adm-small">{summary}</span>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

export function AdminApp() {
	const [session, setSession] = useState({ checking: true });
	const [index, setIndex] = useState(null);
	const [view, setView] = useState({ type: 'dashboard' });
	const [toast, setToast] = useState('');
	const [picker, setPicker] = useState(null);
	const [mobileNavOpen, setMobileNavOpen] = useState(false);
	const dirtyRef = useRef(false);
	useResponsiveTables();
	const toastTimer = useRef(null);

	const notify = useCallback((message) => {
		setToast(message);
		clearTimeout(toastTimer.current);
		toastTimer.current = setTimeout(() => setToast(''), 5000);
	}, []);

	const setDirty = useCallback((value) => {
		dirtyRef.current = value;
	}, []);

	useEffect(() => {
		api
			.session()
			.then((data) => setSession({ authenticated: data.authenticated, user: data.user, role: data.role, permissions: data.permissions || [] }))
			.catch((err) => setSession({ authenticated: false, disabled: err.status === 503 ? err.message : '' }));
	}, []);

	const loadIndex = useCallback(() => {
		if (!permissionAllowed(session, 'admin.tools')) {
			setIndex({ keys: [], images: {}, languages: [], routes: {} });
			return;
		}
		api
			.listContent()
			.then(setIndex)
			.catch((err) => {
				if (err.status === 401) setSession({ authenticated: false });
				else notify(err.message);
			});
	}, [notify, session.permissions]);

	useEffect(() => {
		if (session.authenticated) loadIndex();
	}, [session.authenticated, loadIndex]);

	useEffect(() => {
		const beforeUnload = (event) => {
			if (!dirtyRef.current) return;
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener('beforeunload', beforeUnload);
		return () => window.removeEventListener('beforeunload', beforeUnload);
	}, []);

	useEffect(() => {
		const closeOnEscape = (event) => {
			if (event.key === 'Escape') setMobileNavOpen(false);
		};
		window.addEventListener('keydown', closeOnEscape);
		return () => window.removeEventListener('keydown', closeOnEscape);
	}, []);

	const navigate = (next) => {
		if (dirtyRef.current && !window.confirm('You have unsaved changes. Leave this page and lose them?')) return;
		dirtyRef.current = false;
		setView(next);
		setMobileNavOpen(false);
		window.scrollTo(0, 0);
	};

	const logout = async () => {
		if (dirtyRef.current && !window.confirm('You have unsaved changes. Sign out anyway?')) return;
		await api.logout().catch(() => {});
		dirtyRef.current = false;
		setSession({ authenticated: false });
		setIndex(null);
	};

	const editorContext = useMemo(
		() => ({
			images: index?.images || {},
			filter: '',
			openPicker: (current, onSelect) => setPicker({ current, onSelect }),
		}),
		[index?.images]
	);

	const sections = useMemo(() => (index ? buildNavigation(index.keys, index.languages) : []), [index]);

	if (session.checking) return <p className="adm-muted adm-pad">Loading...</p>;
	if (!session.authenticated) {
		return <LoginScreen disabledMessage={session.disabled} onLoggedIn={(data) => setSession({ authenticated: true, user: data.user, role: data.role, permissions: data.permissions || [] })} />;
	}

	return (
		<EditorContext.Provider value={editorContext}>
			<div className="adm-shell">
				<button className={`adm-mobile-backdrop${mobileNavOpen ? ' is-visible' : ''}`} type="button" aria-label="Fermer le menu" onClick={() => setMobileNavOpen(false)} />
				<aside className={`adm-sidebar${mobileNavOpen ? ' is-mobile-open' : ''}`} id="admin-navigation">
					<div className="adm-brand-row">
						<div className="adm-brand">
							Yassine <span>Travel</span>
							<small>Admin</small>
						</div>
						<button className="adm-mobile-close" type="button" aria-label="Fermer le menu" onClick={() => setMobileNavOpen(false)}>×</button>
					</div>
						<nav aria-label="Navigation principale">
						{[
							['Commercial', [['dashboard', 'Aujourd’hui', LayoutDashboard], ['leads', 'Demandes', Inbox, 'leads.read'], ['customers', 'Clients', Users, 'customers.read'], ['proformas', 'Proformas et prestations', FileText, 'quotes.read'], ['billing', 'Factures', Receipt, 'finance.read']]],
							['Exploitation', [['calendar', 'Planning', Calendar, 'calendar.read'], ['fleet', 'Véhicules', Car, 'fleet.read']]],
							['Site web', [['pages', 'Contenu du site', Globe, 'admin.tools'], ['media', 'Médiathèque', Image, 'admin.tools']]],
							['Réglages', [['settings', 'Paramètres', Settings, 'admin.tools'], ['tax', 'Règles fiscales', Briefcase, 'finance.read'], ['audit', 'Journal', ScrollText, 'reports.read'], ['backups', 'Sauvegardes', Archive, 'admin.tools']]],
						].map(([title, entries]) => {
							const allowed = entries.filter((entry) => !entry[3] || permissionAllowed(session, entry[3]));
							if (!allowed.length) return null;
							const inSettings = view.type === 'content' && sections.find((s) => s.id === 'site')?.items.some((i) => i.variants.some((v) => v.key === view.key));
							const current = view.type === 'content' ? (inSettings ? 'settings' : 'pages') : ({ bookings: 'calendar', prestations: 'proformas' }[view.type] || view.type);
							return <div className="adm-nav-section" key={title}><h4>{title}</h4>{allowed.map(([type, label, Icon]) => <button type="button" key={type} className={current === type ? 'is-active' : ''} aria-current={current === type ? 'page' : undefined} onClick={() => navigate({ type })}><Icon aria-hidden="true" />{label}</button>)}</div>;
						})}
					</nav>
					{permissionAllowed(session, 'admin.tools') ? <PushToRepo notify={notify} refreshKey={index} /> : null}
					<div className="adm-sidebar-foot">
						<span className="adm-muted adm-small">Signed in as {session.user} · {session.role || 'staff'}</span>
						<button type="button" className="adm-btn adm-btn-small adm-btn-ghost" onClick={logout}>
							Sign out
						</button>
					</div>
				</aside>

					<main className="adm-main">
					<div className="adm-mobile-topbar"><button className="adm-menu-toggle" type="button" aria-expanded={mobileNavOpen} aria-controls="admin-navigation" onClick={() => setMobileNavOpen(true)}><span aria-hidden="true">☰</span><span>Menu</span></button><span className="adm-mobile-title">Yassine Travel <strong>Admin</strong></span></div>
						{!index && view.type !== 'calendar' && view.type !== 'bookings' ? <p className="adm-muted adm-pad">Loading...</p> : null}
						{index && view.type === 'dashboard' ? <TodayPage session={session} navigate={navigate} /> : null}
							{index && view.type === 'content' ? (
							<ContentPage key={view.key} contentKey={view.key} routes={index.routes} onSaved={loadIndex} setDirty={setDirty} notify={notify} />
						) : null}
						{index && view.type === 'leads' ? <LeadsPage notify={notify} initialPublicId={view.publicId || ''} canCreateBooking={permissionAllowed(session, 'bookings.write')} onCreateBooking={(lead) => navigate({ type: 'bookings', initialLead: lead })} /> : null}
						{view.type === 'calendar' ? <PlanningPage navigate={navigate} canReadBookings={permissionAllowed(session, 'bookings.read')} canReadQuotes={permissionAllowed(session, 'quotes.read')} /> : null}
						{view.type === 'proformas' || view.type === 'prestations' ? <div className="adm-tabs">{[['proformas', 'Documents'], ['prestations', 'Prestations']].map(([type, label]) => <button type="button" key={type} className={view.type === type ? 'is-active' : ''} onClick={() => navigate({ type })}>{label}</button>)}</div> : null}
						{view.type === 'bookings' ? <OperationsPage
							notify={notify}
							canReadCalendar={permissionAllowed(session, 'calendar.read')}
							canReadBookings={permissionAllowed(session, 'bookings.read')}
							canWrite={permissionAllowed(session, 'bookings.write')}
							canOverride={permissionAllowed(session, 'bookings.override')}
							initialMode="bookings"
							initialLead={view.initialLead || null}
							initialBookingPublicId={view.publicId || ''}
						/> : null}
						{index && view.type === 'customers' ? <CustomersPage notify={notify} initialPublicId={view.publicId || ''} canWrite={permissionAllowed(session, 'customers.write')} canDelete={permissionAllowed(session, 'finance.delete')} /> : null}
						{index && view.type === 'proformas' ? <ProformasPage canWrite={permissionAllowed(session, 'quotes.write')} canFinanceWrite={permissionAllowed(session, 'finance.write')} canCreateCustomer={permissionAllowed(session, 'customers.write')} canDelete={permissionAllowed(session, 'finance.delete')} /> : null}
						{index && view.type === 'prestations' ? <PrestationsPage canWrite={permissionAllowed(session, 'quotes.write')} canFinanceWrite={permissionAllowed(session, 'finance.write')} canDelete={permissionAllowed(session, 'finance.delete')} /> : null}

												{index && view.type === 'billing' ? <BillingPage canWrite={permissionAllowed(session, 'finance.write')} canDelete={permissionAllowed(session, 'finance.delete')} /> : null}

							{index && view.type === 'tax' ? <BillingPage section="rules" canWrite={permissionAllowed(session, 'finance.write')} /> : null}
							{index && view.type === 'fleet' ? <FleetPage canWrite={permissionAllowed(session, 'fleet.write')} /> : null}
							{index && view.type === 'audit' ? <AuditPage /> : null}
						{index && view.type === 'settings' ? <HubPage title="Paramètres" description="Société, coordonnées, marque et réglages du site." sections={sections.filter((s) => s.id === 'site')} onOpen={(key) => navigate({ type: 'content', key })} /> : null}
						{index && view.type === 'pages' ? <HubPage title="Contenu du site" description="Choisissez la page à modifier." sections={sections.filter((s) => s.id !== 'site')} onOpen={(key) => navigate({ type: 'content', key })} /> : null}
						{index && view.type === 'media' ? <MediaPage notify={notify} /> : null}
						{index && view.type === 'backups' ? <BackupsPage notify={notify} onChanged={loadIndex} /> : null}
					</main>
				</div>

			{picker ? (
				<ImagePicker
					current={picker.current}
					onClose={() => setPicker(null)}
					onSelect={(value) => {
						picker.onSelect(value);
						setPicker(null);
					}}
				/>
			) : null}
			{toast ? (
				<div className="adm-toast" role="status">
					{toast}
				</div>
			) : null}
		</EditorContext.Provider>
	);
}
