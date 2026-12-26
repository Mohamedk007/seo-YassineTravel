import { listLeads } from './admin-leads.js';
import { listBookings } from './bookings.js';
import { todayInTimezone } from './calendar.js';

const DEFAULT_TIMEZONE = 'Africa/Casablanca';

function addDays(date, amount) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function available(items, total) {
  return { available: true, items, total };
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

export async function getAdminDashboard({ permissions = [], now = new Date(), timezone = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE } = {}) {
  const canReadLeads = permissions.includes('*') || permissions.includes('leads.read');
  const canReadBookings = permissions.includes('*') || permissions.includes('bookings.read') || permissions.includes('calendar.read');
  const date = todayInTimezone(now, timezone);

  const [newLeads, upcomingTrips] = await Promise.all([
    canReadLeads
      ? loadSection(
          async () => {
            const result = await listLeads({ status: 'new', page: 1, pageSize: 5 });
            return available(result.leads, result.total);
          },
          () => 'Les nouvelles demandes sont temporairement indisponibles.'
        )
      : Promise.resolve(unavailable('Vous n’avez pas accès aux demandes.')),
    canReadBookings
      ? loadSection(
          async () => {
            const result = await listBookings({ from: date, to: addDays(date, 90), page: 1, pageSize: 5 });
            return available(result.bookings, result.total);
          },
          () => 'Les prochains voyages sont temporairement indisponibles.'
        )
      : Promise.resolve(unavailable('Vous n’avez pas accès aux réservations.')),
  ]);

  return {
    date,
    newLeads,
    upcomingTrips,
    unpaidAmounts: unavailable('Le suivi des paiements n’est pas encore configuré dans la base actuelle.'),
    vehicleDocuments: unavailable('Le suivi des documents des véhicules n’est pas encore configuré dans la base actuelle.'),
  };
}

export { addDays };
