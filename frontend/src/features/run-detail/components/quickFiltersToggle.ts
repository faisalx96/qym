/**
 * The Items toolbar's Quick filters button on the run page (D11 B): the page-level Quick filters sidebar (RunReport)
 * gives the toolbar its open state and its toggle through this context.
 */
import { createContext, useContext } from 'react';

export interface QuickFiltersToggle {
  open: boolean;
  toggle: () => void;
}

const CLOSED: QuickFiltersToggle = { open: false, toggle: () => undefined };

export const QuickFiltersToggleContext = createContext<QuickFiltersToggle>(CLOSED);

export function useQuickFiltersToggle(): QuickFiltersToggle {
  return useContext(QuickFiltersToggleContext);
}
