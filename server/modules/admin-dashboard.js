import { listLeads } from './admin-leads.js';
import { listBookings } from './bookings.js';
import { query } from '../db.js';
import { todayInTimezone } from './calendar.js';

const DEFAULT_TIMEZONE = 'Africa/Casablanca';

function addDays(date, amount) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function available(items, total, extra = {}) {
  return { available: true, items, total, ...extra };
}

function unavailable(reason) {
  return { available: false, items: [], total: null, reason };
}

async function loadSection(loader, fallback) {
  try {
    return await loader();
  } catch (error) {
    return unavailable(fallback(error));
  }
}

function amount(value) {
  return Number.parseFloat(String(value || 0)) || 0;
}

function moneyCents(value) {
  const text = String(value ?? '0').trim();
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const cents = BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2) || '0');
  return negative ? -cents : cents;
}

function money(cents) {
  const negative = cents < 0n;
  const value = negative ? -cents : cents;
  return `${negative ? '-' : ''}${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}

function monthRows(rows = []) {
  const result = Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    prestations: 0,
    totalTtcMad: '0.00',
    directCostsMad: '0.00',
    grossMarginMad: '0.00',
    maintenanceMad: '0.00',
  }));
  for (const row of rows) {
    const index = Number(row.month) - 1;
    if (index < 0 || index > 11) continue;
    result[index] = {
      month: index + 1,
      prestations: Number(row.prestations || 0),
      totalTtcMad: String(row.totalTtcMad || '0.00'),
      directCostsMad: String(row.directCostsMad || '0.00'),
      grossMarginMad: String(row.grossMarginMad || '0.00'),
      maintenanceMad: String(row.maintenanceMad || '0.00'),
    };
  }
  return result;
}

async function loadFinance(year) {
  const [invoiceRows, proformaRows] = await Promise.all([
    query(`
      SELECT i.id, i.invoice_reference AS invoiceReference, i.total_mad AS totalMad,
             c.full_name AS customerName,
             COALESCE(SUM(CASE WHEN p.entry_type = 'payment' THEN p.amount_mad ELSE 0 END), 0.00) AS paidMad,
             COALESCE(SUM(CASE WHEN p.entry_type = 'refund' THEN p.amount_mad ELSE 0 END), 0.00) AS refundedMad
        FROM invoices i JOIN customers c ON c.id = i.customer_id
        LEFT JOIN payments p ON p.invoice_id = i.id
       WHERE YEAR(i.issued_at) = ? AND i.status NOT IN ('cancelled', 'credited')
       GROUP BY i.id ORDER BY i.issued_at DESC, i.id DESC`, [year]),
    query(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(total_mad), 0.00) AS totalMad,
             SUM(status IN ('draft', 'issued', 'accepted')) AS needingInvoice
        FROM proformas
       WHERE YEAR(created_at) = ? AND status <> 'cancelled'`, [year]),
  ]);
  let invoicedCents = 0n;
  let collectedCents = 0n;
  let outstandingCents = 0n;
  const unpaidItems = invoiceRows.map((row) => {
    const total = moneyCents(row.totalMad);
    const paid = moneyCents(row.paidMad);
    const refunded = moneyCents(row.refundedMad);
    const balance = total - paid + refunded;
    invoicedCents += total;
    collectedCents += paid - refunded;
    if (balance > 0n) outstandingCents += balance;
    return {
      id: row.id,
      label: `${row.invoiceReference} · ${row.customerName} · reste ${money(balance)} MAD`,
      invoiceReference: row.invoiceReference,
      customerName: row.customerName,
      balanceMad: money(balance),
    };
  }).filter((row) => moneyCents(row.balanceMad) > 0n);
  return available(unpaidItems.slice(0, 10), unpaidItems.length, {
    totals: {
      invoicedMad: money(invoicedCents),
      collectedMad: money(collectedCents),
      outstandingMad: money(outstandingCents),
      unpaidInvoices: unpaidItems.length,
      paidInvoices: invoiceRows.filter((row) => moneyCents(row.totalMad) - moneyCents(row.paidMad) + moneyCents(row.refundedMad) <= 0n).length,
      proformasTotal: Number(proformaRows[0]?.total || 0),
      proformasTotalMad: String(proformaRows[0]?.totalMad || '0.00'),
      proformasNeedingInvoice: Number(proformaRows[0]?.needingInvoice || 0),
    },
  });
}

async function loadVehicleDocuments(date) {
  const [rows, activeRows] = await Promise.all([
    query(`
      SELECT id, registration, make,
             DATE_FORMAT(insurance_expires_on, '%Y-%m-%d') AS insuranceExpiresOn,
             DATE_FORMAT(technical_inspection_expires_on, '%Y-%m-%d') AS technicalInspectionExpiresOn,
             DATE_FORMAT(vignette_expires_on, '%Y-%m-%d') AS vignetteExpiresOn
        FROM fleet_vehicles
       WHERE (insurance_expires_on IS NOT NULL AND insurance_expires_on <= DATE_ADD(?, INTERVAL 30 DAY))
          OR (technical_inspection_expires_on IS NOT NULL AND technical_inspection_expires_on <= DATE_ADD(?, INTERVAL 30 DAY))
          OR (vignette_expires_on IS NOT NULL AND vignette_expires_on <= DATE_ADD(?, INTERVAL 30 DAY))
       ORDER BY registration`, [date, date, date]),
    query(`SELECT COUNT(*) AS activeVehicles FROM fleet_vehicles WHERE status = 'active'`),
  ]);
  const items = [];
  let expired = 0;
  let expiring = 0;
  for (const row of rows) {
    for (const [type, expiresOn] of [['Assurance', row.insuranceExpiresOn], ['Visite technique', row.technicalInspectionExpiresOn], ['Vignette', row.vignetteExpiresOn]]) {
      if (!expiresOn || expiresOn > addDays(date, 30)) continue;
      const isExpired = expiresOn < date;
      if (isExpired) expired += 1;
      else expiring += 1;
      items.push({ id: `${row.id}-${type}`, label: `${row.registration} · ${type} · ${isExpired ? 'expiré' : 'à renouveler le ' + expiresOn}`, registration: row.registration, type, expiresOn, state: isExpired ? 'expired' : 'expiring' });
    }
  }
  return available(items.slice(0, 10), items.length, { totals: { activeVehicles: Number(activeRows[0]?.activeVehicles || 0), expired, expiring, alerts: expired + expiring } });
}

