import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const hub = 'https://hub.docker.com/v2';

export async function syncReadme(env, markdown, request = fetch, warn = console.warn) {
    if (!markdown.trim()) throw new Error('Пустой README');
    let token;
    let failed = false;
    for (const repo of [env.DOCKER_IMAGE_BACKEND, env.DOCKER_IMAGE_FRONTEND]) {
        const url = hub + '/repositories/' + repo;
        let stage = 'GET';
        const call = async (target, method, body, headers = {}) => {
            stage = method;
            const response = await request(target, {
                method, redirect: 'error', signal: AbortSignal.timeout(15000),
                headers: {'Content-Type': 'application/json', ...headers},
                body: JSON.stringify(body),
            });
            if (!response.ok) {
                warn('::warning::Docker Hub ' + repo + ' ' + method + ' HTTP ' + response.status);
                return null;
            }
            return response;
        };
        try {
            const current = await call(url, 'GET');
            if (!current) { failed = true; continue; }
            const {full_description: previous} = await current.json();
            if ((previous ?? '').trim() === markdown.trim()) continue;
            if (!token) {
                stage = 'POST /auth/token';
                const secret = env.HUB_PASSWORD;
                if (!env.HUB_USER || !secret) throw new Error();
                const auth = await call(hub + '/auth/token', 'POST', {identifier: env.HUB_USER, secret});
                if (!auth) return false;
                token = (await auth.json()).access_token;
                if (typeof token !== 'string' || !token) throw new Error();
            }
            const result = await call(url, 'PATCH', {full_description: markdown},
                {Authorization: 'Bearer ' + token});
            if (!result) failed = true;
        } catch {
            // Исключения и тела ответов могут содержать секреты.
            warn('::warning::Docker Hub ' + repo + ' ' + stage + ' failed');
            failed = true;
            if (!token && stage.startsWith('POST')) break;
        }
    }
    return !failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const body = await readFile(new URL('../../docs/dockerhub.md', import.meta.url), 'utf8');
    if (!await syncReadme(process.env, body)) process.exitCode = 1;
}
