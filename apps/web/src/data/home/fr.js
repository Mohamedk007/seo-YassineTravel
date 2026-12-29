import { IMG } from '@/data/images';

// Same structure as en.js (see the note there).
export const HOME_SECTIONS = [
	{
		id: 'hero', type: 'hero', hidden: false,
		title: 'Le Maroc, réinventé dans un luxe pur', highlight: 'réinventé',
		description: 'Circuits privés sur mesure à travers le Sahara, les villes impériales et les montagnes de l\'Atlas — conçus par des experts locaux, livrés avec un soin cinq étoiles.',
		primaryCtaLabel: 'Réserver sur WhatsApp', secondaryCtaLabel: 'Découvrir les circuits',
		trustPoints: ['Circuits entièrement privés', 'Devis sans engagement', 'Options d\'annulation gratuite'],
		showLeadForm: true, leadFormTitle: 'Devis de voyage gratuit', leadFormSubtitle: 'Itinéraire personnalisé sous 24 heures.', image: IMG.duneSunset, imageAlt: '',
	},
	{
		id: 'trust-summary', type: 'trustSummary', hidden: false, rating: '5,0', description: 'TripAdvisor', subdescription: '43 avis vérifiés', showAwards: true,
		benefits: [
			{ icon: 'ShieldCheck', title: '100% privé et sécurisé', text: 'Votre propre véhicule, un chauffeur-guide vérifié et une conciergerie 24/7 à chaque voyage.' },
			{ icon: 'Sparkles', title: 'Luxe soigneusement sélectionné', text: 'Riads cinq étoiles, kasbahs boutique et camps de désert haut de gamme — jamais de tourisme de masse.' },
			{ icon: 'HeartHandshake', title: 'Authentique et local', text: 'Des guides marocains nés et élevés au pays, qui ouvrent des portes que les touristes ordinaires ne voient jamais.' },
			{ icon: 'Award', title: 'Service primé', text: "TripAdvisor Travellers' Choice, 5,0/5 sur 43 avis vérifiés." },
		],
	},
	{
		id: 'core-services', type: 'coreServices', hidden: false, eyebrow: 'Voyagez à votre façon', title: 'Choisissez votre façon de découvrir le Maroc',
		description: 'Du transfert aéroport fluide au voyage entièrement sur mesure, nous simplifions chaque étape de votre séjour au Maroc.',
		services: [
			{ icon: 'Plane', category: 'Transferts', title: 'Transferts aéroport', text: 'Accueil personnalisé, suivi des vols et prise en charge privée à prix fixe.', routeKey: 'airportTransfers', linkLabel: 'Planifier votre transfert', image: IMG.rak, imageAlt: 'Transfert privé depuis un aéroport marocain' },
			{ icon: 'Car', category: 'Transport', title: 'Chauffeurs privés', text: 'Des véhicules confortables et un chauffeur local de confiance pour votre itinéraire.', routeKey: 'privateDrivers', linkLabel: 'Découvrir le service', image: IMG.Driver, imageAlt: 'Chauffeur privé aidant des voyageurs au Maroc' },
			{ icon: 'Compass', category: 'Circuits de plusieurs jours', title: 'Circuits privés', text: 'Des voyages de plusieurs jours flexibles, conçus selon vos dates et vos envies.', routeKey: 'privateTours', linkLabel: 'Voir les circuits privés', image: IMG.couple, imageAlt: 'Voyageurs lors d’un circuit privé au Maroc' },
			{ icon: 'Mountain', category: 'Expériences', title: 'Excursions à la journée', text: 'Découvrez davantage le Maroc depuis Marrakech, Fès, Casablanca et au-delà.', routeKey: 'dayTrips', linkLabel: 'Voir les excursions', image: IMG.aitBenhaddouVillage, imageAlt: 'Excursion à la journée à Aït Ben Haddou' },
		],
	},
	{
		id: 'airport-transfer-guide', type: 'richText', hidden: false,
		eyebrow: 'Arrivez en toute sérénité', title: 'Transferts aéroport au Maroc, en toute simplicité',
		paragraphs: ['Réservez un transfert aéroport privé avec accueil personnalisé, suivi du vol, véhicule climatisé et chauffeur professionnel. Nous desservons Marrakech, Casablanca, Agadir, Fès, Tanger et Rabat, avec des instructions de prise en charge claires avant votre arrivée.'],
		ctaLabel: 'Voir les options de transfert', ctaLink: '/transferts-aeroport',
	},
	{
		id: 'destination-explorer', type: 'destinationExplorer', hidden: false,
		eyebrow: 'Planifiez par destination', title: 'Explorez le Maroc selon vos envies',
		description: 'Commencez par les destinations adaptées à votre voyage, puis reliez-les à nos circuits privés, excursions et transferts aéroport.', hubLabel: 'Voir toutes les destinations',
		destinations: [
			{ name: 'Marrakech', slug: 'marrakech' }, { name: 'Merzouga Sahara', slug: 'merzouga-sahara' }, { name: 'Fès', slug: 'fes' }, { name: 'Chefchaouen', slug: 'chefchaouen' },
			{ name: 'Aït Benhaddou', slug: 'ait-benhaddou' }, { name: 'Montagnes de l’Atlas', slug: 'atlas-mountains' }, { name: 'Essaouira', slug: 'essaouira' }, { name: 'Désert d’Agafay', slug: 'agafay-desert' },
		],
	},
	{ id: 'awards-strip', type: 'awardsStrip', hidden: false },
	{ id: 'popular-tours', type: 'popularTours', hidden: false, eyebrow: 'Les voyages les plus appréciés', title: 'Circuits populaires au Maroc', ctaLabel: 'Voir tous les circuits', featuredCount: 3 },
	{
		id: 'luxury', type: 'luxury', hidden: false, eyebrow: 'La différence du luxe', title: 'Dormez sous un ciel saharien, enveloppé d\'un confort cinq étoiles',
		description: 'Des camps de désert privés avec service de majordome aux riads triés sur le volet avec restauration sur toit-terrasse, chaque séjour est choisi pour son atmosphère, son authenticité et son service irréprochable.',
		features: ['Camps de désert de luxe privés', 'Riads et kasbahs cinq étoiles', 'Chauffeur-guide personnel', 'Spa hammam et gastronomie', 'Options montgolfière', 'Concepteur de voyage dédié'], ctaLabel: 'Découvrir les circuits de luxe', image: IMG.luxCamp, imageAlt: '',
	},
	{
		id: 'why-choose-us', type: 'whyChooseUs', hidden: false, eyebrow: 'Pourquoi les voyageurs nous choisissent', title: 'Racines locales. Standards mondiaux.',
		description: 'Nous sommes une entreprise marocaine familiale avec plus de 18 ans d\'expérience, transformant les visiteurs de passage en amis pour la vie et en voyageurs fidèles.',
		reasons: [
			{ title: 'Itinéraires sur mesure', text: 'Chaque voyage est conçu selon vos centres d\'intérêt, votre rythme et votre budget — jamais standardisé.' },
			{ title: 'Tarification transparente et juste', text: 'Aucun frais caché. Devis clairs de 600€ à 3 500€+ avec un excellent rapport qualité-luxe.' },
			{ title: 'Réponses rapides sur WhatsApp', text: 'De vraies personnes, de vraies réponses — généralement en moins d\'une heure, avant et pendant votre voyage.' },
			{ title: 'Plus de 18 ans d\'expertise', text: 'Des milliers de voyageurs heureux venus des États-Unis, du Royaume-Uni, du Canada, d\'Australie et d\'Europe.' },
		],
		stats: [{ value: '18+', label: 'Années d\'expérience' }, { value: '12k+', label: 'Voyageurs satisfaits' }, { value: '5,0', label: 'Note moyenne' }], quoteText: 'On s\'est senti comme en famille dès le deuxième jour.', quoteAuthor: 'Sarah, États-Unis', image: IMG.guide, imageAlt: '',
	},
	{ id: 'testimonials', type: 'testimonials', hidden: false, eyebrow: 'Histoires de vrais voyageurs', title: 'Adoré par les voyageurs du monde entier', featuredCount: 6 },
	{ id: 'booking-process', type: 'bookingProcess', hidden: false, eyebrow: 'Comment ça marche', title: 'Réserver en toute simplicité', steps: [
		{ number: '01', title: 'Partagez votre rêve', text: 'Indiquez-nous vos dates, centres d\'intérêt et budget via le formulaire ou WhatsApp.' }, { number: '02', title: 'Recevez un plan sur mesure', text: 'Recevez un itinéraire personnalisé et un devis transparent sous 24 heures.' }, { number: '03', title: 'Affinons ensemble', text: 'Nous ajustons chaque détail jusqu\'à ce que votre voyage soit parfait.' }, { number: '04', title: 'Voyagez l\'esprit tranquille', text: 'Profitez d\'un accueil chaleureux et d\'une assistance conciergerie complète tout au long du séjour.' },
	] },
	{ id: 'contact-banner', type: 'contactBanner', hidden: false, title: 'Parlez à un vrai expert du Maroc dès maintenant', description: 'Une question ou envie de bloquer vos dates ? Écrivez-nous sur WhatsApp — nous répondons généralement en moins d\'une heure, 7 jours sur 7.', primaryCtaLabel: 'Discuter sur WhatsApp', showMap: true },
	{ id: 'lead-capture', type: 'leadCapture', hidden: false, eyebrow: 'Commencez à planifier', title: 'Votre voyage sur mesure au Maroc commence ici', description: 'Parlez-nous un peu de votre voyage de rêve et nos concepteurs locaux créeront un itinéraire personnalisé et sans engagement — entièrement gratuit.', points: ['Réponse sous 24 heures', 'Tarification transparente tout compris', 'Dates flexibles et assistance complète'], image: IMG.riad, imageAlt: '' },
	{ id: 'faq', type: 'faq', hidden: false, eyebrow: 'Bon à savoir', title: 'Questions fréquentes', ctaLabel: 'Voir toutes les FAQ' },
];
