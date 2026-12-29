import { DEFAULT_LANGUAGE } from '@/i18n/config';
// The localized route table lives in @/seo/sitemap because the build-time
// sitemap generator needs it too, and it must stay dependency-free for Node.
import { ROUTE_PATHS_BY_LANG, getRoutePathTable } from '@/seo/sitemap';

export function getRoutePaths(lang = DEFAULT_LANGUAGE) {
	return getRoutePathTable(lang);
}

// Builds a path for `routeKey` in `lang`, substituting `:slug` with params.slug.
export function getPath(routeKey, lang = DEFAULT_LANGUAGE, params = {}) {
	const pattern = getRoutePaths(lang)[routeKey];
	if (!pattern) return '/';
	return params.slug ? pattern.replace(':slug', params.slug) : pattern;
}

export const ROUTE_PATHS = ROUTE_PATHS_BY_LANG[DEFAULT_LANGUAGE];

// Keep the client and SSR route tables aligned while allowing each table to
// choose its own lazy or eager component imports.
export const CONTENT_PAGE_ROUTE_KEYS = ['about', 'destinations', 'blog', 'travelGuide', 'reviews', 'gallery', 'faq', 'contact', 'terms', 'cookies'];
export const SERVICE_PAGE_ROUTE_KEYS = ['customTours', 'airportTransfers', 'privateDrivers'];

export function getTourRouteLinks(lang = DEFAULT_LANGUAGE) {
	const P = getRoutePaths(lang);
	return [
		{ label: 'All Tours', labelKey: 'nav.allTours', to: P.tours },
		{ label: 'Luxury Tours', labelKey: 'nav.luxuryTours', to: P.luxuryTours },
		{ label: 'Private Tours', labelKey: 'nav.privateTours', to: P.privateTours },
		{ label: 'Desert Tours', labelKey: 'nav.desertTours', to: P.desertTours },
		{ label: 'Day Trips', labelKey: 'nav.dayTrips', to: P.dayTrips },
		{ label: 'Adventure Excursions', labelKey: 'nav.excursions', to: P.excursions },
		{ label: 'Guided City Tours', labelKey: 'nav.guidedTours', to: P.guidedTours },
		{ label: 'Custom Tours', labelKey: 'nav.customTours', to: P.customTours },
	];
}

export function getServiceRouteLinks(lang = DEFAULT_LANGUAGE) {
	const P = getRoutePaths(lang);
	return [
		{ label: 'Airport Transfers', labelKey: 'nav.airportTransfers', to: P.airportTransfers },
		{ label: 'Private Drivers', labelKey: 'nav.privateDrivers', to: P.privateDrivers },
		{ label: 'Custom Itineraries', labelKey: 'nav.customItineraries', to: P.customTours },
	];
}

export function getDestinationRouteLinks(lang = DEFAULT_LANGUAGE) {
	const P = getRoutePaths(lang);
	const labels = lang === 'fr'
		? ['Marrakech', 'Merzouga Sahara', 'Fès', 'Chefchaouen', 'Aït Benhaddou', 'Montagnes de l’Atlas', 'Essaouira', 'Désert d’Agafay']
		: ['Marrakech', 'Merzouga Sahara', 'Fes', 'Chefchaouen', 'Ait Benhaddou', 'Atlas Mountains', 'Essaouira', 'Agafay Desert'];
	const slugs = ['marrakech', 'merzouga-sahara', 'fes', 'chefchaouen', 'ait-benhaddou', 'atlas-mountains', 'essaouira', 'agafay-desert'];
	return [
		{ label: lang === 'fr' ? 'Toutes les destinations' : 'All destinations', labelKey: 'nav.allDestinations', to: P.destinations },
		...slugs.map((slug, index) => ({ label: labels[index], to: P.destinationDetail.replace(':slug', slug) })),
	];
}

export function getMoreRouteLinks(lang = DEFAULT_LANGUAGE) {
	const P = getRoutePaths(lang);
	return [
		{ label: 'Blog', labelKey: 'nav.blog', to: P.blog },
		{ label: 'Travel Guide', labelKey: 'nav.travelGuide', to: P.travelGuide },
		{ label: 'Reviews', labelKey: 'nav.reviews', to: P.reviews },
		{ label: 'Gallery', labelKey: 'nav.gallery', to: P.gallery },
		{ label: 'FAQ', labelKey: 'nav.faq', to: P.faq },
	];
}

export function getNav(lang = DEFAULT_LANGUAGE) {
	const P = getRoutePaths(lang);
	return [
		{ label: 'Home', labelKey: 'nav.home', to: P.home },
		{ label: 'About', labelKey: 'nav.about', to: P.about },
		{ label: 'Tours', labelKey: 'nav.tours', to: P.tours, children: getTourRouteLinks(lang) },
		{ label: 'Services', labelKey: 'nav.services', to: P.airportTransfers, children: getServiceRouteLinks(lang) },
		{ label: 'Destinations', labelKey: 'nav.destinations', to: P.destinations, children: getDestinationRouteLinks(lang) },
		{ label: 'More', labelKey: 'nav.more', to: P.blog, children: getMoreRouteLinks(lang) },
		{ label: 'Contact', labelKey: 'nav.contact', to: P.contact },
	];
}

export const NAV = getNav(DEFAULT_LANGUAGE);
export const TOUR_ROUTE_LINKS = getTourRouteLinks(DEFAULT_LANGUAGE);
export const SERVICE_ROUTE_LINKS = getServiceRouteLinks(DEFAULT_LANGUAGE);
export const DESTINATION_ROUTE_LINKS = getDestinationRouteLinks(DEFAULT_LANGUAGE);
export const MORE_ROUTE_LINKS = getMoreRouteLinks(DEFAULT_LANGUAGE);
