import React from 'react';
import { useLocale } from '@/i18n/LocaleContext';
import { Page, Prose } from './page-shell';

export function Terms() {
	const lang = useLocale();
	const isFrench = lang === 'fr';
	return (
		<Page
			title={isFrench ? 'Conditions générales' : 'Terms and conditions'}
			subtitle={isFrench ? 'Informations légales pour les voyageurs qui réservent avec Yassine Travel.' : 'Legal information for travellers booking with Yassine Travel.'}
			crumb={isFrench ? 'Conditions générales' : 'Terms and conditions'}
			pageType="WebPage"
			breadcrumbItems={[{ routeKey: 'home' }, { routeKey: 'terms' }]}
		>
			<Prose>
				<h2>{isFrench ? 'Réservation et itinéraires' : 'Bookings and itineraries'}</h2>
				<p>{isFrench ? 'Les itinéraires, prestations et disponibilités sont confirmés après échange avec Yassine Travel. Une demande envoyée en ligne ne constitue pas une réservation définitive.' : 'Itineraries, services and availability are confirmed after you contact Yassine Travel. An online enquiry is not a final booking.'}</p>
				<h2>{isFrench ? 'Prix et paiement' : 'Prices and payment'}</h2>
				<p>{isFrench ? 'Les prix et modalités de paiement applicables sont communiqués avant confirmation. Toute facture ou facture proforma émise précise les montants et les conditions convenus.' : 'Applicable prices and payment terms are shared before confirmation. Any invoice or proforma invoice states the agreed amounts and conditions.'}</p>
				<h2>{isFrench ? 'Responsabilités du voyageur' : 'Traveller responsibilities'}</h2>
				<p>{isFrench ? 'Le voyageur doit fournir des informations exactes, respecter les exigences de voyage applicables et signaler rapidement toute modification nécessaire.' : 'Travellers must provide accurate information, comply with applicable travel requirements and promptly report any required changes.'}</p>
				<h2>Contact</h2>
				<p>{isFrench ? 'Pour toute question concernant ces conditions, contactez Yassine Travel avant de confirmer votre voyage.' : 'For questions about these terms, contact Yassine Travel before confirming your trip.'}</p>
			</Prose>
		</Page>
	);
}
