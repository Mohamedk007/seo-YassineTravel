// Thin client for the /api/admin endpoints served by admin-server.js.

export class ApiError extends Error {
	constructor(message, options = {}) {
		super(message);
		const { status, details, conflicts, url } = options;
		this.status = status;
		this.details = details || [];
		this.conflicts = conflicts || [];
		this.url = url || null;
	}
}

async function request(method, url, body, { raw = false } = {}) {
	// The custom header is the API's CSRF guard for every non-GET request.
	const headers = { 'X-Admin-Request': '1' };
	let payload;
	if (raw) {
		payload = body;
		headers['Content-Type'] = body?.type || 'application/octet-stream';
	} else if (body !== undefined) {
		headers['Content-Type'] = 'application/json';
		payload = JSON.stringify(body);
	}

	const response = await fetch(`/api/admin${url}`, { method, headers, body: payload, credentials: 'same-origin' });
	let data = null;
	try {
		data = await response.json();
	} catch {
		data = null;
	}
	if (!response.ok) {
		throw new ApiError(data?.error || `Request failed (${response.status})`, {
			status: response.status,
			details: data?.details,
			conflicts: data?.conflicts,
			url: data?.url,
		});
	}
	return data;
}

function queryString(params) {
	const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null));
	return search.toString() ? `?${search}` : '';
}

