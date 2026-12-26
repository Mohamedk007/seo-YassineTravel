// Thin client for the /api/admin endpoints served by admin-server.js.

export class ApiError extends Error {
	constructor(message, { status, details, url } = {}) {
		super(message);
		this.status = status;
		this.details = details || [];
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
			url: data?.url,
		});
	}
	return data;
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
	listLeads: (params = {}) => {
		const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null));
		return request('GET', `/leads${search.toString() ? `?${search}` : ''}`);
	},
	listNotifications: (params = {}) => {
		const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null));
		return request('GET', `/notifications/outbox${search.toString() ? `?${search}` : ''}`);
	},
	getLead: (publicId) => request('GET', `/leads/${encodeURIComponent(publicId)}`),
	updateLeadStatus: (publicId, status) => request('PATCH', `/leads/${encodeURIComponent(publicId)}/status`, { status }),
	addLeadNote: (publicId, note) => request('POST', `/leads/${encodeURIComponent(publicId)}/notes`, { note }),
	assignLead: (publicId, staffUserId) => request('PATCH', `/leads/${encodeURIComponent(publicId)}/assignment`, { staffUserId }),
	listCustomers: (params = {}) => {
		const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null));
		return request('GET', `/customers${search.toString() ? `?${search}` : ''}`);
	},
	getCustomer: (publicId) => request('GET', `/customers/${encodeURIComponent(publicId)}`),
	listStaff: () => request('GET', '/staff'),
	listAudit: (params = {}) => {
		const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value !== undefined && value !== null));
		return request('GET', `/audit${search.toString() ? `?${search}` : ''}`);
	},
};
