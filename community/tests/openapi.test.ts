import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

const communityRoot = path.resolve(__dirname, '..');
const spec = YAML.parse(
  fs.readFileSync(path.join(communityRoot, 'openapi.yaml'), 'utf8')
) as {
  openapi: string;
  info: { version: string; description: string };
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<string, { enum?: string[] }>;
    responses: Record<string, unknown>;
  };
};

function routePathsFromFs(dir: string, prefix = ''): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const segment = entry.name.replace(/^\[(.+)\]$/, '{$1}');
      results.push(...routePathsFromFs(path.join(dir, entry.name), `${prefix}/${segment}`));
    } else if (entry.name === 'route.ts') {
      results.push(prefix);
    }
  }
  return results;
}

describe('OpenAPI 3.1 contract', () => {
  it('is an OpenAPI 3.1 document for the production server', () => {
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.description).toContain('/api/v2');
    expect(spec.servers.map((server) => server.url)).toContain(
      'https://notchlyrics.mrr.my.id/community'
    );
  });

  it('documents every implemented API route and has no stale paths', () => {
    const implemented = routePathsFromFs(
      path.join(communityRoot, 'src', 'app', 'api', 'v1'),
      '/api/v1'
    ).sort();
    const documented = Object.keys(spec.paths).sort();
    expect(documented).toEqual(implemented);
    for (const routePath of documented) {
      const get = spec.paths[routePath].get as { operationId?: string; responses?: Record<string, unknown> };
      expect(get, `${routePath} has GET`).toBeTruthy();
      expect(get.operationId, `${routePath} operationId`).toBeTruthy();
      expect(get.responses?.['200'], `${routePath} has 200 response`).toBeTruthy();
    }
  });

  it('declares the uniform error codes and required query parameters', () => {
    expect(spec.components.schemas.ErrorCode.enum).toEqual([
      'unauthorized',
      'forbidden',
      'not_found',
      'validation_failed',
      'rate_limited',
      'conflict',
      'internal'
    ]);
    for (const name of ['ValidationError', 'NotFound', 'RateLimited', 'InternalError']) {
      expect(spec.components.responses[name]).toBeTruthy();
    }
    const lookupParams = (
      spec.paths['/api/v1/lyrics/lookup'].get as {
        parameters: Array<{ name: string; required?: boolean }>;
      }
    ).parameters;
    expect(lookupParams.find((param) => param.name === 'title')?.required).toBe(true);
    const exportParams = (
      spec.paths['/api/v1/lyrics/{id}/export'].get as {
        parameters: Array<{ name?: string; $ref?: string; required?: boolean; schema?: { enum?: string[] } }>;
      }
    ).parameters;
    const format = exportParams.find((param) => param.name === 'format');
    expect(format?.required).toBe(true);
    expect(format?.schema?.enum).toEqual(['lrc', 'yrc', 'json']);
    const searchParams = (
      spec.paths['/api/v1/tracks/search'].get as {
        parameters: Array<{ name: string; schema?: { minimum?: number; maximum?: number; default?: number } }>;
      }
    ).parameters;
    const limit = searchParams.find((param) => param.name === 'limit');
    expect(limit?.schema).toMatchObject({ minimum: 1, maximum: 50, default: 20 });
  });
});
