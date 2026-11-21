/** Real browser smoke against the existing isolated, published sample site. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { checkArticlePalette, checkDarkroomPalette, siteChrome } from './reader-theme.mjs';
import { checkSourceWidth, checkWriterAlignment } from './writer-layout.mjs';

const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { chromium, webkit, devices } = require('playwright');
const profiles = [
  [chromium, 'Chromium desktop', { viewport: { width: 1440, height: 900 } }],
  [chromium, 'Chromium narrow desktop/resized', { viewport: { width: 320, height: 700 } }],
  [chromium, 'Android phone', devices['Pixel 7']],
  [webkit, 'WebKit desktop', { viewport: { width: 1280, height: 900 } }],
  [webkit, 'iPhone portrait', devices['iPhone 15']],
  [webkit, 'iPad portrait', devices['iPad (gen 7)']],
  [webkit, 'iPad landscape', devices['iPad (gen 7) landscape']],
];

async function noPageOverflow(page) {
  const widths = await page.evaluate(() => ({
    actual: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }));
  // clientWidth excludes a traditional vertical scrollbar; innerWidth includes it.
  assert.ok(widths.actual <= widths.viewport + 1 && widths.viewport <= page.viewportSize().width + 1,
    `${new URL(page.url()).pathname}: page overflow ${JSON.stringify(widths)}`);
}

async function publicFlow(page, origin, relatedSlug, relatedTitle, press, touch) {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(origin);
  const homeChrome = await siteChrome(page);
  const nav = page.getByRole('navigation', { name: '站点导航' });
  assert.equal(await nav.getByRole('link', { name: '首页' }).getAttribute('aria-current'), 'page');
  if (!touch) {
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').getAttribute('href'), '#main-content');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'main-content');
  }
  await noPageOverflow(page);
  if (touch) {
    const targets = await nav.getByRole('link').evaluateAll(links => links.map(link => {
      const { width, height } = link.getBoundingClientRect();
      return { text: link.textContent, width, height };
    }));
    assert.ok(targets.every(({ width, height }) => width >= 44 && height >= 44),
      'site navigation targets too small: ' + JSON.stringify(targets));
  }
  await press(nav.getByRole('link', { name: '分类', exact: true }));
  await page.waitForURL('**/categories/');
  await press(page.getByRole('main').getByRole('link', { name: /Technical/ }));
  await page.waitForURL('**/categories/technical/');
  await noPageOverflow(page);
  await press(page.getByRole('main').getByRole('link', { name: 'Integration', exact: true }));
  await page.getByRole('heading', { name: 'Integration', exact: true }).waitFor();
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), `${origin}/posts/integration/`);
  await press(page.getByRole('navigation', { name: '相关阅读' }).getByRole('link', { name: relatedTitle, exact: true }));
  await page.waitForURL(`**/posts/${relatedSlug}/`);
  await page.getByRole('heading', { name: '手机阅读' }).waitFor();
  assert.deepEqual(await siteChrome(page), homeChrome, 'articles must use the home masthead and footer');
  await checkArticlePalette(page);
  await noPageOverflow(page);
  for (const selector of ['.table-scroll', '.code-block pre']) {
    const fits = await page.locator(selector).evaluate(el => el.scrollWidth > el.clientWidth);
    assert.equal(fits, true, selector + ' must scroll internally');
  }
  await page.goBack();
  await page.getByRole('heading', { name: 'Integration', exact: true }).waitFor();
  await press(nav.getByRole('link', { name: '相册', exact: true }));
  await page.waitForURL('**/albums/');
  assert.deepEqual(await siteChrome(page), homeChrome, 'gallery must use the home masthead and footer');
  await noPageOverflow(page);
  await press(page.getByRole('link', { name: /Trip/ }));
  await page.waitForURL('**/albums/trip/');
  const sample = page.getByRole('link', { name: '测试照片', exact: true });
  await press(sample);
  const viewer = page.getByRole('dialog', { name: '测试照片' });
  await viewer.waitFor();
  await checkDarkroomPalette(page, viewer, press);
  assert.equal(await viewer.getByRole('link', { name: '查看单张页面' }).getAttribute('href'),
    await sample.getAttribute('href'));
  await press(viewer.getByRole('button', { name: '放大照片' }));
  assert.equal(await viewer.getByRole('button', { name: '恢复原大小' }).getAttribute('aria-pressed'), 'true');
  if (touch) await press(viewer.getByRole('button', { name: '关闭看图' }));
  else await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });
  if (!touch) assert.equal(await sample.evaluate(el => el === document.activeElement), true);
  await noPageOverflow(page);
}

