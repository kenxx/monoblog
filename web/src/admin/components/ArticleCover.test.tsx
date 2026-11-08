// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArticleCover } from './ArticleCover';

const mocks = vi.hoisted(() => ({ upload: vi.fn(), change: vi.fn(), uploading: vi.fn(), pick: vi.fn() }));
vi.mock('../lib/upload', () => ({ uploadPostImage: mocks.upload }));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  vi.resetAllMocks();
  mocks.upload.mockResolvedValue({ url: '/uploads/media/new.png', key: 'media/new.png' });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
});

function Cover({
  initial = '',
  disabled = false,
  withPicker = false,
}: {
  initial?: string;
  disabled?: boolean;
  withPicker?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ArticleCover
      value={value}
      disabled={disabled}
      onUploadingChange={mocks.uploading}
      onPickFromAlbum={withPicker ? mocks.pick : undefined}
      onChange={(next) => {
        mocks.change(next);
        setValue(next);
      }}
    />
  );
}
async function render(initial = '', disabled = false, withPicker = false) {
  await act(() => root.render(<Cover initial={initial} disabled={disabled} withPicker={withPicker} />));
}
function button(label: string) {
  return [...document.querySelectorAll('button')].find((item) => item.textContent === label)!;
}
function fileInput() {
  return document.querySelector<HTMLInputElement>('input[type="file"]')!;
}
function coverInput() {
  return document.querySelector<HTMLInputElement>('[placeholder="图片地址，或在下方上传"]')!;
}
function select(file: File) {
  Object.defineProperty(fileInput(), 'files', { configurable: true, value: [file] });
  fileInput().dispatchEvent(new Event('change', { bubbles: true }));
}
function drop(file: File) {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
  document.querySelector('section')!.dispatchEvent(event);
  return event;
}
function image(name = 'cover.png') {
  return new File(['image'], name, { type: 'image/png' });
}
function paste(files: File[]) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { files } });
  coverInput().dispatchEvent(event);
  return event;
}
function pendingUpload() {
  let resolve!: (value: { url: string; key: string }) => void;
  const promise = new Promise<{ url: string; key: string }>((done) => {
    resolve = done;
  });
  mocks.upload.mockReturnValueOnce(promise);
  return () => resolve({ url: '/uploads/media/new.png', key: 'media/new.png' });
}

