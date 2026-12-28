import { presetCategories } from 'consentium';
import { CONTACT } from '@/data/contact';
import { getRoutePaths } from '@/data/route-config';

const ANALYTICS_CATEGORY = {
	...presetCategories.analytics,
	label: 'Analytics',
	description: 'Helps us understand which public pages are useful so we can improve the website.',
};

const ANALYTICS_CATEGORY_FR = {
	...presetCategories.analytics,
	label: 'Statistiques',
	description: 'Nous aide à comprendre quelles pages publiques sont utiles afin d’améliorer le site.',
};

const COMMON_COOKIES = [
	{
		name: 'yassine_travel_consent',
		type: 'localStorage',
		provider: 'Yassine Travel',
		purpose: 'Stores your cookie preference so the banner does not return on every page.',
		duration: 'Until cleared or the policy version changes',
		category: 'essential',
	},
];

const ANALYTICS_COOKIES = [
	{
		name: '_ga',
		type: 'Cookie',
		provider: 'Google Analytics',
		purpose: 'Distinguishes visitors for aggregated website usage statistics.',
		duration: '2 years',
		category: 'analytics',
	},
	{
		name: '_ga_*',
		type: 'Cookie',
		provider: 'Google Analytics',
		purpose: 'Maintains the analytics session and measures page visits.',
		duration: '2 years',
		category: 'analytics',
	},
];

export const CONSENT_COPY = {
	en: {
		banner: {
			regionLabel: 'Cookie consent',
			headline: 'Your privacy choices',
			body: '{product} uses essential storage to operate the site and, with your permission, analytics to understand how public pages are used. You can change your choice at any time.',
			policyLink: 'Cookie policy',
			acceptAll: 'Accept analytics',
			rejectAll: 'Reject analytics',
			customize: 'Customize',
			back: 'Back',
			savePreferences: 'Save preferences',
			essentialLabel: 'Essential',
			essentialDescription: 'Required for the site to work and to remember your privacy choice. Always on.',
			essentialAria: 'Essential storage, always on',
			saveError: 'We could not save your choice. Check that your browser allows storage and try again.',
		},
		settingsLink: { label: 'Cookie settings' },
	},
	fr: {
		banner: {
			regionLabel: 'Consentement aux cookies',
			headline: 'Vos choix de confidentialité',
			body: '{product} utilise un stockage essentiel au fonctionnement du site et, avec votre accord, des statistiques pour comprendre l’utilisation de ses pages publiques. Vous pouvez modifier votre choix à tout moment.',
			policyLink: 'Politique relative aux cookies',
			acceptAll: 'Accepter les statistiques',
			rejectAll: 'Refuser les statistiques',
			customize: 'Personnaliser',
			back: 'Retour',
			savePreferences: 'Enregistrer mes choix',
			essentialLabel: 'Essentiel',
			essentialDescription: 'Nécessaire au fonctionnement du site et à la mémorisation de votre choix de confidentialité. Toujours actif.',
			essentialAria: 'Stockage essentiel, toujours actif',
			saveError: 'Impossible d’enregistrer votre choix. Vérifiez que votre navigateur autorise le stockage puis réessayez.',
		},
		settingsLink: { label: 'Paramètres des cookies' },
	},
};

export function getConsentConfig(lang = 'en') {
	const isFrench = lang === 'fr';
	return {
		productName: 'Yassine Travel',
		contactEmail: CONTACT.email,
		storageKey: 'yassine_travel_consent',
		policyVersion: 1,
		routes: { cookies: getRoutePaths(lang).cookies },
		categories: [isFrench ? ANALYTICS_CATEGORY_FR : ANALYTICS_CATEGORY],
		cookies: isFrench
			? [
					{ ...COMMON_COOKIES[0], purpose: 'Enregistre votre choix de cookies afin que la bannière ne réapparaisse pas à chaque page.' },
					{ ...ANALYTICS_COOKIES[0], purpose: 'Distingue les visiteurs pour établir des statistiques agrégées d’utilisation du site.' },
					{ ...ANALYTICS_COOKIES[1], purpose: 'Conserve la session statistique et mesure les visites de pages.' },
			  ]
			: [...COMMON_COOKIES, ...ANALYTICS_COOKIES],
		processors: [
			{
				name: 'Google Analytics',
				purpose: isFrench ? 'Mesurer l’utilisation agrégée des pages publiques après consentement.' : 'Measure aggregated use of public pages after consent.',
				dataCategories: isFrench ? ['Pages consultées', 'Informations techniques du navigateur', 'Adresse IP traitée par Google'] : ['Pages viewed', 'Browser technical information', 'IP address processed by Google'],
				region: 'International',
				lawfulBasis: isFrench ? 'Consentement' : 'Consent',
				policyUrl: 'https://policies.google.com/privacy',
				gatedBy: 'analytics',
			},
		],
	};
}

export function getConsentCopy(lang = 'en') {
	return CONSENT_COPY[lang] || CONSENT_COPY.en;
}