async function adminFlow(page, origin, password, marker, press, touch) {
  await page.goto(origin + '/admin/articles/new');
  await page.getByLabel('管理员口令').fill(password);
  await press(page.getByRole('button', { name: '登录', exact: true }));
  await page.waitForURL('**/admin/articles/new');
  const opener = page.getByRole('button', { name: '打开文章设置' });
  await opener.waitFor();
  const nav = page.getByRole('navigation', { name: '后台主导航' });
  await nav.getByRole('link', { name: '文章', exact: true })
    .and(page.locator('[aria-current=page]')).waitFor();
  await noPageOverflow(page);
  await checkWriterAlignment(page);
  if (!touch) await opener.focus();
  await press(opener);
  const drawer = page.getByRole('dialog', { name: '文章设置' });
  const close = drawer.getByRole('button', { name: '关闭弹窗' });
  await drawer.waitFor();
  await noPageOverflow(page);
  if (touch) await press(close);
  else await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  if (!touch) assert.equal(await opener.evaluate(el => el === document.activeElement), true);
  await press(opener);
  await drawer.waitFor();
  await press(close);
  await drawer.waitFor({ state: 'hidden' });
  const source = page.getByRole('textbox', { name: 'Markdown 源码' });
  await press(page.getByRole('button', { name: '源码', exact: true }));
  await checkSourceWidth(page);
  await source.fill(`<metadata>\ntitle: "${marker}"\nslug: ${marker}\n</metadata>\n\n未保存的正文 ${marker}`);
  await page.getByText('● 未保存', { exact: true }).waitFor();
  await press(page.getByRole('button', { name: '双栏', exact: true }));
  const previewButton = page.getByRole('button', { name: '查看预览' });
  const editorWidth = await page.locator('.editor-surface').evaluate(el => el.clientWidth);
  const preview = page.locator('.editor-split-preview').getByText('未保存的正文 ' + marker, { exact: true });
  if (editorWidth < 760) {
    await press(previewButton);
    assert.equal(await source.isVisible(), false, 'compact preview should not be buried below the source');
    await preview.waitFor();
    await press(page.getByRole('button', { name: '编辑源码' }));
    await source.waitFor();
  } else if (editorWidth >= 780) {
    assert.equal(await previewButton.isVisible(), false);
    await preview.waitFor();
    await source.waitFor();
  }
  const writes = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (['POST', 'PUT', 'DELETE'].includes(request.method()) && /^\/api\/admin\/(posts|build)(\/|$)/.test(path)) {
      writes.push([request.method(), path]);
    }
  });
  const acceptReload = dialog => dialog.accept();
  page.on('dialog', acceptReload);
  await page.reload();
  page.off('dialog', acceptReload);
  const recovery = page.getByRole('region', { name: '本地草稿恢复' });
  await recovery.getByText(marker, { exact: true }).waitFor();
  await noPageOverflow(page);
  await press(recovery.getByRole('button', { name: '恢复到编辑器', exact: true }));
  await page.getByText('已恢复到编辑器，尚未保存或发布。', { exact: true }).waitFor();
  if (!(await source.isVisible())) await press(page.getByRole('button', { name: '源码', exact: true }));
  assert.match(await source.inputValue(), new RegExp('未保存的正文 ' + marker));
  assert.deepEqual(writes, [], 'reload and recovery must not write to the API');
  assert.equal((await page.request.get(origin + '/posts/' + marker + '/')).status(), 404);
  await press(page.getByRole('button', { name: '保存草稿', exact: true }));
  await page.waitForURL(/\/admin\/articles\/\d+$/);
  await page.getByRole('button', { name: '保存草稿', exact: true }).waitFor();
  assert.equal(writes.filter(([method]) => method === 'POST').length, 1, 'explicit save should create exactly one draft');
  assert.ok(writes.every(([, path]) => /^\/api\/admin\/posts(\/\d+)?$/.test(path)), 'saving a draft must not publish');
  const id = new URL(page.url()).pathname.split('/').at(-1);
  const saved = await page.request.get(origin + '/api/admin/posts/' + id);
  assert.equal(saved.status(), 200);
  const post = await saved.json();
  assert.equal(post.status, 'draft');
  assert.equal(post.slug, marker);
  assert.match(post.content_md, new RegExp('未保存的正文 ' + marker));
  assert.equal((await page.request.get(origin + '/posts/' + marker + '/')).status(), 404);
  await page.getByRole('region', { name: '本地草稿恢复' }).waitFor({ state: 'hidden' });
  await noPageOverflow(page);
}

export async function validateBrowsers({ api, origin, password, category, publish }) {
  const token = 'VeryLongUnbrokenToken'.repeat(15);
  const related = await api('admin/posts', { method: 'POST', body: {
    title: token, slug: 'browser-layout', category_id: category.id, status: 'published',
    content_md: [
      '## 手机阅读', token, `[长链接](https://example.invalid/${token})`,
      `| wide | cell |\n|---|---|\n| ${token} | ${token} |`,
      `\`\`\`text\n${token}\n\`\`\``,
    ].join('\n\n'),
  }, status: 201 });
  await publish();
  const { slug: relatedSlug, title: relatedTitle } = related;
  const failures = [];
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch();
    try {
      for (const [index, [engine, label, options]] of profiles.entries()) {
        if (engine !== browserType) continue;
        const context = await browser.newContext(options);
        try {
          // Only the local fixture is in scope, no external images/CDN calls.
          await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
          const page = await context.newPage();
          page.setDefaultTimeout(7000);
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          const press = locator => options.hasTouch ? locator.tap() : locator.click();
          await publicFlow(page, origin, relatedSlug, relatedTitle, press, options.hasTouch);
          await adminFlow(page, origin, password, 'browser-qa-' + index, press, options.hasTouch);
          assert.deepEqual(errors, [], label + ' uncaught browser errors');
          console.log('browser: passed ' + label + ' (shared reader theme, light/dark workbench, writer drawer, draft recovery and save)');
        } catch (error) {
          failures.push(new Error(label + ': ' + error.message, { cause: error }));
          console.error('browser: failed ' + label + '\n' + error.stack);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  if (failures.length) throw new AggregateError(failures, 'responsive browser checks failed');
}
