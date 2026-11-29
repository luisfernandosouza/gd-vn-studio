#!/usr/bin/env node
import { CLI_VERSION } from '../version.js';
import { runVnplugin } from '../vnplugin/cli.js';

const argv = process.argv.slice(2);
if (argv[0] === '--version' || argv[0] === '-v') console.log(CLI_VERSION);
else process.exitCode = await runVnplugin(argv);
