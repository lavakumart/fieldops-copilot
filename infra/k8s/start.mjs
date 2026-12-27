/**
 * Starts the app on the Kubernetes cluster in Docker Desktop, in the right order. Safe to run again.
 * It uses the images of infra/compose/app.yml and the passwords in infra/compose/.env.
 *   node infra/k8s/start.mjs                    start, or restart with new images and settings
 *   node infra/k8s/start.mjs --copy-dev-data    the first time: also copy the development database
 * NAMESPACE picks another namespace, for example for a test.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const namespace = process.env.NAMESPACE || 'fieldops';
// Always this cluster, whatever kubectl points to at the moment.
const KUBECTL = ['--context', 'docker-desktop', '-n', namespace];
const APPS = ['api', 'mcp-server', 'ai-engine', 'web'];

function run(command, args, input) {
  const result = spawnSync(command, args, {
    input, encoding: 'utf8', stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'],
  });
  if (result.status !== 0) process.exit(1);
}
const kubectl = (...args) => run('kubectl', [...KUBECTL, ...args]);
/** Makes the object with kubectl and applies it, so an existing one is updated. The values are never printed. */
function apply(...create) {
  const made = spawnSync('kubectl', [...KUBECTL, 'create', ...create, '--dry-run=client', '-o', 'yaml'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (made.status !== 0) process.exit(1);
  // Server-side: a normal apply would keep a second copy of the secret in a note on the object.
  run('kubectl', [...KUBECTL, 'apply', '--server-side', '-f', '-'], made.stdout);
}

/** Waits for a job and prints its log. "kubectl wait" would not notice a failure until its time is up. */
async function finished(job) {
  // The job stops itself after 120 seconds.
  for (let seconds = 0; seconds < 150; seconds++) {
    const { stdout } = spawnSync('kubectl', [...KUBECTL, 'get', job, '-o', 'jsonpath={.status.conditions[?(@.status=="True")].type}'], { encoding: 'utf8' });
    if (/Complete|Failed/.test(stdout ?? '')) {
      spawnSync('kubectl', [...KUBECTL, 'logs', job], { stdio: 'inherit' });
      return stdout.includes('Complete');
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

apply('namespace', namespace);
apply('secret', 'generic', 'app-secrets', `--from-env-file=${path('../compose/.env')}`);
kubectl('apply', '-f', path('db.yaml'));
kubectl('rollout', 'status', 'statefulset/db', '--timeout=180s');
if (process.argv.includes('--copy-dev-data')) {
  run(process.execPath, [path('../compose/copy-dev-data.mjs'), '--kubernetes', namespace]);
}

// A finished job cannot be changed, so each start makes a new one.
kubectl('delete', 'job', 'setup', '--ignore-not-found');
kubectl('apply', '-f', path('setup-job.yaml'));
if (!(await finished('job/setup'))) {
  console.error('The database setup failed, so nothing else was started.');
  process.exit(1);
}

const running = spawnSync('kubectl', [...KUBECTL, 'get', 'deployment/web'], { stdio: 'ignore' }).status === 0;
for (const app of APPS) kubectl('apply', '-f', path(`${app}.yaml`));
// The image names stay the same, so only a restart picks up new images and settings.
if (running) kubectl('rollout', 'restart', ...APPS.map((app) => `deployment/${app}`));
for (const app of APPS) kubectl('rollout', 'status', `deployment/${app}`, '--timeout=180s');
console.log(`\nReady. To open the app: kubectl --context docker-desktop -n ${namespace} port-forward service/web 8081:3001`);
