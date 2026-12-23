import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { adminApi, ApiError } from '../api/client';
import type { CategoryDto, PostDto, PostStatus, TagDto } from '../api/client';
import { articleRevision, articleVersion } from '../lib/article-recovery';
import { asciiSlug, hasChinese } from '../lib/slug';
import { readMetadata, writeMetadata } from '../../lib/markdown-metadata';
import { syncArticleMetadata, type ArticleForm } from '../lib/article-form';
import { resolveArticleTaxonomy } from '../lib/article-taxonomy';
import { useArticleDraft } from '../lib/useArticleDraft';
import {
  articlePublicationMessages,
  useWebsitePublication,
  type PublicationAction,
} from '../lib/useWebsitePublication';

/** 提交草稿、切换文章状态与发布网站；草稿编辑由独立 model 管理。 */
export function useArticleEditor(id: string | undefined) {
  const isNew = id === 'new' || id === undefined;
  const navigate = useNavigate();
  const location = useLocation();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [deleted, setDeleted] = useState(false);
  const savingRef = useRef(false);
  const deletedRef = useRef(false);
  const initialNotice = useRef(
    (() => {
      const message = (location.state as { editorNotice?: unknown } | null)?.editorNotice;
      return typeof message === 'string' ? message : '';
    })(),
  );
  const dirtyStatus = useRef<() => boolean>(() => false);
  const publication = useWebsitePublication<PublicationAction>(
    {
      ...articlePublicationMessages,
      success: (action) =>
        action === 'published'
          ? dirtyStatus.current()
            ? '保存的版本已发布到网站，还有未保存的修改。'
            : '已发布到网站'
          : action === 'withdrawn'
            ? '已从网站撤回，内容保留为草稿'
            : '已从网站删除',
      failure: (action) =>
        action === 'deleted' ? '内容已删除，网站更新失败，请重试。' : '内容已保存，网站发布失败，请重试。',
    },
    initialNotice.current,
  );
  const { notice, setNotice, error: publishError, pending: pendingPublication, publish: publishWebsite } = publication;
  const { internal, ...draft } = useArticleDraft(id, { deletedRef, savingRef, setNotice, setSaveError });
  const { form, categories, allTags, savedId, slugLocked, status } = draft;
  const {
    setForm,
    setCategories,
    setAllTags,
    setSavedId,
    setSlugLocked,
    setSlugTouched,
    setStatus,
    setBaseVersion,
    setDirty,
    dirtyRef,
    revision,
    slugTouchedRef,
    mounted,
  } = internal;
  dirtyStatus.current = () => dirtyRef.current;
  useEffect(() => {
    if ((location.state as { editorNotice?: unknown } | null)?.editorNotice) {
      void navigate(location.pathname + location.search + location.hash, { replace: true, state: null });
    }
  }, [location, navigate]);

  function buildInput(
    targetStatus: PostStatus,
    resolved: ArticleForm,
    resolvedCategories: CategoryDto[],
    resolvedTags: TagDto[],
  ) {
    return {
      title: resolved.title.trim(),
      slug: slugTouchedRef.current
        ? resolved.slug.trim() || undefined
        : savedId == null
          ? undefined
          : (hasChinese(resolved.title) ? resolved.title.trim() : asciiSlug(resolved.title)) || undefined,
      content_md: syncArticleMetadata(resolved, resolvedCategories, resolvedTags),
      cover_url: resolved.coverUrl.trim() || null,
      summary: resolved.summary.trim(),
      category_id: resolved.categoryId === '' ? null : Number(resolved.categoryId),
      tags: resolved.tagIds,
      comments_enabled: resolved.commentsEnabled,
      is_page: resolved.isPage,
      nav_order: resolved.navOrder,
      status: targetStatus,
    };
  }

  async function saveContent(targetStatus: PostStatus): Promise<number | null> {
    if (savingRef.current || deletedRef.current) return null;
    const source = readMetadata(form.content);
    if (source.error || (slugLocked && source.metadata?.slug !== undefined && source.metadata.slug !== form.slug)) {
      setSaveError(source.error || '文章发布过，metadata 中的 slug 必须保留现有链接。');
      return null;
    }
    if (!form.title.trim()) {
      setSaveError('标题不能为空');
      return null;
    }
    if (!Number.isSafeInteger(form.navOrder) || form.navOrder < 0) {
      setSaveError('导航排序值必须是非负整数');
      return null;
    }
    const requestedSlug = form.slug.trim().toLowerCase();
    if (
      requestedSlug &&
      !hasChinese(requestedSlug) &&
      (requestedSlug.length > 200 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(requestedSlug))
    ) {
      setSaveError('slug 只能包含小写英文字母、数字和单个连字符，长度不超过 200');
      return null;
    }
    let expected: number | null = null;
    try {
      if (savedId != null) expected = articleRevision(draft.baseVersion);
    } catch {
      draft.recovery.flush();
      setSaveError('未取得当前文章版本。修改仍保留，请刷新后核对恢复副本。');
      return null;
    }
    savingRef.current = true;
    const savedRevision = revision.current;
    setSaving(true);
    setSaveError('');
    setNotice('');
    try {
      const resolved = await resolveArticleTaxonomy(form, categories, allTags);
      if (!mounted.current || deletedRef.current) return null;
      setCategories(resolved.categories);
      setAllTags(resolved.tags);
      const input = buildInput(targetStatus, resolved.form, resolved.categories, resolved.tags);
      let post: PostDto =
        savedId == null || expected == null
          ? await adminApi.createPost(input)
          : await adminApi.updatePost(savedId, input, expected);
      if (mounted.current) {
        if (savedId == null) draft.recovery.committed();
        setSavedId(post.id);
        setBaseVersion(articleVersion(post));
      }
      // 首次自动 slug 可能含碰撞后缀，把服务端确定的链接同时写回 metadata。
      const canonical = writeMetadata(input.content_md, { slug: post.slug });
      if (mounted.current) {
        slugTouchedRef.current = true;
        setSlugTouched(true);
        setSlugLocked(post.published_at != null);
        setStatus(post.status);
        setForm((current) =>
          revision.current === savedRevision
            ? { ...resolved.form, slug: post.slug, content: canonical }
            : {
                ...current,
                slug: post.slug,
                content: readMetadata(current.content).error
                  ? current.content
                  : writeMetadata(current.content, { slug: post.slug }),
              },
        );
      }
      if (canonical !== input.content_md) {
        post = await adminApi.updatePost(post.id, { content_md: canonical }, post.revision);
        if (mounted.current) setBaseVersion(articleVersion(post));
      }
      const wasPublished = status === 'published' || post.status === 'published';
      // PUT 不负责切换发布状态，使用专门的状态接口。
      if (post.status !== targetStatus) {
        post =
          targetStatus === 'published'
            ? await adminApi.publishPost(post.id, post.revision)
            : await adminApi.unpublishPost(post.id, post.revision);
      }
      if (mounted.current) {
        setForm((current) => {
          const content = readMetadata(current.content).error
            ? current.content
            : writeMetadata(current.content, { slug: post.slug });
          return {
            ...current,
            slug: post.slug,
            content,
            ...(revision.current === savedRevision
              ? { categoryId: resolved.form.categoryId, tagIds: resolved.form.tagIds }
              : {}),
          };
        });
        setSlugTouched(true);
        slugTouchedRef.current = true;
        setSlugLocked(post.published_at != null);
        setStatus(post.status);
        setBaseVersion(articleVersion(post));
      }
      if (revision.current === savedRevision) {
        dirtyRef.current = false;
        if (mounted.current) {
          draft.recovery.committed();
          setDirty(false);
        }
      }
      let message: string | null = '草稿已保存';
      if (targetStatus === 'published' || wasPublished) {
        message = await publishWebsite(targetStatus === 'published' ? 'published' : 'withdrawn');
      } else if (mounted.current) {
        setNotice(dirtyRef.current ? '草稿已保存，还有未保存的修改。' : message);
      }
      // 新建文章在内容和网站发布都成功后才切换路由；失败留在这里重试。
      if (mounted.current && message && isNew && revision.current === savedRevision) {
        navigate(`/articles/${post.id}`, { replace: true, state: { editorNotice: message } });
      }
      return post.id;
    } catch (error) {
      reportMutationError(error, '保存失败');
      return null;
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function reportMutationError(error: unknown, fallback: string) {
    if (error instanceof ApiError && (error.status === 412 || error.status === 428)) {
      draft.recovery.flush();
      if (mounted.current) {
        setSaveError('文章已在其他地方更新或版本已失效。当前修改仍保留，请刷新并核对恢复副本后再保存。');
      }
    } else if (mounted.current) {
      setSaveError(error instanceof Error ? error.message : fallback);
    }
  }

  async function save(targetStatus: PostStatus): Promise<number | null> {
    return saveContent(targetStatus);
  }

  async function remove() {
    if (savedId == null || savingRef.current || deletedRef.current) return;
    if (!window.confirm(`确定删除「${form.title}」吗？删除后不可恢复。`)) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    setNotice('');
    try {
      await adminApi.deletePost(savedId, articleRevision(draft.baseVersion));
      dirtyRef.current = false;
      deletedRef.current = true;
      if (mounted.current) {
        draft.recovery.committed(true);
        setDirty(false);
        setDeleted(true);
      }
      const message =
        status === 'published' || pendingPublication !== null ? await publishWebsite('deleted') : '内容已删除';
      if (mounted.current && message) navigate('/articles');
    } catch (error) {
      reportMutationError(error, '删除失败');
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function retryWebsite() {
    if (savingRef.current || pendingPublication === null) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const message = await publishWebsite(pendingPublication);
      if (mounted.current && message) {
        if (deleted) navigate('/articles');
        else if (isNew && savedId != null && !dirtyRef.current) {
          navigate(`/articles/${savedId}`, { replace: true, state: { editorNotice: message } });
        }
      }
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return {
    ...draft,
    saving,
    saveError,
    notice,
    publishError,
    pendingPublication,
    deleted,
    saveDraft: () => save('draft'),
    publish: () => save('published'),
    remove,
    retryWebsite,
  };
}
