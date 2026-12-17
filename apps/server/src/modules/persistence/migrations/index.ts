import { migration as initialSchema } from './001_init.js';
import { migration as allowMultipleRoots } from './002_allow_multiple_roots.js';

export const migrations = [initialSchema, allowMultipleRoots];
