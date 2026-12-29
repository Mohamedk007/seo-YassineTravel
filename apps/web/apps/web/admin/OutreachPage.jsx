import React, { useRef, useState } from 'react';
import { api } from './api';

const FIELD_LABELS = {
  email: 'E-mail *',
  name: 'Nom',
  company: 'Société',
  country: 'Pays',
  type: 'Type',
  language: 'Langue',
  source: 'Source *',
  consent: 'Consentement',
  consentReason: 'Raison de contact',
};

const EMPTY_MAPPING = Object.fromEntries(Object.keys(FIELD_LABELS).map((field) => [field, '']));
const DEFAULT_CSV = [
  'email,name,company,source,consent',
  'contact@example.test,Samira,Atlas Voyages,partenaire,oui',
].join('\n');

function statusLabel(status) {
  return {
    simulated: 'Simulée',
    invalid: 'Rejetée',
    duplicate: 'Doublon',
    suppressed: 'Suppression',
  }[status] || status;
}

function statusClass(status) {
  return `adm-outreach-status adm-outreach-status-${status}`;
}

export function OutreachPage() {
  const fileInput = useRef(null);
  const [csvText, setCsvText] = useState(DEFAULT_CSV);
  const [columns, setColumns] = useState([]);
  const [mapping, setMapping] = useState(EMPTY_MAPPING);
  const [subject, setSubject] = useState('Bonjour {{name}}');
  const [body, setBody] = useState('Bonjour {{name}},\n\nNous vous contactons au sujet de votre activité.');
  const [fallbackName, setFallbackName] = useState('Madame, Monsieur');
  const [fallbackCompany, setFallbackCompany] = useState('votre entreprise');
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const loadFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      setCsvText(await file.text());
      setPreview(null);
      setResult(null);
    } catch (err) {
      setError(`Impossible de lire le fichier : ${err.message}`);
    }
  };

  const previewCsv = async () => {
    setBusy('preview');
    setError('');
    setResult(null);
    try {
      const data = await api.previewOutreach({ csvText });
      setPreview(data);
      setColumns(data.columns || []);
      setMapping({ ...EMPTY_MAPPING, ...data.mapping });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const simulate = async (event) => {
    event.preventDefault();
    setBusy('simulate');
    setError('');
    setResult(null);
    try {
      const data = await api.simulateOutreach({
        csvText,
        mapping,
        subject,
        body,
        fallbackName,
        fallbackCompany,
      });
      setResult(data);
      setPreview({ columns: data.columns, mapping: data.mapping, rowCount: data.summary.totalRows });
      setColumns(data.columns || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const updateMapping = (field, value) => setMapping((current) => ({ ...current, [field]: value }));

  return (
    <div className="adm-page">
      <header className="adm-toolbar">
        <div>
          <p className="adm-eyebrow">Prospection encadrée</p>
          <h2>Outreach</h2>
          <p className="adm-muted adm-small">Importer, contrôler et prévisualiser des contacts avant toute décision future.</p>
        </div>
        <span className="adm-outreach-mode">Mode simulation uniquement</span>
      </header>

      <div className="adm-alert adm-alert-warning" role="note">
        <strong>Aucun e-mail ne sera envoyé.</strong> Cette première version fonctionne uniquement avec des adresses fictives comme <strong>example.test</strong>, <strong>example.com</strong> ou <strong>example.org</strong>.
      </div>

      {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}

      <div className="adm-outreach-grid">
        <form className="adm-card adm-outreach-form" onSubmit={simulate}>
          <div className="adm-outreach-section-head">
            <div>
              <h3>1. Fichier de contacts</h3>
              <p className="adm-muted adm-small">CSV de 1 000 lignes maximum. Les adresses sont masquées dans le résultat.</p>
            </div>
            <button className="adm-btn adm-btn-small" type="button" onClick={() => fileInput.current?.click()}>Choisir un CSV</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={loadFile} />
          </div>
          <label className="adm-label" htmlFor="outreach-csv">Contenu CSV de test</label>
          <textarea id="outreach-csv" className="adm-input adm-outreach-csv" value={csvText} onChange={(event) => { setCsvText(event.target.value); setPreview(null); setResult(null); }} spellCheck={false} rows="8" />
          <button className="adm-btn" type="button" onClick={previewCsv} disabled={busy !== '' || !csvText.trim()}>{busy === 'preview' ? 'Lecture…' : 'Lire les colonnes'}</button>

          {columns.length ? <fieldset className="adm-outreach-mapping">
            <legend>2. Correspondance des colonnes</legend>
            <p className="adm-muted adm-small">Vérifiez les deux champs obligatoires avant la simulation.</p>
            {Object.entries(FIELD_LABELS).map(([field, label]) => <label className="adm-label" key={field}>{label}<select className="adm-input" value={mapping[field] || ''} onChange={(event) => updateMapping(field, event.target.value)}><option value="">Non utilisé</option>{columns.map((column) => <option value={column} key={column}>{column}</option>)}</select></label>)}
          </fieldset> : null}

          <fieldset className="adm-outreach-template">
            <legend>3. Modèle de message</legend>
            <p className="adm-muted adm-small">Variables autorisées : <strong>{'{{name}}'}</strong> et <strong>{'{{company}}'}</strong>. Les autres variables sont refusées.</p>
            <label className="adm-label" htmlFor="outreach-subject">Objet</label>
            <input id="outreach-subject" className="adm-input" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength="4000" />
            <label className="adm-label" htmlFor="outreach-body">Message</label>
            <textarea id="outreach-body" className="adm-input" value={body} onChange={(event) => setBody(event.target.value)} rows="7" maxLength="4000" />
            <div className="adm-outreach-fallbacks">
              <label className="adm-label" htmlFor="outreach-fallback-name">Nom si absent<input id="outreach-fallback-name" className="adm-input" value={fallbackName} onChange={(event) => setFallbackName(event.target.value)} maxLength="160" /></label>
              <label className="adm-label" htmlFor="outreach-fallback-company">Société si absente<input id="outreach-fallback-company" className="adm-input" value={fallbackCompany} onChange={(event) => setFallbackCompany(event.target.value)} maxLength="160" /></label>
            </div>
          </fieldset>

          <button className="adm-btn adm-btn-primary" type="submit" disabled={busy !== '' || !columns.length}>{busy === 'simulate' ? 'Simulation…' : 'Lancer la simulation'}</button>
        </form>

        <aside className="adm-card adm-outreach-side">
          <h3>Règles de sécurité</h3>
          <ul className="adm-outreach-rules">
            <li>Pas de SMTP, pas de worker et pas de file d’envoi.</li>
            <li>Les domaines réels sont refusés pendant le développement.</li>
            <li>Une source est obligatoire pour chaque contact.</li>
            <li>Les doublons et les adresses invalides sont signalés.</li>
            <li>Le résultat ne montre jamais l’adresse complète.</li>
          </ul>
          {preview ? <div className="adm-outreach-preview"><strong>Aperçu du fichier</strong><span>{preview.rowCount} ligne(s) · {preview.columns?.length || 0} colonne(s)</span><span>{preview.mapping?.email ? `E-mail : ${preview.mapping.email}` : 'E-mail : à mapper'}</span><span>{preview.mapping?.source ? `Source : ${preview.mapping.source}` : 'Source : à mapper'}</span></div> : <p className="adm-muted adm-small">Lisez les colonnes pour afficher le mapping automatique.</p>}
        </aside>
      </div>

      {result ? <section className="adm-card adm-outreach-results" aria-live="polite">
        <div className="adm-outreach-section-head"><div><h3>Résultat de la simulation</h3><p className="adm-muted adm-small">Identifiant : {result.simulationId}</p></div><span className="adm-outreach-mode">Aucun envoi</span></div>
        <div className="adm-outreach-summary">
          <div><strong>{result.summary.totalRows}</strong><span>Total</span></div>
          <div className="is-success"><strong>{result.summary.validCount}</strong><span>Simulées</span></div>
          <div className="is-warning"><strong>{result.summary.invalidCount}</strong><span>Rejetées</span></div>
          <div><strong>{result.summary.duplicateCount}</strong><span>Doublons</span></div>
          <div><strong>{result.summary.suppressedCount}</strong><span>Suppressions</span></div>
        </div>
        <div className="adm-table-scroll"><table className="adm-table adm-outreach-table"><thead><tr><th>Ligne</th><th>Adresse</th><th>État</th><th>Source</th><th>Objet rendu</th><th>Erreurs</th></tr></thead><tbody>{result.rows.map((row) => <tr key={row.rowNumber}><td>{row.rowNumber}</td><td>{row.email}</td><td><span className={statusClass(row.status)}>{statusLabel(row.status)}</span></td><td>{row.source || '—'}</td><td>{row.rendered?.subject || '—'}</td><td>{row.errors?.length ? row.errors.join(' ') : '—'}</td></tr>)}</tbody></table></div>
        <p className="adm-alert adm-alert-success">{result.warning}</p>
      </section> : null}
    </div>
  );
}
