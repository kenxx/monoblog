import { useEffect, useRef, useState } from 'react';
import { uploadPostImage } from '../../lib/upload';
import type { ImageUploadTarget } from './upload-target';

/** Each upload owns its original selection; the editor supplies selection mapping for each mode. */
export function useEditorUploads(disabled: boolean | undefined, onPendingChange?: (pending: boolean) => void) {
  const latest = useRef({ disabled, onPendingChange });
  latest.current = { disabled, onPendingChange };
  const mounted = useRef(true);
  const targets = useRef(new Set<ImageUploadTarget>());
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');

  function cancel() {
    for (const target of targets.current) target.cancel();
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancel();
      targets.current.clear();
      latest.current.onPendingChange?.(false);
    };
  }, []);
  useEffect(() => {
    onPendingChange?.(uploading > 0);
  }, [uploading, onPendingChange]);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);

  async function upload(files: FileList | File[], begin: () => ImageUploadTarget | null) {
    if (!mounted.current || latest.current.disabled) return;
    const images = Array.from(files).filter((file) => file.type.startsWith('image/'));
    if (!images.length) return;
    const target = begin();
    if (!target) return;
    targets.current.add(target);
    setError('');
    setUploading((count) => count + images.length);
    try {
      for (const file of images) {
        const result = await uploadPostImage(file);
        if (!mounted.current || latest.current.disabled) return;
        const alt = file.name.replace(/\.[a-zA-Z0-9]+$/, '') || '图片';
        if (!target.insert(result.url, alt)) {
          setError('正文或编辑模式已改变，上传的图片未插入，请重新添加');
          break;
        }
      }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : '图片上传失败');
    } finally {
      target.cancel();
      targets.current.delete(target);
      if (mounted.current) setUploading((count) => Math.max(0, count - images.length));
    }
  }

  return { cancel, upload, uploading, error, reportError: setError };
}
