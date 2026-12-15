import test from 'node:test';
import assert from 'node:assert/strict';
import { DevshotApiError } from './lib/devshot-client.js';
import { createDevshotMcpServer, DEVSHOT_TOOL_NAMES, registerDevshotTools } from './lib/devshot-mcp.js';

function makeServer() {
  const tools = new Map();
  return {
    tools,
    registerTool(name, schema, handler) {
      tools.set(name, { schema, handler });
    },
  };
}

test('registerDevshotTools exposes the expected DevShot MCP tools', () => {
  const server = makeServer();
  const client = {
    request: async () => ({ ok: true }),
    requestApi: async () => ({ status: 200, body: { ok: true } }),
  };

  registerDevshotTools(server, client);

  assert.deepEqual([...server.tools.keys()], DEVSHOT_TOOL_NAMES);
});

test('createDevshotMcpServer instantiates the real MCP server with the registered tools', () => {
  const server = createDevshotMcpServer({
    client: {
      request: async () => ({ ok: true }),
      requestApi: async () => ({ status: 200, body: { ok: true } }),
    },
  });

  assert.ok(server);
});

test('list_vms forwards the optional source filter to the DevShot API', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { vms: [] };
    },
  };

  registerDevshotTools(server, client);
  const result = await server.tools.get('list_vms').handler({
    server_id: '11111111-1111-4111-8111-111111111111',
    source: 'pool',
  });

  assert.deepEqual(calls, [{
    path: '/api/servers/11111111-1111-4111-8111-111111111111/vms',
    init: { query: { source: 'pool' } },
  }]);
  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /"vms": \[\]/);
});

test('claim_vm only sends defined fields', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, vm: { name: 'pool-deadbeef' } };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('claim_vm').handler({
    storage: 'workspace-cache',
  });

  assert.deepEqual(calls, [{
    path: '/api/claim',
    init: {
      method: 'POST',
      body: { storage: 'workspace-cache' },
    },
  }]);
});

test('exec_vm maps command execution onto the VM exec API route', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, output: 'Linux' };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('exec_vm').handler({
    vm: 'pool-deadbeef',
    command: 'uname -s',
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/exec',
    init: {
      method: 'POST',
      body: { command: 'uname -s' },
    },
  }]);
});

test('list_api_endpoints returns the generated DevShot API catalog', async () => {
  const server = makeServer();
  const client = {
    async request() {
      return { ok: true };
    },
    async requestApi() {
      return { status: 200, body: { ok: true } };
    },
  };

  registerDevshotTools(server, client);
  const result = await server.tools.get('list_api_endpoints').handler({});

  assert.equal(result.isError, undefined);
  assert.ok(Array.isArray(result.structuredContent.endpoints));
  assert.ok(result.structuredContent.endpoints.length > 80);
  assert.ok(result.structuredContent.endpoints.some((endpoint) =>
    endpoint.path === '/api/servers/[id]/pool/base-image'
      && endpoint.methods.includes('POST')));
  // /api/workspaces/[id]/chat/[threadId]/send removed in 2240cbc (workspace
  // chat feature deletion) — assertion dropped to match the live catalog.
});

test('api_call maps arbitrary /api requests onto the generic API client', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request() {
      return { ok: true };
    },
    async requestApi(path, init) {
      calls.push({ path, init });
      return { status: 201, body: { id: 'workspace-1' } };
    },
  };

  registerDevshotTools(server, client);
  const result = await server.tools.get('api_call').handler({
    method: 'POST',
    path: '/api/workspaces',
    body: { name: 'Launch' },
  });

  assert.deepEqual(calls, [{
    path: '/api/workspaces',
    init: {
      method: 'POST',
      body: { name: 'Launch' },
    },
  }]);
  assert.deepEqual(result.structuredContent, {
    status: 201,
    body: { id: 'workspace-1' },
  });
});

test('api_call passes a listed DevShot model id to chat without modifying account settings', async () => {
  const server = makeServer();
  const id = 'devshot-m2.5-highspeed';
  const calls = [];
  registerDevshotTools(server, {
    async request() { throw new Error('unexpected request'); },
    async requestApi(path, init) {
      calls.push([path, init.method]);
      return { status: 200, body: init.method === 'GET' ? { data: [{ id }] } : { model: init.body.model } };
    },
  });
  const call = server.tools.get('api_call').handler;
  const list = await call({ method: 'GET', path: '/api/ai/models' });
  const result = await call({ method: 'POST', path: '/api/ai/chat/completions',
    body: { model: list.structuredContent.body.data[0].id, messages: [{ role: 'user', content: 'Hello' }] } });
  assert.equal(result.structuredContent.body.model, id);
  assert.deepEqual(calls, [['/api/ai/models', 'GET'], ['/api/ai/chat/completions', 'POST']]);
});

test('computer_use maps a typed action onto /api/vms/:vm/desktop/action', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, screenshotBase64: 'aGVsbG8=' };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('computer_use').handler({
    vm: 'pool-deadbeef',
    action: 'left_click',
    coordinate: [100, 200],
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/desktop/action',
    init: {
      method: 'POST',
      body: { action: 'left_click', coordinate: [100, 200] },
    },
  }]);
});

test('computer_use drops undefined fields from the request body', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('computer_use').handler({
    vm: 'pool-deadbeef',
    action: 'type',
    text: 'hello',
  });

  // Only `action` and `text` should appear; no coordinate/duration/etc.
  assert.deepEqual(calls[0].init.body, { action: 'type', text: 'hello' });
});

