import type { PrKind } from './config.ts';

/** Change names are `<item id>-<capability>`, for example `f07-identity-user-auth`. */
const CHANGE_PR = /^f\d+-\S+ - /;

export const prKind = (title: string): PrKind | null => {
  if (title === 'factory-bootstrap - scaffold') return 'scaffold';
  if (title === 'factory-bootstrap - inventory') return 'inventory';
  if (!CHANGE_PR.test(title)) return null;
  if (title.endsWith(' - requirements')) return 'requirements';
  if (title.endsWith(' - plan')) return 'plan';
  if (title.endsWith(' - archive')) return 'archive';
  return 'step';
};

/** Kinds whose sessions and gates see the legacy application: they extract requirements from it. */
export const LEGACY_AWARE: ReadonlySet<PrKind> = new Set(['inventory', 'requirements']);

/** The backlog item a factory pull request belongs to, for cost attribution. */
export const itemOf = (title: string): string | null => {
  if (title.startsWith('factory-bootstrap - ')) return 'bootstrap';
  const m = /^(f\d+)-/.exec(title);
  return m ? m[1].toUpperCase() : null;
};
