import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useConsentCategory } from 'consentium';

const GA_ID = 'G-DXMY8MHKCB';
const GA_SCRIPT_ID = 'ga-gtag';

function loadGoogleAnalytics() {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;
	if (window[`ga-disable-${GA_ID}`]) window[`ga-disable-${GA_ID}`] = false;

	window.dataLayer = window.dataLayer || [];
	if (typeof window.gtag !== 'function') {
		window.gtag = function gtag() {
			window.dataLayer.push(arguments);
		};
	}

	window.gtag('js', new Date());
	window.gtag('config', GA_ID, { send_page_view: false });

	if (!document.getElementById(GA_SCRIPT_ID)) {
		const script = document.createElement('script');
		script.id = GA_SCRIPT_ID;
		script.async = true;
		script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
		document.head.appendChild(script);
	}
}

function disableGoogleAnalytics() {
	if (typeof window === 'undefined') return;
	window[`ga-disable-${GA_ID}`] = true;
}

function trackPageView(pathname, search) {
	if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
	window.gtag('event', 'page_view', {
		page_path: pathname + search,
		page_location: window.location.href,
		page_title: document.title,
	});
}

export function Analytics() {
	const { pathname, search } = useLocation();
	const hasAnalyticsConsent = useConsentCategory('analytics');
	const lastTrackedLocation = useRef('');
	const locationKey = pathname + search;

	useEffect(() => {
		if (hasAnalyticsConsent) {
			loadGoogleAnalytics();
			if (lastTrackedLocation.current !== locationKey) {
				trackPageView(pathname, search);
				lastTrackedLocation.current = locationKey;
			}
		} else {
			disableGoogleAnalytics();
		}
	}, [hasAnalyticsConsent, locationKey, pathname, search]);

	return null;
}
