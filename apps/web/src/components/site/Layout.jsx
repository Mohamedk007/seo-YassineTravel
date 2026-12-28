import React, { useEffect } from 'react';
import { Footer } from './Footer';
import { Navbar } from './Navbar';
import { WhatsAppWidget } from './WhatsAppWidget';
import { useLocale } from '@/i18n/LocaleContext';

function trackWhatsAppClick(lang, href) {
	const payload = JSON.stringify({ locale: lang, landingPath: window.location.pathname, href });
	if (navigator.sendBeacon) {
		const accepted = navigator.sendBeacon('/api/public/whatsapp-clicks', new Blob([payload], { type: 'application/json' }));
		if (accepted) return;
	}
	void fetch('/api/public/whatsapp-clicks', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: payload,
		keepalive: true,
	}).catch(() => {});
}

export function Layout({ children, hideWhatsAppOnMobile = false }) {
	const lang = useLocale();

	useEffect(() => {
		const onClick = (event) => {
			const anchor = event.target.closest?.('a[href*="wa.me/"]');
			if (anchor) trackWhatsAppClick(lang, anchor.href);
		};
		document.addEventListener('click', onClick, true);
		return () => document.removeEventListener('click', onClick, true);
	}, [lang]);

	return (
		<div className="flex min-h-screen flex-col">
			<Navbar />
			<main className="flex-1">{children}</main>
			<Footer />
			<WhatsAppWidget hiddenOnMobile={hideWhatsAppOnMobile} />
		</div>
	);
}