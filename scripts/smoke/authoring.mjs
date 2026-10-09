/** 登录后的写作接口验证；所有临时内容保持草稿，并在失败时同样清理。 */
import assert from 'node:assert/strict';

export async function validateAuthoring(api) {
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
      method: 'PUT', body: { slug: ' 草稿路径 ', tags: [tag.id] },
    });
    assert.equal(updated.status, 'draft');
    assert.equal(updated.slug, 'cao-gao-lu-jing');
    assert.deepEqual(updated.tags.map(({ id }) => id), [tag.id], 'inline-created tags must be usable immediately');
    await validateNavigation(api, cleanup, explicit.id);
  } catch (error) {
    validationError = error;
  }

  const cleanupErrors = [];
  for (const path of cleanup.reverse()) {
    try {
      await api(path, { method: 'DELETE' });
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
