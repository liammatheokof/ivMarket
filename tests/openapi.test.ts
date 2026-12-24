import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const HTTP_METHODS = ['get', 'post', 'patch', 'put', 'delete'] as const;
type HttpMethod = (typeof HTTP_METHODS)[number];

/**
 * Préfixes de montage dans server.ts (montage sous /api/v1).
 * Les routeurs extras (catalogExtrasRouter, financeExtrasRouter,
 * ordersExtrasRouter) sont montés à la racine par leur routeur parent.
 */
const ROUTER_PREFIXES: Record<string, string> = {
  authRouter: '/auth',
  storefrontRouter: '/storefront',
  suppliersRouter: '/suppliers',
  settingsRouter: '/settings',
  usersRouter: '/users',
  portalsRouter: '/portals',
  proofsRouter: '/proofs',
  paymentsRouter: '/payments',
  paymentsWebhookRouter: '/payments/webhooks',
  receiptsRouter: '/receipts',
  receiptsPublicRouter: '/public/receipts',
};

function collectActualOperations(): string[] {
  const routesDir = join(rootDir, 'server/routes');
  const operations = new Set<string>();
  for (const file of readdirSync(routesDir).filter((name) => name.endsWith('.ts')).sort()) {
    const source = readFileSync(join(routesDir, file), 'utf8');
    // Déclarations mono-ligne comme multi-ligne, quotes simples ou doubles :
    // ignorer l'une de ces formes laissait des handlers invisibles au test
    // anti-dérive (c'était le cas de server/routes/payments.ts).
    const pattern = /(\w+Router)\.(get|post|patch|put|delete)\(\s*(['"])([^'"]*)\3/g;
    for (const match of source.matchAll(pattern)) {
      const [, routerVar, method, , routePath] = match as unknown as [string, string, HttpMethod, string, string];
      const prefix = ROUTER_PREFIXES[routerVar] ?? '';
      const suffix = routePath === '/' ? '' : routePath;
      const fullPath = `${prefix}${suffix}`.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      operations.add(`${method.toUpperCase()} ${fullPath}`);
    }
  }
  return [...operations].sort();
}

interface DocumentedPathBlock {
  path: string;
  block: string;
  methods: HttpMethod[];
}

function parseOpenApiPaths(): DocumentedPathBlock[] {
  const yaml = readFileSync(join(rootDir, 'docs/openapi.yaml'), 'utf8');
  const lines = yaml.split('\n');
  const pathsStart = lines.findIndex((line) => line === 'paths:');
  assert.ok(pathsStart >= 0, 'Section paths: introuvable dans docs/openapi.yaml');

  const blocks: DocumentedPathBlock[] = [];
  let current: DocumentedPathBlock | null = null;
  for (const line of lines.slice(pathsStart + 1)) {
    const pathMatch = /^ {2}(\/\S+):$/.exec(line);
    if (pathMatch) {
      current = { path: pathMatch[1], block: line, methods: [] };
      blocks.push(current);
      continue;
    }
    if (!current) continue;
    current.block += `\n${line}`;
    const methodMatch = /^ {4}(get|post|patch|put|delete):$/.exec(line);
    if (methodMatch) current.methods.push(methodMatch[1] as HttpMethod);
  }
  return blocks;
}

test('openapi.yaml — couvre exactement les routes définies dans server/routes', () => {
  const documented = parseOpenApiPaths()
    .flatMap((block) => block.methods.map((method) => `${method.toUpperCase()} ${block.path}`))
    .sort();
  const actual = collectActualOperations();

  const missing = actual.filter((op) => !documented.includes(op));
  const extra = documented.filter((op) => !actual.includes(op));
  assert.deepEqual(
    { missing, extra },
    { missing: [], extra: [] },
    'docs/openapi.yaml doit documenter chaque handler de server/routes (ni oubli, ni route fantôme)'
  );
  assert.ok(actual.length > 0, 'Aucune route détectée dans server/routes');
});

test('openapi.yaml — chaque paramètre de chemin est déclaré dans son bloc', () => {
  for (const { path, block } of parseOpenApiPaths()) {
    for (const paramMatch of path.matchAll(/\{([^}]+)\}/g)) {
      const param = paramMatch[1];
      assert.ok(
        block.includes(`- name: ${param}`),
        `Paramètre ${param} non déclaré pour le chemin ${path}`
      );
    }
  }
});

test('openapi.yaml — operationId uniques et complets', () => {
  const yaml = readFileSync(join(rootDir, 'docs/openapi.yaml'), 'utf8');
  const operationIds = [...yaml.matchAll(/^ {6}operationId: (\S+)$/gm)].map((m) => m[1]);
  assert.equal(
    new Set(operationIds).size,
    operationIds.length,
    'operationId en double dans docs/openapi.yaml'
  );
  assert.equal(
    operationIds.length,
    collectActualOperations().length,
    'Chaque opération documentée doit porter un operationId unique'
  );
});
