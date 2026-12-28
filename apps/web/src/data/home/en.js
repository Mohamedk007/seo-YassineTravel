import { IMG } from '@/data/images';

// The home page, part by part, top to bottom. /admin can reorder, hide,
// delete and add parts; `type` picks the layout used in pages/HomePage.jsx
// and `id` must stay unique (it keeps admin edits attached to the right part).
export const HOME_SECTIONS = [
	{
		id: 'hero', type: 'hero', hidden: false,
		title: 'Morocco, reimagined in pure luxury', highlight: 'reimagined',
		description: 'Bespoke private tours across the Sahara, imperial cities and Atlas Mountains - crafted by local experts, delivered with five-star care.',
		primaryCtaLabel: 'Book on WhatsApp', secondaryCtaLabel: 'Explore Tours',
		trustPoints: ['Fully private tours', 'No-obligation quote', 'Free cancellation options'],
		showLeadForm: true, leadFormTitle: 'Free Trip Quote', leadFormSubtitle: 'Personalised itinerary in 24 hours.',
		image: IMG.duneSunset, imageAlt: '',
	},
	{
		id: 'trust-summary', type: 'trustSummary', hidden: false, rating: '5.0',
		description: 'TripAdvisor', subdescription: '43 verified reviews', showAwards: true,
		benefits: [
			{ icon: 'ShieldCheck', title: '100% Private & Safe', text: 'Your own vehicle, vetted driver-guide and 24/7 concierge on every journey.' },
			{ icon: 'Sparkles', title: 'Handpicked Luxury', text: 'Five-star riads, boutique kasbahs and premium desert camps - never mass tourism.' },
			{ icon: 'HeartHandshake', title: 'Authentic & Local', text: 'Born-and-raised Moroccan guides who open doors ordinary tourists never see.' },
			{ icon: 'Award', title: 'Award-Winning Service', text: "TripAdvisor Travellers' Choice, 5.0/5 across 43 verified reviews." },
		],
	},
	{
		id: 'core-services', type: 'coreServices', hidden: false,
		eyebrow: 'Travel your way', title: 'Choose the right way to discover Morocco',
		description: 'From a smooth airport pickup to a fully tailor-made journey, we make every part of your Morocco trip simple.',
		services: [
			{ icon: 'Plane', category: 'Transfers', title: 'Airport transfers', text: 'Meet-and-greet, flight tracking and fixed-price private pickups.', routeKey: 'airportTransfers', linkLabel: 'Plan your transfer', image: IMG.rak, imageAlt: 'Private airport transfer in Morocco' },
			{ icon: 'Car', category: 'Transport', title: 'Private drivers', text: 'Comfortable vehicles and a trusted local driver for your itinerary.', routeKey: 'privateDrivers', linkLabel: 'Meet your driver', image: IMG.Driver, imageAlt: 'Private driver helping travellers in Morocco' },
			{ icon: 'Compass', category: 'Multi-day journeys', title: 'Private tours', text: 'Flexible multi-day journeys designed around your dates and interests.', routeKey: 'privateTours', linkLabel: 'Explore private tours', image: IMG.couple, imageAlt: 'Travellers on a private Morocco tour' },
			{ icon: 'Mountain', category: 'Experiences', title: 'Day trips', text: 'See more of Morocco from Marrakech, Fes, Casablanca and beyond.', routeKey: 'dayTrips', linkLabel: 'See day trips', image: IMG.aitBenhaddouVillage, imageAlt: 'Ait Ben Haddou day trip in Morocco' },
		],
	},
	{
		id: 'airport-transfer-guide', type: 'richText', hidden: false,
		eyebrow: 'Arrive with confidence', title: 'Airport transfers in Morocco, made simple',
		paragraphs: ['Book a private airport transfer with meet-and-greet service, flight tracking, an air-conditioned vehicle and a professional driver. We serve Marrakech, Casablanca, Agadir, Fes, Tangier and Rabat, with clear pickup instructions before you land.'],
		ctaLabel: 'See airport transfer options', ctaLink: '/airport-transfers',
	},
	{
		id: 'destination-explorer', type: 'destinationExplorer', hidden: false,
		eyebrow: 'Plan by place', title: 'Explore Morocco by destination',
		description: 'Start with the places that fit your trip, then connect them to private tours, day trips and airport transfers.',
		hubLabel: 'View all destinations',
		destinations: [
			{ name: 'Marrakech', slug: 'marrakech' }, { name: 'Merzouga Sahara', slug: 'merzouga-sahara' },
			{ name: 'Fes', slug: 'fes' }, { name: 'Chefchaouen', slug: 'chefchaouen' },
			{ name: 'Ait Benhaddou', slug: 'ait-benhaddou' }, { name: 'Atlas Mountains', slug: 'atlas-mountains' },
			{ name: 'Essaouira', slug: 'essaouira' }, { name: 'Agafay Desert', slug: 'agafay-desert' },
		],
	},
	{ id: 'awards-strip', type: 'awardsStrip', hidden: false },
	{ id: 'popular-tours', type: 'popularTours', hidden: false, eyebrow: 'Most Loved Journeys', title: 'Popular Morocco tours', ctaLabel: 'View all tours', featuredCount: 3 },
	{
		id: 'luxury', type: 'luxury', hidden: false, eyebrow: 'The Luxury Difference',
		title: 'Sleep under a Saharan sky, wrapped in five-star comfort',
		description: 'From private butler-served desert camps to hand-selected riads with rooftop dining, every stay is chosen for atmosphere, authenticity and impeccable service.',
		features: ['Private luxury desert camps', 'Five-star riads & kasbahs', 'Personal driver-guide', 'Spa hammams & fine dining', 'Hot-air balloon add-ons', 'Dedicated trip designer'],
		ctaLabel: 'Discover Luxury Tours', image: IMG.luxCamp, imageAlt: '',
	},
	{
		id: 'why-choose-us', type: 'whyChooseUs', hidden: false, eyebrow: 'Why Travellers Choose Us',
		title: 'Local roots. World-class standards.',
		description: 'We are a family-run Moroccan company with over 18 years of experience turning first-time visitors into lifelong friends and repeat travellers.',
		reasons: [
			{ title: 'Tailor-made itineraries', text: 'Every trip is designed around your interests, pace and budget - never off-the-shelf.' },
			{ title: 'Transparent, fair pricing', text: 'No hidden fees. Clear quotes from EUR600 to EUR3,500+ with best-value luxury.' },
			{ title: 'Fast WhatsApp replies', text: 'Real humans, real answers - usually within the hour, before and during your trip.' },
			{ title: '18+ years of expertise', text: 'Thousands of happy travellers from the US, UK, Canada, Australia and Europe.' },
		],
		stats: [{ value: '18+', label: 'Years experience' }, { value: '12k+', label: 'Happy travellers' }, { value: '5.0', label: 'Average rating' }],
		quoteText: 'Felt like family by day two.', quoteAuthor: 'Sarah, United States', image: IMG.guide, imageAlt: '',
	},
	{ id: 'testimonials', type: 'testimonials', hidden: false, eyebrow: 'Real Traveller Stories', title: 'Loved by travellers worldwide', featuredCount: 6 },
	{
		id: 'booking-process', type: 'bookingProcess', hidden: false, eyebrow: 'How It Works', title: 'Booking made effortless',
		steps: [
			{ number: '01', title: 'Share your dream', text: 'Tell us your dates, interests and budget via the form or WhatsApp.' },
			{ number: '02', title: 'Get a custom plan', text: 'Receive a tailor-made itinerary and transparent quote within 24 hours.' },
			{ number: '03', title: 'Refine together', text: 'We fine-tune every detail until your journey is exactly right.' },
			{ number: '04', title: 'Travel worry-free', text: 'Arrive to a warm welcome and full concierge support throughout.' },
		],
	},
	{ id: 'contact-banner', type: 'contactBanner', hidden: false, title: 'Talk to a real Morocco expert now', description: 'Have a question or want to lock in your dates? Message us on WhatsApp - we usually reply within the hour, seven days a week.', primaryCtaLabel: 'Chat on WhatsApp', showMap: true },
	{ id: 'lead-capture', type: 'leadCapture', hidden: false, eyebrow: 'Start Planning', title: 'Your bespoke Morocco journey begins here', description: 'Tell us a little about your dream trip and our local designers will craft a personalised, no-obligation itinerary - completely free.', points: ['Response within 24 hours', 'Transparent, all-in pricing', 'Flexible dates & full support'], image: IMG.riad, imageAlt: '' },
	{ id: 'faq', type: 'faq', hidden: false, eyebrow: 'Good To Know', title: 'Frequently asked questions', ctaLabel: 'See all FAQs' },
];
