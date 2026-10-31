import React, { Suspense, lazy } from 'react';
import { useFactoryUi } from '../../services/contentFactoryService';

// The panel's code loads only when it is first opened.
const ContentFactoryPanel = lazy(() => import('./ContentFactoryPanel'));

/** Fork: mounts the Content Factory overlay above the gallery while it is open.
 * The gallery and composer stay mounted underneath, so their state survives. */
export function ContentFactoryHost() {
  const { open } = useFactoryUi();
  if (!open) return null;
  return <Suspense fallback={null}><ContentFactoryPanel /></Suspense>;
}
