import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';

const STATUS_LABELS = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', quoted: 'Quoted', booked: 'Booked', closed: 'Closed', lost: 'Lost' };

function date(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

export function LeadsPage({ notify }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [filters, setFilters] = useState({ status: '', search: '', page: 1 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try { setData(await api.listLeads({ ...filters, pageSize: 25 })); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }, [filters]);

  useEffect(() => { load(); }, [load]);

  const open = async (lead) => {
    try { setSelected(await api.getLead(lead.publicId)); }
    catch (err) { setError(err.message); }
  };

  const changeStatus = async (status) => {
    if (!selected) return;
    try {
      await api.updateLeadStatus(selected.lead.publicId, status);
      notify('Lead status updated.');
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

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <div className="adm-page">
    <header className="adm-toolbar">
      <div><h2>Lead inbox</h2><p className="adm-muted adm-small">Website inquiries and airport-transfer requests</p></div>
      <button className="adm-btn" type="button" onClick={load} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh'}</button>
    </header>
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
          {data.leads.length === 0 ? <p className="adm-muted adm-pad">No leads match these filters.</p> : <table className="adm-table adm-lead-table"><thead><tr><th>Received</th><th>Customer</th><th>Request</th><th>Status</th></tr></thead><tbody>
            {data.leads.map((lead) => <tr key={lead.publicId} className={selected?.lead.publicId === lead.publicId ? 'is-selected' : ''} onClick={() => open(lead)}><td>{date(lead.createdAt)}</td><td><strong>{lead.fullName}</strong><br /><span className="adm-muted">{lead.email || lead.phone || 'No contact'}</span></td><td>{lead.source === 'airport_transfer' ? `${lead.airportCode || 'Airport'} → ${lead.dropoff || '—'}` : 'Quote inquiry'}</td><td><span className={`adm-status adm-status-${lead.status}`}>{STATUS_LABELS[lead.status] || lead.status}</span></td></tr>)}
          </tbody></table>}
          <div className="adm-pagination"><button className="adm-btn adm-btn-small" disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Previous</button><span className="adm-muted">Page {filters.page} of {totalPages}</span><button className="adm-btn adm-btn-small" disabled={filters.page >= totalPages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next</button></div>
        </div>
        {selected ? <aside className="adm-card adm-lead-detail"><div className="adm-lead-detail-head"><div><h3>{selected.lead.fullName}</h3><span className="adm-muted adm-small">{selected.lead.publicId}</span></div><button className="adm-btn adm-btn-small" onClick={() => setSelected(null)}>Close</button></div>
          <label className="adm-label">Status<select className="adm-input" value={selected.lead.status} onChange={(e) => changeStatus(e.target.value)}>{Object.keys(STATUS_LABELS).map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}</select></label>
          <dl className="adm-lead-meta"><dt>Email</dt><dd>{selected.lead.email || '—'}</dd><dt>Phone</dt><dd>{selected.lead.phone || '—'}</dd><dt>Source</dt><dd>{selected.lead.source}</dd><dt>Received</dt><dd>{date(selected.lead.createdAt)}</dd><dt>Dates</dt><dd>{selected.lead.requestedDates || '—'}</dd><dt>Passengers</dt><dd>{selected.lead.passengers || selected.lead.passengerCount || '—'}</dd></dl>
          {selected.lead.airportCode ? <div className="adm-lead-message"><strong>Transfer</strong><p>{selected.lead.airportCode} → {selected.lead.dropoff}<br />{selected.lead.arrivalDate || 'Date not given'} {selected.lead.arrivalTime || ''}</p></div> : null}
          <div className="adm-lead-message"><strong>Message</strong><p>{selected.lead.message || 'No message.'}</p></div>
          <h4>Activity</h4><div className="adm-lead-events">{selected.events.map((event, index) => <div key={`${event.createdAt}-${index}`}><strong>{event.eventType.replaceAll('_', ' ')}</strong><span>{event.note || event.toStatus || ''}</span><small>{date(event.createdAt)} · {event.actor || 'system'}</small></div>)}</div>
          <form onSubmit={saveNote}><label className="adm-label" htmlFor="lead-note">Add internal note</label><textarea id="lead-note" className="adm-input adm-textarea" rows="3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Follow-up, quote details, next action…" /><button className="adm-btn adm-btn-primary" type="submit" disabled={!note.trim()}>Save note</button></form>
        </aside> : null}
      </div>
    </>}
  </div>;
}