test('desktop_screenshot calls the action route with action=screenshot', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, screenshotBase64: 'aGVsbG8=' };
    },
  };

  registerDevshotTools(server, client);
  const result = await server.tools.get('desktop_screenshot').handler({
    vm: 'pool-deadbeef',
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/desktop/action',
    init: { method: 'POST', body: { action: 'screenshot' } },
  }]);
  assert.equal(result.structuredContent.screenshotBase64, 'aGVsbG8=');
});

test('android_use maps a typed action onto /api/vms/:vm/android/action (spec 057)', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, screenshotBase64: 'YWJj' };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('android_use').handler({
    vm: 'pool-deadbeef',
    action: 'left_click',
    coordinate: [540, 960],
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/android/action',
    init: {
      method: 'POST',
      body: { action: 'left_click', coordinate: [540, 960] },
    },
  }]);
});

test('android_use exposes the android-only back/home/recents helpers', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('android_use').handler({
    vm: 'pool-deadbeef',
    action: 'home',
  });
  await server.tools.get('android_use').handler({
    vm: 'pool-deadbeef',
    action: 'back',
  });

  assert.deepEqual(calls.map((c) => c.init.body), [
    { action: 'home' },
    { action: 'back' },
  ]);
});

test('android_screenshot calls the action route with action=screenshot', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, screenshotBase64: 'YWJj' };
    },
  };

  registerDevshotTools(server, client);
  const result = await server.tools.get('android_screenshot').handler({
    vm: 'pool-deadbeef',
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/android/action',
    init: { method: 'POST', body: { action: 'screenshot' } },
  }]);
  assert.equal(result.structuredContent.screenshotBase64, 'YWJj');
});

test('terminal_use routes a run action through /api/vms/:vm/terminal/action (spec 058)', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, paneCapture: 'fake-scrollback' };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('terminal_use').handler({
    vm: 'pool-deadbeef',
    action: 'run',
    text: 'ls -la',
    session_id: 'ai-1',
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/terminal/action',
    init: {
      method: 'POST',
      body: { action: 'run', text: 'ls -la', session_id: 'ai-1' },
    },
  }]);
});

test('browser_use navigate routes through /api/vms/:vm/browser/action (spec 058)', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, screenshotBase64: 'QUJD' };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('browser_use').handler({
    vm: 'pool-deadbeef',
    action: 'navigate',
    url: 'https://example.com',
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/browser/action',
    init: { method: 'POST', body: { action: 'navigate', url: 'https://example.com' } },
  }]);
});

test('application_use proxies a typed HTTP request (spec 058)', async () => {
  const server = makeServer();
  const calls = [];
  const client = {
    async request(path, init) {
      calls.push({ path, init });
      return { ok: true, status: 200, headers: {}, body: '{"ok":true}' };
    },
  };

  registerDevshotTools(server, client);
  await server.tools.get('application_use').handler({
    vm: 'pool-deadbeef',
    action: 'request',
    port: 8080,
    method: 'POST',
    path: '/api/echo',
    body: { hello: 'world' },
  });

  assert.deepEqual(calls, [{
    path: '/api/vms/pool-deadbeef/application/action',
    init: {
      method: 'POST',
      body: {
        action: 'request',
        port: 8080,
        method: 'POST',
        path: '/api/echo',
        body: { hello: 'world' },
      },
    },
  }]);
});

test('DevShot API failures are returned as MCP tool errors', async () => {
  const server = makeServer();
  const client = {
    async request() {
      throw new DevshotApiError('Forbidden', {
        status: 403,
        url: 'https://console.devshot.com/api/servers',
        details: { error: 'Forbidden' },
      });
    },
  };

  registerDevshotTools(server, client);
  const result = await server.tools.get('list_servers').handler({});

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /"status": 403/);
  assert.match(result.content[0].text, /"error": "Forbidden"/);
});


test('set_account_vip uses the same Console endpoint as the browser', async () => {
  const server = makeServer();
  const calls = [];
  const client = { async request(path, init) {
    calls.push({ path, init });
    return { ok: true, user_id: init.body.user_id, vip: init.body.vip };
  } };
  registerDevshotTools(server, client);
  const body = { user_id: 'a5e3a299-50f6-4165-a905-3d0c7c6590bb', vip: false };
  const result = await server.tools.get('set_account_vip').handler(body);
  assert.deepEqual(calls, [{ path: '/api/admin/vip-user', init: { method: 'POST', body } }]);
  assert.deepEqual(result.structuredContent, { ok: true, ...body });
});

test('uptime checks never forward a spending option and results use the same admin endpoint', async () => {
  const server = makeServer(), calls = [];
  registerDevshotTools(server, { async request(...args) { calls.push(args); return {}; } });
  await server.tools.get('check_uptime').handler({use_passes:true});
  await server.tools.get('get_uptime').handler({});
  assert.deepEqual(calls, [
    ['/api/admin/uptime', { method:'POST', body:{action:'check'} }],
    ['/api/admin/uptime'],
  ]);
});

test('abuse notices use the admin queue and its spam filter', async () => {
  const server = makeServer(), calls = [];
  registerDevshotTools(server, { async request(...args) { calls.push(args); return {}; } });
  await server.tools.get('list_abuse_notices').handler({view:'spam'});
  assert.deepEqual(calls, [['/api/admin/abuse-reports', {query:{view:'spam'}}]]);
});
