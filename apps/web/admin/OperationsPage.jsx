import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { RowActions, SelectionCheckbox, SelectionToolbar } from './RowControls';

const STATUS_OPTIONS = ['draft', 'provisional', 'confirmed', 'cancelled', 'completed'];

function moroccoToday() {
	try {
		const parts = new Intl.DateTimeFormat('en-CA', {
			timeZone: 'Africa/Casablanca',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
		}).formatToParts(new Date());
		const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
		return `${values.year}-${values.month}-${values.day}`;
	} catch {
		return new Date().toISOString().slice(0, 10);
	}
}

function addDays(date, amount) {
	const value = new Date(`${date}T12:00:00Z`);
	value.setUTCDate(value.getUTCDate() + amount);
	return value.toISOString().slice(0, 10);
}

function newIdempotencyKey() {
	return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function displayError(error) {
	if (!error) return '';
	return error.details?.length ? `${error.message} ${error.details.join(' ')}` : error.message;
}

function statusClass(status) {
	return `adm-status adm-status-${String(status || '').replace(/[^a-z0-9-]/g, '')}`;
}

function leadMetadata(lead) {
	const value = lead?.metadata;
	if (value && typeof value === 'object' && !Array.isArray(value)) return value;
	if (typeof value !== 'string') return {};
	try {
		const parsed = JSON.parse(value);
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

export function OperationsPage({ notify, canWrite = false, canOverride = false, canReadCalendar = true, canReadBookings = true, initialMode = 'calendar', initialLead = null, initialBookingPublicId = '' }) {
	const availableMode = initialMode === 'calendar' && !canReadCalendar ? 'bookings' : initialMode === 'bookings' && !canReadBookings ? 'calendar' : initialMode;
	const today = useMemo(() => moroccoToday(), []);
	const [mode, setMode] = useState(availableMode);
	const [filters, setFilters] = useState({ from: today, to: addDays(today, 90), status: '', staticTourId: '', resourceType: '', resourceKey: '', page: 1 });
	const [products, setProducts] = useState([]);
	const [data, setData] = useState(null);
	const [selected, setSelected] = useState(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [createBusy, setCreateBusy] = useState(false);
	const [createError, setCreateError] = useState(null);
	const [createOverride, setCreateOverride] = useState('');
	const [createKey, setCreateKey] = useState('');
	const [statusBusy, setStatusBusy] = useState(false);
	const [statusError, setStatusError] = useState(null);
	const [statusOverride, setStatusOverride] = useState('');
	const [resourceJson, setResourceJson] = useState('[]');
	const [resourceBusy, setResourceBusy] = useState(false);
	const [resourceError, setResourceError] = useState(null);
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const [form, setForm] = useState(() => {
		const lead = initialLead?.lead;
		const metadata = leadMetadata(lead);
		return {
			staticTourId: typeof metadata.tourId === 'string' ? metadata.tourId : '',
			startDate: lead ? '' : today,
			endDate: lead ? '' : addDays(today, 1),
			partySize: String(lead?.passengers || lead?.passengerCount || 1),
			currency: 'EUR',
			quotedTotal: '',
			status: 'draft',
			customerPublicId: lead?.customerPublicId || '',
			leadPublicId: lead?.publicId || '',
			primaryTravelerName: lead?.fullName || '',
			primaryTravelerEmail: lead?.email || '',
			primaryTravelerPhone: lead?.phone || '',
			pickupLocation: '',
			dropoffLocation: '',
			notes: '',
		};
	});

	const load = useCallback(async () => {
		setBusy(true);
		try {
			const [nextProducts, nextData] = await Promise.all([
				api.listTourProducts(),
				mode === 'calendar' ? api.listCalendar(filters) : api.listBookings({ ...filters, pageSize: 100 }),
			]);
			setProducts(nextProducts.products || []);
			setData(nextData);
			setError('');
		} catch (err) {
			setError(err.message);
		} finally {
			setBusy(false);
		}
	}, [filters, mode]);

	useEffect(() => {
		load();
	}, [load]);

	useEffect(() => {
		if (initialBookingPublicId) openBooking(initialBookingPublicId);
	}, [initialBookingPublicId]);

	const rows = mode === 'calendar' ? data?.events || [] : data?.bookings || [];
	const title = mode === 'calendar' ? 'Operations calendar' : 'Bookings';
	const totalPages = data?.pageSize ? Math.max(1, Math.ceil((data.total || 0) / data.pageSize)) : 1;
	const rowId = (row) => String((row.booking || row).publicId || row.id);
	const toggleSelected = (id) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
	const toggleAll = () => setSelectedIds((current) => { const ids = rows.map(rowId); const all = ids.length > 0 && ids.every((id) => current.has(id)); const next = new Set(current); ids.forEach((id) => all ? next.delete(id) : next.add(id)); return next; });

	const openBooking = async (publicId) => {
		try {
			const result = await api.getBooking(publicId);
			setSelected(result);
			setStatusError(null);
			setResourceError(null);
			setStatusOverride('');
			setResourceJson(JSON.stringify(result.resources || [], null, 2));
		} catch (err) {
			setError(err.message);
		}
	};

	const updateForm = (field, value) => setForm((current) => ({ ...current, [field]: value }));
	const updateFilter = (field, value) => setFilters((current) => ({
		...current,
		[field]: value,
		...(field === 'page' ? {} : { page: 1 }),
	}));

	const create = async (event) => {
		event.preventDefault();
		setCreateBusy(true);
		setCreateError(null);
		const idempotencyKey = createKey || newIdempotencyKey();
		setCreateKey(idempotencyKey);
		try {
			const result = await api.createBooking({
				...form,
				partySize: Number(form.partySize),
				quotedTotal: form.quotedTotal === '' ? null : Number(form.quotedTotal),
				travelers: [{ fullName: form.primaryTravelerName, email: form.primaryTravelerEmail, phone: form.primaryTravelerPhone, isPrimary: true }],
				idempotencyKey,
				overrideReason: createOverride || undefined,
			});
			setCreateError(null);
			setCreateOverride('');
			setCreateKey('');
			notify(result.duplicate ? 'This booking was already created.' : 'Booking created.');
			await load();
			if (result.publicId) await openBooking(result.publicId);
		} catch (err) {
			setCreateError(err);
		} finally {
			setCreateBusy(false);
		}
	};

	const changeStatus = async (event) => {
		event.preventDefault();
		if (!selected?.booking) return;
		setStatusBusy(true);
		setStatusError(null);
		try {
			const result = await api.updateBookingStatus(selected.booking.publicId, event.currentTarget.status.value, event.currentTarget.reason.value, statusOverride);
			notify(result.overrideApplied ? 'Booking status changed with a conflict override.' : 'Booking status changed.');
			setStatusOverride('');
			await openBooking(selected.booking.publicId);
			await load();
		} catch (err) {
			setStatusError(err);
		}
		setStatusBusy(false);
	};

	const saveResources = async () => {
		if (!selected?.booking) return;
		setResourceBusy(true);
		setResourceError(null);
		try {
			const resources = JSON.parse(resourceJson);
			const result = await api.replaceBookingResources(selected.booking.publicId, resources, statusOverride);
			notify(result.overrideApplied ? 'Resources saved with a conflict override.' : 'Resources saved.');
			setStatusOverride('');
			await openBooking(selected.booking.publicId);
			await load();
		} catch (err) {
			setResourceError(err instanceof SyntaxError ? { message: 'Resources must be valid JSON.' } : err);
		}
		setResourceBusy(false);
	};

	return (
		<div className="adm-page">
			<header className="adm-toolbar">
				<div>
					<h2>{title}</h2>
					<p className="adm-muted adm-small">Tour dates use an end-exclusive range: the end date is the first day after the stay.</p>
				</div>
				<button className="adm-btn" type="button" onClick={load} disabled={busy}>{busy ? 'Refreshing...' : 'Refresh'}</button>
			</header>

			<div className="adm-tabs">
				{canReadCalendar ? (
						<button
							type="button"
							className={mode === 'calendar' ? 'is-active' : ''}
							onClick={() => setMode('calendar')}
						>
							Calendar
						</button>
					) : null}
					{canReadBookings ? (
						<button
							type="button"
							className={mode === 'bookings' ? 'is-active' : ''}
							onClick={() => setMode('bookings')}
						>
							Bookings
						</button>
					) : null}
							</div>

			<div className="adm-operation-filters">
				<label className="adm-label">From<input className="adm-input" type="date" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} /></label>
				<label className="adm-label">To<input className="adm-input" type="date" value={filters.to} onChange={(event) => updateFilter('to', event.target.value)} /></label>
				<label className="adm-label">Status<select className="adm-input" value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="">All statuses</option>{STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
				<label className="adm-label">Tour<select className="adm-input" value={filters.staticTourId} onChange={(event) => updateFilter('staticTourId', event.target.value)}><option value="">All tours</option>{products.map((product) => <option key={product.staticTourId} value={product.staticTourId}>{product.staticTourId}</option>)}</select></label>
				<label className="adm-label">Resource type<select className="adm-input" value={filters.resourceType} onChange={(event) => setFilters((current) => ({ ...current, resourceType: event.target.value, resourceKey: '', page: 1 }))}><option value="">All resources</option><option value="vehicle">Vehicle</option><option value="driver">Driver</option><option value="guide">Guide</option><option value="other">Other</option></select></label>
				<label className="adm-label">Resource key<input className="adm-input" value={filters.resourceKey} onChange={(event) => updateFilter('resourceKey', event.target.value)} disabled={!filters.resourceType} placeholder="Fleet or staff key" /></label>
			</div>

			{error ? <p className="adm-alert adm-alert-error">{error}</p> : null}
			<div className="adm-operation-layout">
				<div>
					{data ? <>
						<div className="adm-card adm-table-scroll"><SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}><span className="adm-muted adm-small">Suppression désactivée : l’historique des réservations est conservé.</span></SelectionToolbar><table className="adm-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={rows.length > 0 && rows.every((row) => selectedIds.has(rowId(row)))} onChange={toggleAll} label={`Sélectionner toutes les ${title.toLowerCase()}`} /></th><th>Date range</th><th>Tour</th><th>Customer</th><th>Party</th><th>Status</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>{rows.map((row) => { const booking = row.booking || row; return <tr key={row.id || booking.publicId} onClick={() => openBooking(booking.publicId)}><td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(rowId(row))} onChange={() => toggleSelected(rowId(row))} label={`Sélectionner ${booking.publicId}`} /></td><td>{booking.startDate} → {booking.endDate}</td><td>{booking.staticTourId}</td><td>{booking.customerName || '—'}</td><td>{booking.partySize}</td><td><span className={statusClass(booking.status)}>{booking.status}</span></td><td className="adm-actions-col"><RowActions onEdit={() => openBooking(booking.publicId)} onDelete={() => {}} canDelete={false} disabledReason="Les réservations ne sont pas supprimables pour préserver l’historique" /></td></tr>; })}</tbody></table>{rows.length === 0 ? <p className="adm-muted adm-pad">No bookings match this range.</p> : null}</div><div className="adm-operation-pagination" aria-label={`${title} pages`}><span className="adm-muted adm-small">{data.total || 0} records · Page {data.page || filters.page} of {totalPages}</span><div><button className="adm-btn adm-btn-small" type="button" onClick={() => updateFilter('page', Math.max(1, filters.page - 1))} disabled={busy || filters.page <= 1}>Previous</button><button className="adm-btn adm-btn-small" type="button" onClick={() => updateFilter('page', Math.min(totalPages, filters.page + 1))} disabled={busy || filters.page >= totalPages}>Next</button></div></div></> : <p className="adm-muted adm-pad">Loading operations...</p>}

					{canWrite ? <form className="adm-card adm-operation-form" onSubmit={create}>
						<h3>{initialLead ? 'Create booking from inquiry' : 'Create booking'}</h3>
						<p className="adm-muted adm-small">This creates a draft or provisional booking; it does not confirm the reservation. Enter exact dates and a primary traveler. Provisional holds still require server-side availability validation.</p>
						<div className="adm-operation-form-grid">
							<label className="adm-label">Tour<select className="adm-input" required value={form.staticTourId} onChange={(event) => updateForm('staticTourId', event.target.value)}><option value="">Select a tour</option>{products.filter((product) => product.active).map((product) => <option key={product.staticTourId} value={product.staticTourId}>{product.title || product.staticTourId}</option>)}</select></label>
							<label className="adm-label">Status<select className="adm-input" value={form.status} onChange={(event) => updateForm('status', event.target.value)}><option value="draft">draft</option><option value="provisional">provisional hold</option></select></label>
							<label className="adm-label">Start date<input className="adm-input" required type="date" value={form.startDate} onChange={(event) => updateForm('startDate', event.target.value)} /></label>
							<label className="adm-label">End date (exclusive)<input className="adm-input" required type="date" value={form.endDate} onChange={(event) => updateForm('endDate', event.target.value)} /></label>
							<label className="adm-label">Party size<input className="adm-input" required min="1" max="200" type="number" value={form.partySize} onChange={(event) => updateForm('partySize', event.target.value)} /></label>
							<label className="adm-label">Quoted total (EUR)<input className="adm-input" min="0" step="0.01" type="number" value={form.quotedTotal} onChange={(event) => updateForm('quotedTotal', event.target.value)} /></label>
							<label className="adm-label">Primary traveler name<input className="adm-input" required maxLength="160" value={form.primaryTravelerName} onChange={(event) => updateForm('primaryTravelerName', event.target.value)} /></label>
							<label className="adm-label">Primary traveler email<input className="adm-input" type="email" maxLength="254" value={form.primaryTravelerEmail} onChange={(event) => updateForm('primaryTravelerEmail', event.target.value)} /></label>
							<label className="adm-label">Primary traveler phone<input className="adm-input" maxLength="40" value={form.primaryTravelerPhone} onChange={(event) => updateForm('primaryTravelerPhone', event.target.value)} /></label>
							<label className="adm-label">Customer public ID<input className="adm-input" value={form.customerPublicId} onChange={(event) => updateForm('customerPublicId', event.target.value)} /></label>
							<label className="adm-label">Lead public ID<input className="adm-input" value={form.leadPublicId} onChange={(event) => updateForm('leadPublicId', event.target.value)} /></label>
							<label className="adm-label">Pickup location<input className="adm-input" value={form.pickupLocation} onChange={(event) => updateForm('pickupLocation', event.target.value)} /></label>
							<label className="adm-label">Drop-off location<input className="adm-input" value={form.dropoffLocation} onChange={(event) => updateForm('dropoffLocation', event.target.value)} /></label>
						</div>
						{createError ? <div className="adm-alert adm-alert-error"><strong>{displayError(createError)}</strong>{createError.conflicts?.length ? <ul>{createError.conflicts.map((conflict, index) => <li key={`${conflict.type}-${index}`}>{conflict.type === 'capacity' ? `Capacity conflict: ${conflict.reserved} reserved of ${conflict.capacity}.` : `Resource conflict: ${conflict.resourceType} ${conflict.resourceKey}.`}</li>)}</ul> : null}</div> : null}
						{createError?.status === 409 && canOverride ? <label className="adm-label">Override reason<input className="adm-input" value={createOverride} onChange={(event) => setCreateOverride(event.target.value)} placeholder="Required to save despite conflicts" /></label> : null}
						<button className="adm-btn adm-btn-primary" type="submit" disabled={createBusy}>{createBusy ? 'Creating...' : 'Create booking'}</button>
					</form> : null}
				</div>

				{selected ? <aside className="adm-card adm-operation-detail"><div className="adm-lead-detail-head"><div><h3>{selected.booking.staticTourId}</h3><span className="adm-muted adm-small">{selected.booking.publicId}</span></div><button className="adm-btn adm-btn-small" type="button" onClick={() => setSelected(null)}>Close</button></div><dl className="adm-lead-meta"><dt>Dates</dt><dd>{selected.booking.startDate} → {selected.booking.endDate}</dd>{selected.booking.holdExpired ? <><dt>Hold</dt><dd><span className="adm-status adm-status-cancelled">Expired — cannot confirm</span></dd></> : null}<dt>Customer</dt><dd>{selected.booking.customerName || '—'}</dd><dt>Party</dt><dd>{selected.booking.partySize}</dd><dt>Total</dt><dd>{selected.booking.quotedTotal == null ? '—' : `${selected.booking.currency} ${selected.booking.quotedTotal}`}</dd><dt>Pickup</dt><dd>{selected.booking.pickupLocation || '—'}</dd><dt>Drop-off</dt><dd>{selected.booking.dropoffLocation || '—'}</dd></dl>
					{canWrite ? <><form className="adm-operation-section" onSubmit={changeStatus}><h4>Status</h4><select className="adm-input" name="status" defaultValue={selected.booking.status}>{STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}</select><label className="adm-label">Reason<input className="adm-input" name="reason" placeholder="Required when cancelling" /></label>{statusError ? <div className="adm-alert adm-alert-error"><strong>{displayError(statusError)}</strong>{statusError.conflicts?.length ? <p>Resolve or provide an override reason below.</p> : null}</div> : null}<button className="adm-btn" type="submit" disabled={statusBusy}>{statusBusy ? 'Saving...' : 'Save status'}</button></form><div className="adm-operation-section"><h4>Resource assignments</h4><p className="adm-muted adm-small">Use JSON objects with resourceType, resourceKey, and optional ISO timestamps with offsets.</p><textarea className="adm-input adm-code adm-operation-resource" value={resourceJson} onChange={(event) => setResourceJson(event.target.value)} />{resourceError ? <p className="adm-alert adm-alert-error">{displayError(resourceError)}</p> : null}<button className="adm-btn" type="button" onClick={saveResources} disabled={resourceBusy}>{resourceBusy ? 'Saving...' : 'Save resources'}</button></div>{(statusError?.status === 409 || resourceError?.status === 409) && canOverride ? <label className="adm-label">Override reason<input className="adm-input" value={statusOverride} onChange={(event) => setStatusOverride(event.target.value)} placeholder="Required to save despite conflicts" /></label> : null}</> : null}
					<h4>History</h4>{selected.history.length ? <div className="adm-lead-events">{selected.history.map((entry, index) => <div key={`${entry.createdAt}-${index}`}><strong>{entry.fromStatus || 'new'} → {entry.toStatus}</strong><small>{entry.actorUsername || 'system'} · {entry.reason || 'No reason'} · {entry.createdAt}</small></div>)}</div> : <p className="adm-muted">No status history.</p>}</aside> : null}
			</div>
		</div>
	);
}
