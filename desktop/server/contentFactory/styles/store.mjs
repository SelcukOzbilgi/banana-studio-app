// Fork: "Kendi stillerim" (my styles). Saved styles live in the shared `records`
// table under their own collection, like the episode drafts (no new table, no
// schema change). The WebView reaches them only through these RPCs.
import { randomUUID } from 'node:crypto';
import { STYLE_LIMITS, STYLE_SCHEMA_VERSION, isSavedStyleId, sanitizeStyle } from '../../../../src/lib/contentFactory/styles.ts';

export const STYLES = 'content_factory_styles';
export const STYLE_RPCS = new Set(['list_content_factory_styles', 'save_content_factory_style', 'rename_content_factory_style', 'delete_content_factory_style']);

const failure = (code, message) => Object.assign(new Error(message), { code });
const transaction = (workspace, run) => {
  workspace.db.exec('BEGIN IMMEDIATE');
  try { const value = run(); workspace.db.exec('COMMIT'); return value; }
  catch (error) { workspace.db.exec('ROLLBACK'); throw error; }
};

export const listStyles = workspace => workspace.all(STYLES)
  .filter(row => row && row.schemaVersion === STYLE_SCHEMA_VERSION && isSavedStyleId(row.id))
  .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));

const nameTaken = (workspace, name, exceptId) => listStyles(workspace).some(row => row.id !== exceptId && row.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));

/** Creates a style (id "draft" or unknown) or overwrites the saved style with the same id. */
function save(workspace, args) {
  const checked = sanitizeStyle(args.p_style);
  if (!checked.ok) throw failure('CF_INVALID', checked.error);
  // A saved style is the user's own: a copied preset becomes "custom".
  const style = { ...checked.style, source: checked.style.source === 'preset' ? 'custom' : checked.style.source };
  return transaction(workspace, () => {
    const now = Date.now();
    const current = isSavedStyleId(style.id) ? workspace.get(STYLES, style.id) : null;
    if (current) {
      if (nameTaken(workspace, style.name, current.id)) throw failure('CF_CONFLICT', 'A style with this name already exists.');
      const next = { ...style, fit: null, schemaVersion: STYLE_SCHEMA_VERSION, createdAt: current.createdAt, updatedAt: Math.max(now, current.updatedAt + 1) };
      workspace.put(STYLES, next.id, next);
      return next;
    }
    const existing = listStyles(workspace);
    if (existing.length >= STYLE_LIMITS.saved) throw failure('CF_LIMIT', 'Too many saved styles.');
    if (nameTaken(workspace, style.name)) throw failure('CF_CONFLICT', 'A style with this name already exists.');
    // Newest first, even when two saves land in the same millisecond.
    const stamp = Math.max(now, (existing[0]?.updatedAt ?? 0) + 1);
    const next = { ...style, id: `style_${randomUUID()}`, fit: null, schemaVersion: STYLE_SCHEMA_VERSION, createdAt: stamp, updatedAt: stamp };
    workspace.put(STYLES, next.id, next);
    return next;
  });
}

function requireStyle(workspace, id) {
  if (!isSavedStyleId(id)) throw failure('CF_INVALID', 'Invalid style id.');
  const row = workspace.get(STYLES, id);
  if (!row || row.schemaVersion !== STYLE_SCHEMA_VERSION) throw failure('CF_NOT_FOUND', 'Style not found.');
  return row;
}

export function styleRpc(workspace, name, args = {}) {
  switch (name) {
    case 'list_content_factory_styles': return listStyles(workspace);
    case 'save_content_factory_style': return save(workspace, args);
    case 'rename_content_factory_style': {
      if (typeof args.p_name !== 'string') throw failure('CF_INVALID', 'A style needs a name.');
      return transaction(workspace, () => {
        const row = requireStyle(workspace, args.p_id);
        const checked = sanitizeStyle({ ...row, name: args.p_name });
        if (!checked.ok) throw failure('CF_INVALID', checked.error);
        if (nameTaken(workspace, checked.style.name, row.id)) throw failure('CF_CONFLICT', 'A style with this name already exists.');
        const next = { ...row, name: checked.style.name, updatedAt: Math.max(Date.now(), row.updatedAt + 1) };
        workspace.put(STYLES, row.id, next);
        return next;
      });
    }
    case 'delete_content_factory_style': {
      const row = requireStyle(workspace, args.p_id);
      workspace.db.prepare('DELETE FROM records WHERE collection=? AND id=?').run(STYLES, row.id);
      return true;
    }
    default: throw failure('CF_INVALID', 'Unknown Content Factory operation.');
  }
}
