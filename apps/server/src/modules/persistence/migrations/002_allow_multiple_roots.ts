export const migration = {
  version: 2,
  name: 'allow_multiple_roots',
  sql: `
DROP INDEX IF EXISTS idx_nodes_one_root_per_thread;
`
};
