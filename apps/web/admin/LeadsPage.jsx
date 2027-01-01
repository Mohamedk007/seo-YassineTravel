import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { RowActions, SelectionCheckbox, SelectionToolbar } from './RowControls';

const STATUS_LABELS = {
  new: 'New', contacted: 'Contacted', quoted: 'Quoted',
  awaiting_payment: 'Awaiting payment', confirmed: 'Confirmed',
  cancelled: 'Cancelled', completed: 'Completed',
  qualified: 'Qualified (historical)', booked: 'Booked (historical)', closed: 'Closed (historical)', lost: 'Lost (historical)',
};

function date(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

function requestLabel(lead) {
  if (lead.source === 'whatsapp_click') return 'WhatsApp click';
  if (lead.source === 'airport_transfer') return `${lead.airportCode || 'Airport'} → ${lead.dropoff || '—'}`;
  return 'Quote inquiry';
}

export function LeadsPage({ notify, canCreateBooking = false, onCreateBooking, initialPublicId = '' }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [editBusy, setEditBusy] = useState(false);
  const [filters, setFilters] = useState({ status: '', search: '', page: 1 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [notifications, setNotifications] = useState(null);
  const [notificationError, setNotificationError] = useState('');
  const [staff, setStaff] = useState([]);
  const [staffError, setStaffError] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createDraft, setCreateDraft] = useState({ fullName: '', email: '', phone: '', requestedDates: '', passengers: '', message: '', locale: 'en' });

  const loadNotifications = useCallback(async () => {
    try {
      setNotifications(await api.listNotifications({ page: 1, pageSize: 10 }));
      setNotificationError('');
    } catch (err) {
      setNotificationError(err.message);
    }
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try { setData(await api.listLeads({ ...filters, pageSize: 25 })); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }, [filters]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!initialPublicId) return;
    open({ publicId: initialPublicId });
  }, [initialPublicId]);
  useEffect(() => { loadNotifications(); }, [loadNotifications]);
  useEffect(() => {
    api.listStaff()
      .then((result) => { setStaff(result.staff || []); setStaffError(''); })
      .catch((err) => setStaffError(err.message));
  }, []);

  const open = async (lead, editing = false) => {
    try {
      const result = await api.getLead(lead.publicId);
      setSelected(result);
      if (editing) {
        setEditDraft({
          fullName: result.lead.fullName || '',
          email: result.lead.email || '',
          phone: result.lead.phone || '',
          requestedDates: result.lead.requestedDates || '',
          passengers: result.lead.passengers ?? result.lead.passengerCount ?? '',
          message: result.lead.message || '',
        });
      } else {
        setEditDraft(null);
      }
    } catch (err) { setError(err.message); }
  };

  const startEdit = () => {
    if (!selected) return;
    const lead = selected.lead;
    setEditDraft({
      fullName: lead.fullName || '',
      email: lead.email || '',
      phone: lead.phone || '',
      requestedDates: lead.requestedDates || '',
      passengers: lead.passengers ?? lead.passengerCount ?? '',
      message: lead.message || '',
    });
    setError('');
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!selected || !editDraft) return;
    setEditBusy(true);
    setError('');
    try {
      await api.updateLead(selected.lead.publicId, editDraft);
      const refreshed = await api.getLead(selected.lead.publicId);
      setSelected(refreshed);
      setEditDraft(null);
      await load();
      notify('Lead updated.');
    } catch (err) { setError(err.message); }
    finally { setEditBusy(false); }
  };

  const createLead = async (event) => {
    event.preventDefault();
    setCreateBusy(true);
    setError('');
    try {
      const created = await api.createManualLead(createDraft);
      setCreateDraft({ fullName: '', email: '', phone: '', requestedDates: '', passengers: '', message: '', locale: 'en' });
      setShowCreateForm(false);
      setFilters((current) => ({ ...current, status: '', search: '', page: 1 }));
      setData(await api.listLeads({ page: 1, pageSize: 25 }));
      await open({ publicId: created.publicId });
      notify(`Lead ${created.reference} created.`);
    } catch (err) { setError(err.message); }
    finally { setCreateBusy(false); }
  };

  const changeStatus = async (status) => {
    if (!selected) return;
    try {
      const result = await api.updateLeadStatus(selected.lead.publicId, status);
      notify(result.completion?.publicId ? 'Lead completed and linked to a draft proforma.' : 'Lead status updated.');
      const refreshed = await api.getLead(selected.lead.publicId);
      setSelected(refreshed); load();
    } catch (err) { setError(err.message); }
  };

  const saveNote = async (event) => {
    event.preventDefault();
    if (!selected || !note.trim()) return;
    try {
      await api.addLeadNote(selected.lead.publicId, note);
      setNote('');
      setSelected(await api.getLead(selected.lead.publicId));
      notify('Note saved.');
    } catch (err) { setError(err.message); }
  };

  const assign = async (staffUserId) => {
    if (!selected) return;
    try {
      await api.assignLead(selected.lead.publicId, staffUserId || null);
      setSelected(await api.getLead(selected.lead.publicId));
      load();
      notify(staffUserId ? 'Lead assigned.' : 'Lead assignment cleared.');
    } catch (err) { setError(err.message); }
  };

  const toggleSelected = (publicId) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(publicId)) next.delete(publicId); else next.add(publicId);
      return next;
    });
  };
  const toggleAll = () => {
    setSelectedIds((current) => {
      const pageIds = data?.leads?.map((lead) => lead.publicId) || [];
      const allSelected = pageIds.length > 0 && pageIds.every((id) => current.has(id));
      const next = new Set(current);
      pageIds.forEach((id) => allSelected ? next.delete(id) : next.add(id));
      return next;
    });
  };
  const archiveSelected = async (publicIds = [...selectedIds]) => {
    if (!publicIds.length || !window.confirm(`Archiver ${publicIds.length} demande${publicIds.length > 1 ? 's' : ''} ? Elles resteront dans l’historique d’audit.`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.archiveLeads(publicIds);
      const deletedIds = new Set(result.deleted || []);
      if (!deletedIds.size) throw new Error('Aucune demande n’a été archivée. Elle est peut-être déjà absente de la boîte de réception.');
      setSelectedIds(new Set());
      if (selected && deletedIds.has(selected.lead.publicId)) setSelected(null);
      setData((current) => current ? {
        ...current,
        leads: current.leads.filter((lead) => !deletedIds.has(lead.publicId)),
        total: Math.max(0, current.total - deletedIds.size),
      } : current);
      notify(deletedIds.size === 1 ? 'Demande archivée.' : `${deletedIds.size} demandes archivées.`);
      await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <div className="adm-page">
    <header className="adm-toolbar">
      <div><h2>Lead inbox</h2><p className="adm-muted adm-small">Website inquiries and airport-transfer requests</p></div>
      <div className="adm-inline-actions">
        <button className="adm-btn adm-btn-primary" type="button" onClick={() => setShowCreateForm((open) => !open)}>{showCreateForm ? 'Cancel new lead' : 'Add lead'}</button>
        <button className="adm-btn" type="button" onClick={() => { load(); loadNotifications(); }} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh'}</button>
      </div>
    </header>
    {showCreateForm ? <form className="adm-card adm-lead-edit-form" onSubmit={createLead}>
      <h3>Create a lead manually</h3>
      <p className="adm-muted adm-small">This creates a CRM request only. It does not record marketing consent, send email, create a quote, or confirm a booking.</p>
      <div className="adm-form-grid">
        <label className="adm-label">Name<input className="adm-input" required maxLength="160" value={createDraft.fullName} onChange={(e) => setCreateDraft({ ...createDraft, fullName: e.target.value })} /></label>
        <label className="adm-label">Email<input className="adm-input" type="email" maxLength="254" value={createDraft.email} onChange={(e) => setCreateDraft({ ...createDraft, email: e.target.value })} /></label>
        <label className="adm-label">Phone<input className="adm-input" maxLength="40" value={createDraft.phone} onChange={(e) => setCreateDraft({ ...createDraft, phone: e.target.value })} /></label>
        <label className="adm-label">Language<select className="adm-input" value={createDraft.locale} onChange={(e) => setCreateDraft({ ...createDraft, locale: e.target.value })}><option value="en">English</option><option value="fr">French</option></select></label>
        <label className="adm-label">Requested dates<input className="adm-input" maxLength="120" value={createDraft.requestedDates} onChange={(e) => setCreateDraft({ ...createDraft, requestedDates: e.target.value })} /></label>
        <label className="adm-label">Passengers<input className="adm-input" type="number" min="1" max="200" value={createDraft.passengers} onChange={(e) => setCreateDraft({ ...createDraft, passengers: e.target.value })} /></label>
      </div>
      <label className="adm-label">Request details<textarea className="adm-input adm-textarea" rows="4" maxLength="10000" value={createDraft.message} onChange={(e) => setCreateDraft({ ...createDraft, message: e.target.value })} /></label>
      <div className="adm-inline-actions"><button className="adm-btn adm-btn-primary" type="submit" disabled={createBusy}>{createBusy ? 'Creating…' : 'Create lead'}</button><button className="adm-btn" type="button" onClick={() => setShowCreateForm(false)} disabled={createBusy}>Cancel</button></div>
    </form> : null}
    <section className="adm-card adm-notification-summary">
      <div className="adm-toolbar"><div><h3>Notification delivery</h3><p className="adm-muted adm-small">Latest email events from the outbox</p></div><button className="adm-btn adm-btn-small" type="button" onClick={loadNotifications}>Refresh delivery</button></div>
      {notificationError ? <p className="adm-alert adm-alert-error">{notificationError}</p> : null}
      {!notifications && !notificationError ? <p className="adm-muted">Loading delivery status…</p> : null}
      {notifications && notifications.notifications.length === 0 ? <p className="adm-muted">No notification events yet.</p> : null}
      {notifications?.notifications.length ? <div className="adm-table-scroll"><table className="adm-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={notifications.notifications.length > 0} onChange={() => {}} label="Sélection des notifications indisponible" disabled /></th><th>Received</th><th>Lead</th><th>Event</th><th>Status</th><th>Attempts</th><th>Last error</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>
        {notifications.notifications.map((item) => <tr key={item.id}><td className="adm-select-col"><SelectionCheckbox checked={false} onChange={() => {}} label="Notification historique" disabled /></td><td>{date(item.createdAt)}</td><td>{item.leadPublicId}</td><td>{item.eventType}</td><td><span className={`adm-status adm-status-${item.status}`}>{item.status}</span></td><td>{item.attempts}</td><td>{item.lastError || '—'}</td><td className="adm-actions-col"><RowActions onEdit={() => {}} onDelete={() => {}} canEdit={false} canDelete={false} disabledReason="Les événements de notification sont immuables" /></td></tr>)}
      </tbody></table></div> : null}
    </section>
    <div className="adm-lead-filters">
      <input className="adm-input" type="search" placeholder="Search name, email, phone…" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value, page: 1 })} />
      <select className="adm-input" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value, page: 1 })}>
        <option value="">All statuses</option>{(data?.statuses || Object.keys(STATUS_LABELS)).map((status) => <option key={status} value={status}>{STATUS_LABELS[status] || status}</option>)}
      </select>
    </div>
    {error ? <p className="adm-alert adm-alert-error">{error}</p> : null}
    {!data && !error ? <p className="adm-muted adm-pad">Loading lead inbox…</p> : null}
    {data && <>
      <div className="adm-lead-layout">
        <div className="adm-card adm-lead-table-wrap">
          <div className="adm-muted adm-small adm-lead-count">{data.total} lead{data.total === 1 ? '' : 's'}</div>
          <SelectionToolbar selectedCount={selectedIds.size} onClear={() => setSelectedIds(new Set())}>
            <button className="adm-btn adm-btn-small adm-btn-danger" type="button" onClick={() => archiveSelected()}>Archiver</button>
          </SelectionToolbar>
          {data.leads.length === 0 ? <p className="adm-muted adm-pad">No leads match these filters.</p> : <table className="adm-table adm-lead-table"><thead><tr><th className="adm-select-col"><SelectionCheckbox checked={data.leads.length > 0 && data.leads.every((lead) => selectedIds.has(lead.publicId))} onChange={toggleAll} label="Sélectionner toutes les demandes" /></th><th>Received</th><th>Customer</th><th>Request</th><th>Status</th><th className="adm-actions-col">Actions</th></tr></thead><tbody>
            {data.leads.map((lead) => <tr key={lead.publicId} className={selected?.lead.publicId === lead.publicId ? 'is-selected' : ''} onClick={() => open(lead)}><td className="adm-select-col"><SelectionCheckbox checked={selectedIds.has(lead.publicId)} onChange={() => toggleSelected(lead.publicId)} label={`Sélectionner ${lead.fullName}`} /></td><td>{date(lead.createdAt)}</td><td><strong>{lead.fullName}</strong><br /><span className="adm-muted">{lead.email || lead.phone || 'No contact'}</span></td><td>{requestLabel(lead)}</td><td><span className={`adm-status adm-status-${lead.status}`}>{STATUS_LABELS[lead.status] || lead.status}</span></td><td className="adm-actions-col"><RowActions onEdit={() => open(lead, true)} onDelete={() => archiveSelected([lead.publicId])} canDelete disabledReason="Archiver la demande" /></td></tr>)}
          </tbody></table>}
          <div className="adm-pagination"><button className="adm-btn adm-btn-small" disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Previous</button><span className="adm-muted">Page {filters.page} of {totalPages}</span><button className="adm-btn adm-btn-small" disabled={filters.page >= totalPages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next</button></div>
        </div>
        {selected ? <aside className="adm-card adm-lead-detail"><div className="adm-lead-detail-head"><div><h3>{selected.lead.fullName}</h3><span className="adm-muted adm-small">{selected.lead.publicId}</span></div><div className="adm-lead-detail-actions"><button className="adm-btn adm-btn-small" type="button" onClick={startEdit} disabled={editBusy}>Edit</button><button className="adm-btn adm-btn-small" type="button" onClick={() => { setSelected(null); setEditDraft(null); }}>Close</button></div></div>
          <label className="adm-label">Status<select className="adm-input" value={selected.lead.status} onChange={(e) => changeStatus(e.target.value)}>{(data?.statuses || Object.keys(STATUS_LABELS)).map((status) => <option key={status} value={status}>{STATUS_LABELS[status] || status}</option>)}{!data?.statuses?.includes(selected.lead.status) ? <option value={selected.lead.status}>{STATUS_LABELS[selected.lead.status] || `${selected.lead.status} (historical)`}</option> : null}</select></label>
          <label className="adm-label">Assigned to<select className="adm-input" value={selected.lead.assignedTo || ''} onChange={(e) => assign(e.target.value)} disabled={staffError && staff.length === 0}>
            <option value="">Unassigned</option>
            {selected.lead.assignedTo && !staff.some((member) => Number(member.id) === Number(selected.lead.assignedTo)) ? <option value={selected.lead.assignedTo}>{selected.lead.assignedToName || `Staff user ${selected.lead.assignedTo}`}</option> : null}
            {staff.map((member) => <option key={member.id} value={member.id}>{member.username} ({member.role})</option>)}
          </select></label>
          {staffError && staff.length === 0 ? <p className="adm-muted adm-small">{staffError} <button className="adm-btn adm-btn-small" type="button" onClick={() => api.listStaff().then((result) => { setStaff(result.staff || []); setStaffError(''); }).catch((err) => setStaffError(err.message))}>Retry</button></p> : null}
          {editDraft ? <form className="adm-lead-edit-form" onSubmit={saveEdit}>
            <label className="adm-label">Name<input className="adm-input" required value={editDraft.fullName} onChange={(e) => setEditDraft({ ...editDraft, fullName: e.target.value })} /></label>
            <label className="adm-label">Email<input className="adm-input" type="email" value={editDraft.email} onChange={(e) => setEditDraft({ ...editDraft, email: e.target.value })} /></label>
            <label className="adm-label">Phone<input className="adm-input" value={editDraft.phone} onChange={(e) => setEditDraft({ ...editDraft, phone: e.target.value })} /></label>
            <label className="adm-label">Requested dates<input className="adm-input" value={editDraft.requestedDates} onChange={(e) => setEditDraft({ ...editDraft, requestedDates: e.target.value })} /></label>
            <label className="adm-label">Passengers<input className="adm-input" type="number" min="1" max="200" value={editDraft.passengers} onChange={(e) => setEditDraft({ ...editDraft, passengers: e.target.value })} /></label>
            <label className="adm-label">Message<textarea className="adm-input adm-textarea" rows="5" value={editDraft.message} onChange={(e) => setEditDraft({ ...editDraft, message: e.target.value })} /></label>
            <div className="adm-inline-actions"><button className="adm-btn adm-btn-primary" type="submit" disabled={editBusy}>{editBusy ? 'Saving…' : 'Save changes'}</button><button className="adm-btn" type="button" onClick={() => setEditDraft(null)} disabled={editBusy}>Cancel</button></div>
          </form> : <dl className="adm-lead-meta"><dt>Email</dt><dd>{selected.lead.email || '—'}</dd><dt>Phone</dt><dd>{selected.lead.phone || '—'}</dd><dt>Source</dt><dd>{selected.lead.source}</dd><dt>Received</dt><dd>{date(selected.lead.createdAt)}</dd><dt>Dates</dt><dd>{selected.lead.requestedDates || '—'}</dd><dt>Passengers</dt><dd>{selected.lead.passengers || selected.lead.passengerCount || '—'}</dd></dl>}
          {selected.lead.proformaPublicId ? <div className="adm-lead-message adm-alert-success"><strong>Linked proforma</strong><p>{selected.lead.proformaNumber || selected.lead.proformaPublicId}<br />Prestation linked and ready for pricing.</p></div> : null}
          {selected.lead.airportCode ? <div className="adm-lead-message"><strong>Transfer</strong><p>{selected.lead.airportCode} → {selected.lead.dropoff}<br />{selected.lead.arrivalDate || 'Date not given'} {selected.lead.arrivalTime || ''}</p></div> : null}
          <div className="adm-lead-message"><strong>Message</strong><p>{selected.lead.message || 'No message.'}</p></div>
          {canCreateBooking && selected.lead.source !== 'airport_transfer' ? <div className="adm-lead-message"><strong>Convert to operations</strong><p>This inquiry is not a reservation. Create a draft booking after confirming tour dates and traveler details.</p><button className="adm-btn adm-btn-primary" type="button" onClick={() => onCreateBooking?.(selected)}>Create draft booking</button></div> : null}
          <h4>Activity</h4><div className="adm-lead-events">{selected.events.map((event, index) => <div key={`${event.createdAt}-${index}`}><div className="adm-event-row"><SelectionCheckbox checked={false} onChange={() => {}} label="Historique immuable" disabled /><strong>{event.eventType.replaceAll('_', ' ')}</strong><RowActions onEdit={() => {}} onDelete={() => {}} canEdit={false} canDelete={false} disabledReason="L’historique des demandes est immuable" /></div><span>{event.note || event.toStatus || ''}</span><small>{date(event.createdAt)} · {event.actor || 'system'}</small></div>)}</div>
          <form onSubmit={saveNote}><label className="adm-label" htmlFor="lead-note">Add internal note</label><textarea id="lead-note" className="adm-input adm-textarea" rows="3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Follow-up, quote details, next action…" /><button className="adm-btn adm-btn-primary" type="submit" disabled={!note.trim()}>Save note</button></form>
        </aside> : null}
      </div>
    </>}
  </div>;
}
