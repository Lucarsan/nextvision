import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreFixture } from './helpers/store-fixture.js';

// Central: corrigir o nome cadastral da loja (Audace Aquiraz · Brisa, 05/12/2026).
test('central: renomear a loja', { skip: process.env.TEST_DATABASE_URL ? false : 'Set TEST_DATABASE_URL' }, async () => {
  const f = await createStoreFixture();
  try {
    const { api, tenant, masterToken, ownerToken, request } = f;
    const r = await api('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { name: 'Audace Joias Aquiraz · Brisa' } });
    assert.equal(r.name, 'Audace Joias Aquiraz · Brisa');
    assert.equal((await request('/master/tenants/' + tenant, { method: 'PATCH', token: masterToken, body: { name: ' ' } })).status, 400);
    assert.equal((await request('/master/tenants/' + tenant, { method: 'PATCH', token: ownerToken, body: { name: 'Outro' } })).status, 403);
  } finally { await f.cleanup(); }
});
