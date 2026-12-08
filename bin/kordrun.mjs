#!/usr/bin/env node
// The `kordrun` executable of the private package: a thin entry point; the package root is found from this file.
import { main } from '../tools/cli/main.mjs';

main(process.argv.slice(2)).then(code => { process.exitCode = code ?? 0; }, error => {
  process.stderr.write('kordrun: unexpected failure (' + String(error?.code ?? error?.name ?? 'error').replace(/[^A-Za-z0-9_-]/g, '') + ')\n');
  process.exitCode = 1;
});
