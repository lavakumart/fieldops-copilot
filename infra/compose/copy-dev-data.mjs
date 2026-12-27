/**
 * Copies the development database (docker-compose.yml) into the empty database of app.yml,
 * so the manuals need no new embeddings. It only reads the development database.
 * Run it before the first start of the app: node infra/compose/copy-dev-data.mjs
 * With --kubernetes <namespace> it fills the database there instead: see infra/k8s/start.mjs.
 */
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const compose = (file) => ['compose', '-f', fileURLToPath(new URL(file, import.meta.url))];
// The development project keeps its own name when COMPOSE_PROJECT_NAME picks another app project.
const DEV = [...compose('docker-compose.yml'), '-p', 'fieldops-copilot'];
const APP = compose('app.yml');
const namespace = process.argv[2] === '--kubernetes' && process.argv[3];
const [command, ...inDatabase] = namespace
  ? ['kubectl', '--context', 'docker-desktop', '-n', namespace, 'exec', '-i', 'db-0', '--']
  : ['docker', ...APP, 'exec', '-T', 'db'];
const PSQL = [...inDatabase, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'fieldops'];

function run(command, args, capture) {
  const result = spawnSync(command, args, { stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'], encoding: 'utf8' });
  if (result.status !== 0) process.exit(1);
  return result.stdout?.trim();
}

if (!namespace) run('docker', [...APP, 'up', '-d', '--wait', 'db']);
if (run(command, [...PSQL, '-Atc', "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"], true) !== '0') {
  console.error('The app database already has tables. Nothing was copied.');
  process.exit(1);
}
// A dump does not contain roles. The setup job lets this one log in.
run(command, [...PSQL, '-c', `DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fieldops_ai') THEN CREATE ROLE fieldops_ai NOLOGIN; END IF;
END $$`]);

const dump = spawn('docker', [...DEV, 'exec', '-T', 'db', 'pg_dump', '-U', 'postgres', 'fieldops'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
// One transaction: a broken copy leaves the app database empty.
const load = spawn(command, [...PSQL, '--single-transaction', '-o', '/dev/null'], {
  stdio: ['pipe', 'inherit', 'inherit'],
});
const code = (child) => new Promise((resolve) => child.on('close', resolve));
const [dumped, loaded] = [code(dump), code(load)];
dump.stdout.on('data', (data) => load.stdin.write(data));
if ((await dumped) !== 0) {
  load.stdin.end('\nSELECT 1/0;\n'); // makes the load fail, so nothing is kept
  await loaded;
  console.error('The development database could not be read. Is it running?');
  process.exit(1);
}
load.stdin.end();
if ((await loaded) !== 0) process.exit(1);
console.log('Copied. The next start of the app replaces the passwords.');
