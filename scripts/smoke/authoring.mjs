/** 登录后的写作接口验证；所有临时内容保持草稿，并在失败时同样清理。 */
import assert from 'node:assert/strict';

export async function validateAuthoring(api, { origin, password }) {
  const cleanup = [];
  let validationError;
  try {
    const title = '中文标题';
    const preview = await api('admin/slug', { method: 'POST', body: { text: title } });
    assert.equal(preview.slug, 'zhong-wen-biao-ti');
    const mixed = await api('admin/slug', { method: 'POST', body: { text: 'Rust笔记2026' } });
    assert.equal(mixed.slug, 'rust-bi-ji-2026');

    const automatic = await api('admin/posts', {
      method: 'POST', body: { title }, status: 201,
    });
    cleanup.push(`admin/posts/${automatic.id}`);
    assert.equal(automatic.status, 'draft');
    assert.equal(automatic.slug, preview.slug, 'saving and previewing must share the same Chinese slug algorithm');

    const explicit = await api('admin/posts', {
      method: 'POST', body: { title: 'Explicit authoring smoke draft', slug: ` ${title} ` }, status: 201,
    });
    cleanup.push(`admin/posts/${explicit.id}`);
    assert.equal(explicit.status, 'draft');
    assert.equal(explicit.slug, `${preview.slug}-2`, 'explicit Chinese paths must normalize before uniqueness checks');

    const duplicate = await api('admin/posts', {
      method: 'POST', body: { title }, status: 201,
    });
    cleanup.push(`admin/posts/${duplicate.id}`);
    assert.equal(duplicate.status, 'draft');
    assert.equal(duplicate.slug, `${preview.slug}-3`, 'repeated titles must receive the next available suffix');

    const tag = await api('admin/tags', {
      method: 'POST', body: { name: '中文标签' }, status: 201,
    });
    cleanup.push(`admin/tags/${tag.id}`);
    assert.equal(tag.name, '中文标签');
    assert.equal(tag.slug, 'zhong-wen-biao-qian');
    const updated = await api(`admin/posts/${explicit.id}`, {
      method: 'PUT', revision: explicit.revision, body: { slug: ' 草稿路径 ', tags: [tag.id] },
    });
    assert.equal(updated.status, 'draft');
    assert.equal(updated.slug, 'cao-gao-lu-jing');
    assert.deepEqual(updated.tags.map(({ id }) => id), [tag.id], 'inline-created tags must be usable immediately');
    await validateConcurrentEdits(api, { origin, password, draft: updated });
    await validateNavigation(api, cleanup, explicit.id);
  } catch (error) {
    validationError = error;
  }

  const cleanupErrors = [];
  for (const path of cleanup.reverse()) {
    try {
      // Navigation ordering and taxonomy changes also advance draft revisions.
      const revision = path.startsWith('admin/posts/') ? (await api(path)).revision : undefined;
      await api(path, { method: 'DELETE', revision });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (cleanupErrors.length) {
    throw new AggregateError(
      [...(validationError ? [validationError] : []), ...cleanupErrors],
      'Authoring smoke could not clean up all temporary drafts and tags',
    );
  }
  if (validationError) throw validationError;
}

/** Distinct login sessions keep the same old revision while racing one SQLite row. */
async function validateConcurrentEdits(api, { origin, password, draft }) {
  const login = async () => {
    const response = await fetch(`${origin}/api/admin/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie, 'independent login should issue a session cookie');
    return cookie;
  };
  const first = await login();
  const second = await login();
  assert.notEqual(first, second);
  const path = `admin/posts/${draft.id}`;
  const write = (cookie, title) => fetch(`${origin}/api/${path}`, {
    method: 'PUT',
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'If-Match': `"${draft.revision}"` },
    body: JSON.stringify({ title }),
    signal: AbortSignal.timeout(10000),
  });
  const responses = await Promise.all([write(first, 'CAS smoke session A'), write(second, 'CAS smoke session B')]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 412]);
  const winner = await responses.find((response) => response.status === 200).json();
  assert.ok(winner.revision > draft.revision);
  assert.deepEqual(await api(path), winner, 'a losing stale write must not change the winner snapshot');
}

/** 使用真实 HTTP 接口检查完整顺序提交和拒绝后的顺序保留。 */
async function validateNavigation(api, cleanup, articleId) {
  const initial = (await api('admin/pages')).pages;
  const drafts = [];
  for (const title of ['Navigation smoke A', 'Navigation smoke B', 'Navigation smoke C']) {
    const page = await api('admin/posts', { method: 'POST', body: { title, is_page: true }, status: 201 });
    cleanup.push(`admin/posts/${page.id}`);
    drafts.push(page.id);
  }
  const ids = [...drafts].reverse().concat(initial.map((page) => page.id));
  const reordered = (await api('admin/pages/reorder', { method: 'POST', body: { ids } })).pages;
  assert.deepEqual(reordered.map((page) => page.id), ids);
  assert.deepEqual(reordered.map((page) => page.nav_order), ids.map((_id, index) => index));
  assert.ok(reordered.filter((page) => drafts.includes(page.id)).every((page) => page.status === 'draft'));
  for (const invalid of [ids.slice(1), [ids[0], ...ids.slice(0, -1)], [articleId, ...ids.slice(1)]]) {
    await api('admin/pages/reorder', { method: 'POST', body: { ids: invalid }, status: 400 });
    assert.deepEqual((await api('admin/pages')).pages.map((page) => page.id), ids, 'rejected ordering must not partially update');
  }
}
