// One page title (2026-12-17): the owner did not want the name twice (top bar and page). A page's PageHead hands its
// title up to the top bar here; on computers the big heading in the page is hidden, on phones the top bar name is.
import { createContext } from 'react';

export const PageTitleCtx = createContext(null);
