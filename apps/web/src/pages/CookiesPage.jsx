import React from 'react';
import { useLocale } from '@/i18n/LocaleContext';
import { Page, Prose } from './page-shell';
import { CookieDisclosureTable } from 'consentium';

export function Cookies() {
	const lang = useLocale();
	const isFrench = lang === 'fr';
	return (
		<Page
			title={isFrench ? 'Politique relative aux cookies' : 'Cookie policy'}
			subtitle={isFrench ? 'Les cookies et le stockage utilisés par Yassine Travel.' : 'The cookies and local storage used by Yassine Travel.'}
			crumb={isFrench ? 'Cookies' : 'Cookies'}
			pageType="WebPage"
			breadcrumbItems={[{ routeKey: 'home' }, { name: isFrench ? 'Cookies' : 'Cookies' }]}
		>
			<Prose>
				<h2>{isFrench ? 'Comment nous utilisons les cookies' : 'How we use cookies'}</h2>
				<p>{isFrench ? 'Yassine Travel utilise un stockage essentiel pour faire fonctionner le site et mémoriser votre choix. Les statistiques Google Analytics sont désactivées par défaut et ne sont chargées qu’après votre accord.' : 'Yassine Travel uses essential storage to operate the site and remember your choice. Google Analytics is disabled by default and loads only after you give permission.'}</p>
				<h2>{isFrench ? 'Vos choix' : 'Your choices'}</h2>
				<p>{isFrench ? 'Vous pouvez accepter ou refuser les statistiques dans la bannière, puis modifier votre choix à tout moment avec le lien Paramètres des cookies dans le pied de page.' : 'You can accept or reject analytics in the banner, then change your choice at any time using the Cookie settings link in the footer.'}</p>
				<h2>{isFrench ? 'Données et contact' : 'Data and contact'}</h2>
				<p>{isFrench ? 'Les statistiques, lorsqu’elles sont autorisées, sont traitées par Google Analytics. Pour toute question, contactez-nous à contact@yassinetravel.com.' : 'When enabled, analytics is processed by Google Analytics. For questions, contact us at contact@yassinetravel.com.'}</p>
				<CookieDisclosureTable
					labels={isFrench ? {
						cookiesHeading: 'Cookies et stockage local',
						cookieName: 'Nom',
						type: 'Type',
						provider: 'Fournisseur',
						purpose: 'Finalité',
						duration: 'Durée',
						category: 'Catégorie',
						processorsHeading: 'Sous-traitants tiers',
						processorName: 'Service',
						region: 'Région',
						lawfulBasis: 'Base légale',
						dataCategories: 'Données',
						policy: 'Politique',
						emptyCookies: 'Aucun cookie n’est déclaré dans la configuration.',
						emptyProcessors: 'Aucun sous-traitant n’est déclaré dans la configuration.',
					} : undefined}
				/>
			</Prose>
		</Page>
	);
}

