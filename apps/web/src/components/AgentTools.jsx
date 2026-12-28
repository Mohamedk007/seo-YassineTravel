import { useEffect } from 'react';

let registered = false;

const TOOL_NAME = 'search_yassine_travel';

async function searchContent({ query = '', maxResults = 5 } = {}) {
	const q = String(query).trim().toLowerCase();
	if (!q) return { content: [{ type: 'text', text: 'Provide a query to search Yassine Travel content.' }] };

	const response = await fetch('/llms.txt', { headers: { Accept: 'text/plain' } });
	if (!response.ok) throw new Error('The public content index is unavailable.');
	const lines = (await response.text()).split('\n').filter((line) => line.startsWith('- [') && line.includes(']('));
	const matches = lines.filter((line) => line.toLowerCase().includes(q)).slice(0, Math.min(10, Math.max(1, Number(maxResults) || 5)));
	const text = matches.length
		? matches.join('\n')
		: 'No matching public page was found. Try a broader query such as Sahara, Marrakech, airport transfer or destination.';
	return { content: [{ type: 'text', text }] };
}

export function AgentTools() {
	useEffect(() => {
		if (registered || typeof navigator === 'undefined' || !navigator.modelContext?.registerTool) return undefined;

		const registration = navigator.modelContext.registerTool({
			name: TOOL_NAME,
			description: 'Search Yassine Travel public Morocco tours, destinations, airport transfers and blog pages. Read-only.',
			inputSchema: {
				type: 'object',
				properties: {
					query: { type: 'string', description: 'Public travel topic or page title to search for.' },
					maxResults: { type: 'integer', minimum: 1, maximum: 10, description: 'Maximum number of matching pages.' },
				},
				required: ['query'],
				additionalProperties: false,
			},
			execute: searchContent,
		});
		registered = true;

		return () => {
			if (typeof registration?.unregister === 'function') registration.unregister();
			registered = false;
		};
	}, []);

	return null;
}