describe('文章封面管理卡片', () => {
  it('提供明显的上传按钮，点击打开图片选择器，上传后显示预览和更换入口', async () => {
    await render();
    expect(document.querySelector('h2')?.textContent).toBe('文章封面');
    expect(document.body.textContent).toContain('暂无封面');
    expect(document.body.textContent).toContain('拖入或粘贴图片');
    expect(fileInput().hidden).toBe(true);
    expect(fileInput().accept).toBe('image/*');
    const choose = vi.spyOn(fileInput(), 'click').mockImplementation(() => {});
    await act(() => button('上传封面').click());
    expect(choose).toHaveBeenCalledTimes(1);
    const file = image();
    await act(() => select(file));
    expect(mocks.upload).toHaveBeenCalledWith(file);
    expect(mocks.uploading.mock.calls).toEqual([[true], [false]]);
    expect(coverInput().value).toBe('/uploads/media/new.png');
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/uploads/media/new.png');
    expect(button('更换封面')).toBeDefined();
    expect(button('移除封面')).toBeDefined();
  });

  it('更换封面更新预览，移除清空地址并重新显示上传入口', async () => {
    await render('/uploads/media/old.png');
    await act(() => select(image('replacement.png')));
    expect(mocks.change).toHaveBeenCalledWith('/uploads/media/new.png');
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/uploads/media/new.png');
    await act(() => button('移除封面').click());
    expect(mocks.change).toHaveBeenLastCalledWith('');
    expect(coverInput().value).toBe('');
    expect(document.querySelector('img')).toBeNull();
    expect(button('上传封面')).toBeDefined();
  });

  it('上传失败保留旧封面和预览，显示错误并可重试', async () => {
    mocks.upload.mockRejectedValueOnce(new Error('文件上传失败'));
    await render('/uploads/media/old.png');
    await act(() => select(image()));
    expect(document.body.textContent).toContain('文件上传失败');
    expect(coverInput().value).toBe('/uploads/media/old.png');
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/uploads/media/old.png');
    expect(mocks.change).not.toHaveBeenCalled();
    expect(mocks.uploading.mock.calls).toEqual([[true], [false]]);
    expect(button('更换封面').disabled).toBe(false);
    await act(() => select(image()));
    expect(coverInput().value).toBe('/uploads/media/new.png');
    expect(document.body.textContent).not.toContain('文件上传失败');
  });

  it('上传期间同步通知父层、禁用管理动作并拦截同轮选择和拖放', async () => {
    const finish = pendingUpload();
    await render('/uploads/media/old.png');
    await act(() => {
      select(image());
      select(image('duplicate.png'));
      drop(image('drop.png'));
    });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.uploading.mock.calls).toEqual([[true]]);
    expect(button('更换封面').disabled).toBe(true);
    expect(button('移除封面').disabled).toBe(true);
    expect(fileInput().disabled).toBe(true);
    expect(coverInput().disabled).toBe(true);
    expect(document.body.textContent).toContain('正在上传封面');
    await act(() => finish());
    expect(mocks.uploading.mock.calls).toEqual([[true], [false]]);
    expect(button('更换封面').disabled).toBe(false);
  });

  it('禁用时阻止选择、点击管理和拖放上传，仍显示已有封面', async () => {
    await render('/uploads/media/old.png', true);
    await act(() => {
      button('更换封面').click();
      button('移除封面').click();
      select(image());
      expect(drop(image()).defaultPrevented).toBe(true);
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.change).not.toHaveBeenCalled();
    expect(mocks.uploading).not.toHaveBeenCalled();
    expect(coverInput().value).toBe('/uploads/media/old.png');
  });

  it('拒绝非图片文件，保留原值且不触发上传状态', async () => {
    await render('/uploads/media/old.png');
    await act(() => select(new File(['text'], 'notes.txt', { type: 'text/plain' })));
    expect(document.body.textContent).toContain('请选择图片文件');
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.uploading).not.toHaveBeenCalled();
    expect(coverInput().value).toBe('/uploads/media/old.png');
  });

  it('拖放图片通过同一上传流程设置封面', async () => {
    await render();
    const file = image();
    await act(() => {
      expect(drop(file).defaultPrevented).toBe(true);
    });
    expect(mocks.upload).toHaveBeenCalledWith(file);
    expect(coverInput().value).toBe('/uploads/media/new.png');
    expect(mocks.uploading.mock.calls).toEqual([[true], [false]]);
  });

  it('粘贴图片复用上传流程，纯文本粘贴不被拦截', async () => {
    await render();
    await act(() => {
      expect(paste([]).defaultPrevented).toBe(false);
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    const file = image('pasted.png');
    await act(() => {
      expect(paste([new File(['text'], 'text.txt'), file]).defaultPrevented).toBe(true);
    });
    expect(mocks.upload).toHaveBeenCalledWith(file);
    expect(coverInput().value).toBe('/uploads/media/new.png');
    expect(mocks.uploading.mock.calls).toEqual([[true], [false]]);
  });

  it('上传期间粘贴与相册选择都受同一把锁保护', async () => {
    const finish = pendingUpload();
    await render('', false, true);
    await act(() => button('从相册选择').click());
    expect(mocks.pick).toHaveBeenCalledTimes(1);
    await act(() => {
      paste([image()]);
      paste([image('duplicate.png')]);
    });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(button('从相册选择').disabled).toBe(true);
    await act(() => button('从相册选择').click());
    expect(mocks.pick).toHaveBeenCalledTimes(1);
    await act(() => finish());
    expect(button('从相册选择').disabled).toBe(false);
  });

  it('父层禁用时禁止粘贴上传和相册选择', async () => {
    await render('/uploads/media/old.png', true, true);
    await act(() => {
      expect(paste([image()]).defaultPrevented).toBe(true);
      button('从相册选择').click();
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(coverInput().value).toBe('/uploads/media/old.png');
  });

  it('保留直接填入已有图片地址的入口，不重新上传', async () => {
    await render();
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        coverInput(),
        '/uploads/media/existing.png',
      );
      coverInput().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mocks.change).toHaveBeenCalledWith('/uploads/media/existing.png');
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/uploads/media/existing.png');
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('组件卸载后上传完成不回写封面或父层状态', async () => {
    const finish = pendingUpload();
    await render();
    await act(() => select(image()));
    await act(() => root.render(<p>已离开编辑页</p>));
    await act(() => finish());
    expect(mocks.change).not.toHaveBeenCalled();
    expect(mocks.uploading.mock.calls).toEqual([[true]]);
  });
});