async function loadSummaries(year) {
  const [lines, maintenance] = await Promise.all([
    query(`
      SELECT MONTH(COALESCE(service_date, p.created_at)) AS month,
             COUNT(*) AS prestations,
             COALESCE(SUM(l.line_total_mad), 0.00) AS totalTtcMad,
             COALESCE(SUM(l.direct_cost_mad), 0.00) AS directCostsMad,
             COALESCE(SUM(l.margin_mad), 0.00) AS grossMarginMad
        FROM proforma_lines l JOIN proformas p ON p.id = l.proforma_id
       WHERE YEAR(COALESCE(l.service_date, p.created_at)) = ? AND l.prestation_status <> 'cancelled'
       GROUP BY MONTH(COALESCE(l.service_date, p.created_at)) ORDER BY month`, [year]),
    query(`
      SELECT MONTH(occurred_on) AS month, COALESCE(SUM(cost_mad), 0.00) AS maintenanceMad
        FROM fleet_maintenance WHERE YEAR(occurred_on) = ? GROUP BY MONTH(occurred_on)`, [year]),
  ]);
  const byMonth = new Map(monthRows(maintenance).map((row) => [row.month, row]));
  for (const row of lines) {
    const current = byMonth.get(Number(row.month)) || { month: Number(row.month), maintenanceMad: '0.00' };
    Object.assign(current, row, { month: Number(row.month) });
    byMonth.set(Number(row.month), current);
  }
  const months = monthRows([...byMonth.values()]);
  const totals = months.reduce((sum, row) => ({
    prestations: sum.prestations + Number(row.prestations || 0),
    totalTtcMad: moneyCents(sum.totalTtcMad) + moneyCents(row.totalTtcMad),
    directCostsMad: moneyCents(sum.directCostsMad) + moneyCents(row.directCostsMad),
    grossMarginMad: moneyCents(sum.grossMarginMad) + moneyCents(row.grossMarginMad),
    maintenanceMad: moneyCents(sum.maintenanceMad) + moneyCents(row.maintenanceMad),
  }), { prestations: 0, totalTtcMad: 0n, directCostsMad: 0n, grossMarginMad: 0n, maintenanceMad: 0n });
  return {
    year,
    months,
    totals: {
      prestations: totals.prestations,
      totalTtcMad: money(totals.totalTtcMad),
      directCostsMad: money(totals.directCostsMad),
      grossMarginMad: money(totals.grossMarginMad),
      maintenanceMad: money(totals.maintenanceMad),
      estimatedResultMad: money(totals.grossMarginMad - totals.maintenanceMad),
    },
  };
}

export async function getAdminDashboard({ permissions = [], now = new Date(), timezone = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE } = {}) {
  const canReadLeads = permissions.includes('*') || permissions.includes('leads.read');
  const canReadBookings = permissions.includes('*') || permissions.includes('bookings.read') || permissions.includes('calendar.read');
  const canReadFinance = permissions.includes('*') || permissions.includes('finance.read') || permissions.includes('reports.read');
  const canReadFleet = permissions.includes('*') || permissions.includes('fleet.read') || permissions.includes('reports.read');
  const date = todayInTimezone(now, timezone);
  const year = Number(date.slice(0, 4));
  const [newLeads, upcomingTrips, unpaidAmounts, vehicleDocuments, summaries] = await Promise.all([
    canReadLeads ? loadSection(async () => { const result = await listLeads({ status: 'new', page: 1, pageSize: 5 }); return available(result.leads, result.total); }, () => 'Les nouvelles demandes sont temporairement indisponibles.') : Promise.resolve(unavailable('Vous n’avez pas accès aux demandes.')),
    canReadBookings ? loadSection(async () => { const result = await listBookings({ from: date, to: addDays(date, 90), page: 1, pageSize: 5 }); return available(result.bookings, result.total); }, () => 'Les prochains voyages sont temporairement indisponibles.') : Promise.resolve(unavailable('Vous n’avez pas accès aux réservations.')),
    canReadFinance ? loadSection(() => loadFinance(year), () => 'Le suivi des paiements est temporairement indisponible.') : Promise.resolve(unavailable('Vous n’avez pas accès au suivi financier.')),
    canReadFleet ? loadSection(() => loadVehicleDocuments(date), () => 'Le suivi des documents des véhicules est temporairement indisponible.') : Promise.resolve(unavailable('Vous n’avez pas accès aux documents des véhicules.')),
    canReadFinance || canReadFleet ? loadSection(() => loadSummaries(year), () => 'Les synthèses financières sont temporairement indisponibles.') : Promise.resolve(unavailable('Vous n’avez pas accès aux synthèses.')),
  ]);
  return { date, year, newLeads, upcomingTrips, unpaidAmounts, vehicleDocuments, summaries };
}

export { addDays, monthRows };
