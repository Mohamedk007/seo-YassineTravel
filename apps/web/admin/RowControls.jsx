import React from 'react';

export function SelectionCheckbox({ checked, onChange, label, disabled = false }) {
  return <input
    className="adm-row-checkbox"
    type="checkbox"
    checked={checked}
    onChange={onChange}
    aria-label={label}
    disabled={disabled}
    onClick={(event) => event.stopPropagation()}
  />;
}

export function RowActions({ onEdit, onDelete, canEdit = true, canDelete = true, deleteLabel = 'Supprimer', disabledReason = '' }) {
  return <div className="adm-row-actions" onClick={(event) => event.stopPropagation()}>
    <button
      className="adm-icon-btn"
      type="button"
      onClick={onEdit}
      disabled={!canEdit}
      aria-label="Modifier"
      title={canEdit ? 'Modifier' : disabledReason || 'Modification indisponible'}
    >
      <span aria-hidden="true">🖊</span>
    </button>
    <button
      className="adm-icon-btn adm-icon-btn-danger"
      type="button"
      onClick={onDelete}
      disabled={!canDelete}
      aria-label={deleteLabel}
      title={canDelete ? deleteLabel : disabledReason || 'Suppression indisponible'}
    >
      <span aria-hidden="true">🗑</span>
    </button>
  </div>;
}

export function SelectionToolbar({ selectedCount, onClear, children }) {
  if (!selectedCount) return null;
  return <div className="adm-selection-toolbar" role="region" aria-label="Actions groupées">
    <strong>{selectedCount} sélectionné{selectedCount > 1 ? 's' : ''}</strong>
    {children}
    <button className="adm-btn adm-btn-small" type="button" onClick={onClear}>Annuler la sélection</button>
  </div>;
}

export function selectAllState(items, selectedIds) {
  const ids = items.map((item) => String(item));
  const selected = ids.filter((id) => selectedIds.has(id));
  return { all: ids.length > 0 && selected.length === ids.length, some: selected.length > 0 && selected.length < ids.length };
}