export const api = {
	session: () => request('GET', '/session'),
	login: (username, password) => request('POST', '/login', { username, password }),
	logout: () => request('POST', '/logout', {}),
	listContent: () => request('GET', '/content'),
	getContent: (key) => request('GET', `/content/${encodeURIComponent(key)}`),
	saveContent: (key, value) => request('PUT', `/content/${encodeURIComponent(key)}`, { value }),
	resetContent: (key) => request('DELETE', `/content/${encodeURIComponent(key)}`),
	listMedia: () => request('GET', '/media'),
	uploadMedia: (file) => request('POST', `/media?name=${encodeURIComponent(file.name)}`, file, { raw: true }),
	deleteMedia: (name) => request('DELETE', `/media/${encodeURIComponent(name)}`),
	listBackups: () => request('GET', '/backups'),
	restoreBackup: (name) => request('POST', `/backups/${encodeURIComponent(name)}/restore`, {}),
	importContent: (data) => request('POST', '/import', data),
	gitPush: (message) => request('POST', '/git/push', { message }),
	gitStatus: () => request('GET', '/git/status'),
	listDashboard: () => request('GET', '/dashboard'),
	search: (params = {}) => request('GET', `/search${queryString(params)}`),
	listFleet: () => request('GET', '/fleet'),
	updateFleetVehicle: (publicId, body) => request('PATCH', `/fleet/${encodeURIComponent(publicId)}`, body),
	addFleetMaintenance: (publicId, body) => request('POST', `/fleet/${encodeURIComponent(publicId)}/maintenance`, body),
	listLeads: (params = {}) => request('GET', `/leads${queryString(params)}`),
	createManualLead: (body) => request('POST', '/leads', body),
	listNotifications: (params = {}) => request('GET', `/notifications/outbox${queryString(params)}`),
	getLead: (publicId) => request('GET', `/leads/${encodeURIComponent(publicId)}`),
	updateLead: (publicId, body) => request('PATCH', `/leads/${encodeURIComponent(publicId)}`, body),
	updateLeadStatus: (publicId, status) => request('PATCH', `/leads/${encodeURIComponent(publicId)}/status`, { status }),
	addLeadNote: (publicId, note) => request('POST', `/leads/${encodeURIComponent(publicId)}/notes`, { note }),
	assignLead: (publicId, staffUserId) => request('PATCH', `/leads/${encodeURIComponent(publicId)}/assignment`, { staffUserId }),
	archiveLead: (publicId) => request('DELETE', `/leads/${encodeURIComponent(publicId)}`),
	archiveLeads: (publicIds) => request('POST', '/leads/archive', { publicIds }),
	createCustomer: (body) => request('POST', '/customers', body),
	updateCustomer: (publicId, body) => request('PATCH', `/customers/${encodeURIComponent(publicId)}`, body),
	deleteCustomer: (publicId, body) => request('DELETE', `/customers/${encodeURIComponent(publicId)}`, body),
	deleteCustomers: (publicIds, body) => request('DELETE', '/customers', { ...body, publicIds }),
	listProformas: (params = {}) => request('GET', `/proformas${queryString(params)}`),
	getProforma: (publicId) => request('GET', `/proformas/${encodeURIComponent(publicId)}`),
	createProforma: (body) => request('POST', '/proformas', body),
	deleteProforma: (publicId, body) => request('DELETE', `/proformas/${encodeURIComponent(publicId)}`, body),
	deleteProformas: (publicIds, body) => request('DELETE', '/proformas', { ...body, publicIds }),
	addProformaLine: (publicId, body) => request('POST', `/proformas/${encodeURIComponent(publicId)}/lines`, body),
	updateProformaLine: (publicId, linePublicId, body) => request('PATCH', `/proformas/${encodeURIComponent(publicId)}/lines/${encodeURIComponent(linePublicId)}`, body),
	deleteProformaLine: (publicId, linePublicId) => request('DELETE', `/proformas/${encodeURIComponent(publicId)}/lines/${encodeURIComponent(linePublicId)}`, {}),
	duplicateProformaLine: (publicId, linePublicId) => request('POST', `/proformas/${encodeURIComponent(publicId)}/lines/${encodeURIComponent(linePublicId)}/duplicate`, {}),
	markProformaPerformed: (publicId) => request('PATCH', `/proformas/${encodeURIComponent(publicId)}/performed`, {}),
	validateProforma: (publicId) => request('PATCH', `/proformas/${encodeURIComponent(publicId)}/validate`, {}),
	issueProformaPublicLink: (publicId, expiryDays) => request('POST', `/proformas/${encodeURIComponent(publicId)}/public-link`, { expiryDays }),
	revokeProformaPublicLink: (publicId) => request('DELETE', `/proformas/${encodeURIComponent(publicId)}/public-link`, {}),
	updateProformaStatus: (publicId, status) => request('PATCH', `/proformas/${encodeURIComponent(publicId)}/status`, { status }),
	listTaxRules: () => request('GET', '/tax-rules'),
	createTaxRule: (body) => request('POST', '/tax-rules', body),
	listInvoiceSequences: () => request('GET', '/invoice-sequences'),
	initializeInvoiceSequence: (body) => request('POST', '/invoice-sequences', body),
	listInvoices: (params = {}) => request('GET', `/invoices${queryString(params)}`),
	getInvoice: (publicId) => request('GET', `/invoices/${encodeURIComponent(publicId)}`),
	updateInvoiceStatus: (publicId, status) => request('PATCH', `/invoices/${encodeURIComponent(publicId)}/status`, { status }),
	deleteInvoice: (publicId, body) => request('DELETE', `/invoices/${encodeURIComponent(publicId)}`, body),
	deleteInvoices: (publicIds, body) => request('DELETE', '/invoices', { ...body, publicIds }),
	convertProformaToInvoice: (publicId) => request('POST', `/proformas/${encodeURIComponent(publicId)}/invoice`, {}),
	listPayments: (publicId) => request('GET', `/invoices/${encodeURIComponent(publicId)}/payments`),
	addPayment: (publicId, body) => request('POST', `/invoices/${encodeURIComponent(publicId)}/payments`, body),
	deletePayment: (invoicePublicId, paymentPublicId, body) => request('DELETE', `/invoices/${encodeURIComponent(invoicePublicId)}/payments/${encodeURIComponent(paymentPublicId)}`, body),
	listCustomers: (params = {}) => request('GET', `/customers${queryString(params)}`),
	getCustomer: (publicId) => request('GET', `/customers/${encodeURIComponent(publicId)}`),
	listStaff: () => request('GET', '/staff'),
	listAudit: (params = {}) => request('GET', `/audit${queryString(params)}`),
	listTourProducts: () => request('GET', '/catalog/tours'),
	listBookings: (params = {}) => request('GET', `/bookings${queryString(params)}`),
	getBooking: (publicId) => request('GET', `/bookings/${encodeURIComponent(publicId)}`),
	createBooking: (body) => request('POST', '/bookings', body),
	updateBookingStatus: (publicId, status, reason = '', overrideReason = '') => request('PATCH', `/bookings/${encodeURIComponent(publicId)}/status`, { status, reason, overrideReason }),
	replaceBookingResources: (publicId, resources, overrideReason = '') => request('PUT', `/bookings/${encodeURIComponent(publicId)}/resources`, { resources, overrideReason }),
	listCalendar: (params = {}) => request('GET', `/calendar${queryString(params)}`),
	previewOutreach: (body) => request('POST', '/outreach/preview', body),
	simulateOutreach: (body) => request('POST', '/outreach/simulate', body),
};
