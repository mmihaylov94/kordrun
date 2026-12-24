// GitHub.com transport for the manual release workflow. Never execute commands
// or trust an upload URL, response text or redirect with the workflow token.
import { createHash } from 'node:crypto';

const repository = '/repos/mmihaylov94/kordrun';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const validId = id => Number.isSafeInteger(id) && id > 0;
const binary = 'application/octet-stream';

export function github(token, request = fetch) {
  async function send(path, method = 'GET', body, download = false) {
    if (method !== 'GET' && !token) throw new Error('Missing workflow token.');
    const upload = Buffer.isBuffer(body);
    const origin = upload ? 'https://uploads.github.com' : 'https://api.github.com';
    const url = new URL(origin + repository + path);
    if (!url.pathname.startsWith(repository + '/')) throw new Error('Invalid repository path.');
    const headers = {
      Accept: download ? binary : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2026-03-10',
      'User-Agent': 'kordrun-release',
    };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = upload ? binary : 'application/json';
    const options = { method, headers, body: upload ? body : JSON.stringify(body), redirect: 'manual' };
    let response = await request(url.href, options);
    if (download && response.status === 302) {
      const location = new URL(response.headers.get('location'));
      if (!['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com'].includes(location.origin)
          || location.username || location.password) throw new Error('Unexpected asset redirect.');
      response = await request(location.href, { method: 'GET', redirect: 'manual' });
    }
    if (!response.ok) {
      throw Object.assign(new Error('GitHub ' + method + ' failed (HTTP ' + response.status + ').'), { status: response.status });
    }
    if (download) return Buffer.from(await response.arrayBuffer());
    try { return await response.json(); }
    catch { throw new Error('Invalid GitHub response.'); }
  }

  return {
    get: path => send(path),
    async list(path) {
      const values = [];
      const separator = path.includes('?') ? '&' : '?';
      for (let page = 1; ; page++) {
        const batch = await send(path + separator + 'per_page=100&page=' + page);
        if (!Array.isArray(batch)) throw new Error('Invalid GitHub list.');
        values.push(...batch);
        if (batch.length < 100) return values;
      }
    },
    create: fields => send('/releases', 'POST', fields),
    finish: (id, fields) => send('/releases/' + id, 'PATCH', fields),
    upload: (id, name, bytes) => send('/releases/' + id + '/assets?name=' + encodeURIComponent(name), 'POST', bytes),
    download: id => send('/releases/assets/' + id, 'GET', undefined, true),
  };
}

async function checkRefs(api, tag, sha) {
  try {
    await api.get('/git/ref/tags/' + tag);
    throw new Error('Release tag already exists.');
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const main = await api.get('/git/ref/heads/main');
  if (main.object?.sha !== sha) throw new Error('Main moved. Start a new preview.');
}

// GitHub can return CRLF for a draft body submitted with LF.
function sameBody(actual, expected) {
  return typeof actual === 'string' && typeof expected === 'string' &&
    !/\r(?!\n)/.test(actual) && !/\r(?!\n)/.test(expected) &&
    actual.replaceAll('\r\n', '\n') === expected.replaceAll('\r\n', '\n');
}

// A run marker can expose a changed tag, but never authorizes reuse by itself.
function hasRunMarker(body, runId) {
  if (typeof body !== 'string') return false;
  const marker = /(?:^|\n)<!-- kordrun run=([1-9]\d*) sums=[0-9a-f]{64} -->$/.exec(body);
  return marker !== null && marker[1] === runId;
}

function requireMatch(release, id, { body, ...fields }) {
  if (!validId(id) || release.id !== id || !sameBody(release.body, body) ||
      Object.entries(fields).some(([key, value]) => release[key] !== value)) {
    throw new Error('Conflicting or changed release. Review the existing version before proceeding.');
  }
}

// On retries check *all* existing files before uploading any missing one.
// A starter left by a failed request needs owner intervention. Never replace.
async function verifyRemote(api, id, assets) {
  const seen = new Set();
  for (const asset of await api.list('/releases/' + id + '/assets')) {
    const bytes = assets.get(asset.name);
    if (!bytes || seen.has(asset.name) || !validId(asset.id) || asset.state !== 'uploaded' || asset.size !== bytes.length ||
        (asset.digest != null && asset.digest !== 'sha256:' + sha256(bytes)) ||
        !bytes.equals(await api.download(asset.id))) {
      throw new Error('Unexpected, incomplete or changed asset. Review the draft using docs/RELEASE.md.');
    }
    seen.add(asset.name);
  }
  return seen;
}

// The caller supplies the verified buffers, including SHA256SUMS over the
// other five files. Retries must reproduce the exact bytes and original run.
export async function publishDraft({ api, tag, sha, runId, notes, assets }) {
  if (assets.size !== 6 || !assets.get('RELEASE_NOTES.md')?.equals(Buffer.from(notes))) {
    throw new Error('Expected the verified set of six release assets.');
  }
  const digest = sha256(assets.get('SHA256SUMS'));
  const complete = {
    draft: true, tag_name: tag, target_commitish: sha, prerelease: tag.includes('-'), name: tag,
    body: notes + '\n<!-- kordrun run=' + runId + ' sums=' + digest + ' -->',
  };
  const pending = {
    ...complete, name: 'INCOMPLETE — ' + tag,
    body: '**Incomplete draft. Do not publish. Retry the original run or follow docs/RELEASE.md.**\n\n' + complete.body,
  };
  const matches = (await api.list('/releases')).filter(release =>
    release.tag_name === tag || hasRunMarker(release.body, runId));
  if (matches.length > 1) throw new Error('Multiple releases for this tag or run.');
  if (matches.length && matches[0].tag_name !== tag) {
    throw new Error('Conflicting or missing tag for this run. Review the existing release before proceeding.');
  }
  await checkRefs(api, tag, sha);
  const release = matches[0] ?? await api.create(pending);
  const { id } = release;
  const finished = release.name === tag;
  const expected = finished ? complete : pending;
  requireMatch(release, id, expected);
  const refresh = async fields => {
    requireMatch(await api.get('/releases/' + id), id, fields);
    await checkRefs(api, tag, sha);
  };

  let seen = await verifyRemote(api, id, assets);
  if (!finished && seen.size < assets.size) {
    for (const [name, bytes] of assets) {
      if (seen.has(name)) continue;
      await refresh(pending);
      await api.upload(id, name, bytes);
    }
    seen = await verifyRemote(api, id, assets);
  }
  if (seen.size !== assets.size) throw new Error('Missing release assets. Do not publish.');
  await refresh(expected);
  if (!finished) {
    requireMatch(await api.finish(id, complete), id, complete);
  }
  return id;
}
