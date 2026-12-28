import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ConsentProvider, CookieBanner } from 'consentium';
import { getConsentConfig, getConsentCopy } from '@/data/consent';

function ConsentLink({ href, className, children }) {
	return <Link to={href} className={className}>{children}</Link>;
}

export function SiteConsentProvider({ lang, children }) {
	const config = useMemo(() => getConsentConfig(lang), [lang]);
	const copy = useMemo(() => getConsentCopy(lang), [lang]);
	return (
		<ConsentProvider config={config} copy={copy} linkComponent={ConsentLink}>
			{children}
			<CookieBanner />
		</ConsentProvider>
	);
}
