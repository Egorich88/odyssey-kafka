import test from 'node:test';
import assert from 'node:assert/strict';
import {syncReadme} from './dockerhub-readme.mjs';

const env = {
    DOCKER_IMAGE_BACKEND: 'test/backend', DOCKER_IMAGE_FRONTEND: 'test/frontend',
    HUB_USER: 'test', HUB_PASSWORD: 'dummy-secret',
};

function fixture(failure) {
    const calls = [], warnings = [];
    const saved = new Map();
    const run = () => syncReadme(env, 'new', async (url, options) => {
        const {method, body, headers} = options;
        const repo = url.split('/').pop();
        calls.push(method + ' ' + repo);
        if (failure === method + ' ' + repo) return new Response('dummy-secret', {status: 403});
        if (method === 'GET') return Response.json({full_description: saved.get(repo) ?? null});
        if (method === 'POST') {
            assert.deepEqual(JSON.parse(body), {identifier: 'test', secret: 'dummy-secret'});
            return Response.json({access_token: 'dummy-bearer'});
        }
        assert.equal(headers.Authorization, 'Bearer dummy-bearer');
        saved.set(repo, JSON.parse(body).full_description);
        return new Response(null, {status: 204});
    }, line => warnings.push(line));
    return {calls, warnings, saved, run};
}

test('Два README, один обмен токена, повтор без записи', async () => {
    const {calls, run, saved} = fixture();
    assert.equal(await run(), true);
    assert.deepEqual([...saved], [['backend', 'new'], ['frontend', 'new']]);
    assert.equal(calls.filter(c => c === 'POST token').length, 1);
    calls.length = 0;
    assert.equal(await run(), true);
    assert.deepEqual(calls, ['GET backend', 'GET frontend']);
});

for (const stage of ['GET backend', 'POST token', 'PATCH backend']) {
    test('HTTP 403 на ' + stage, async () => {
        const {calls, warnings, saved, run} = fixture(stage);
        assert.equal(await run(), false);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /^::warning::/);
        assert.match(warnings[0], new RegExp(stage.split(' ')[0] + ' HTTP 403'));
        assert.doesNotMatch(warnings[0], /dummy/);
        assert.equal(saved.has('backend'), false);
        assert.equal(saved.has('frontend'), stage !== 'POST token');
        if (stage === 'POST token') assert.deepEqual(calls, ['GET backend', 'POST token']);
    });
}

test('При сетевой ошибке не выводятся детали исключения', async () => {
    const warnings = [];
    assert.equal(await syncReadme(env, 'new', async () => {
        throw new Error(env.HUB_PASSWORD);
    }, w => warnings.push(w)), false);
    assert.doesNotMatch(warnings.join(' '), /dummy/);
});
