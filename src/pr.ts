import type { PrKind } from './config.ts';

export const prKind = (title: string): PrKind | null => {
  if (title.startsWith('factory-bootstrap - ')) return 'bootstrap';
  if (!/^migrate-f\d+-\S+ - /.test(title)) return null;
  if (title.endsWith(' - plan')) return 'plan';
  if (title.endsWith(' - archive')) return 'archive';
  return 'step';
};

/** The backlog item a factory pull request belongs to, for cost attribution. */
export const itemOf = (title: string): string | null => {
  if (title.startsWith('factory-bootstrap - ')) return 'bootstrap';
  const m = /^migrate-(f\d+)-/.exec(title);
  return m ? m[1].toUpperCase() : null;
};
