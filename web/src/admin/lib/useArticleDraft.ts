import { articleVersion, type ArticleRecovery } from './article-recovery';
import { useArticleRecovery } from './useArticleRecovery';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ApiError, adminApi } from '../api/client';
import type { CategoryDto, PostStatus, TagDto } from '../api/client';
import { asciiSlug, hasChinese, useSlugPreview } from './slug';
import { readMetadata, writeMetadata } from '../../lib/markdown-metadata';
import { syncArticleMetadata, updateArticleForm, type ArticleForm, type FormUpdate } from './article-form';
import { useUnsavedChanges } from './navigation-guard';

interface DraftOptions {
  deletedRef: RefObject<boolean>;
  savingRef: RefObject<boolean>;
  setNotice: (notice: string) => void;
  setSaveError: (error: string) => void;
}

const EMPTY_FORM: ArticleForm = {
  title: '',
  slug: '',
  categoryId: '',
  tagIds: [],
  summary: '',
  commentsEnabled: false,
  isPage: false,
  navOrder: 0,
  content: '',
  coverUrl: '',
};

/** 文章草稿：加载、元信息同步、slug 与未保存版本；不提交或发布内容。 */
export function useArticleDraft(id: string | undefined, options: DraftOptions) {
  const isNew = id === 'new' || id === undefined;
  const { deletedRef, savingRef, setNotice, setSaveError } = options;
  const [form, setForm] = useState<ArticleForm>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const slugTouchedRef = useRef(false);
  const [slugGeneration, setSlugGeneration] = useState(0);
  const [slugConverting, setSlugConverting] = useState(false);
  const [slugError, setSlugError] = useState('');
  const slugRequest = useRef(0);
  const [slugLocked, setSlugLocked] = useState(false);
  const [status, setStatus] = useState<PostStatus>('draft');
  const [savedId, setSavedId] = useState<number | null>(null);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [allTags, setAllTags] = useState<TagDto[]>([]);
  const taxonomy = useRef({ categories, tags: allTags });
  taxonomy.current = { categories, tags: allTags };
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const restoredForm = useRef(false);
  const [baseVersion, setBaseVersion] = useState<string | null>(null);
  const revision = useRef(0);
  const mounted = useRef(true);
  const formRef = useRef(form);
  formRef.current = form;

  const applyGeneratedSlug = useCallback((title: string, slug: string) => {
    if (!mounted.current || deletedRef.current || slugTouchedRef.current) return;
    setForm((current) =>
      current.title === title
        ? updateArticleForm(current, { slug }, taxonomy.current.categories, taxonomy.current.tags, {
            slugTouched: false,
            slugLocked: false,
          })
        : current,
    );
  }, []);
  const slugPreview = useSlugPreview(form.title, !slugTouched && !slugLocked, slugGeneration, applyGeneratedSlug);

  const updateForm = useCallback(
    (update: FormUpdate) => {
      if (!mounted.current || deletedRef.current) return;
      const current = formRef.current;
      const patch = typeof update === 'function' ? update(current) : update;
      if (patch.content !== undefined) {
        const metadata = readMetadata(patch.content).metadata;
        if (!slugLocked && metadata?.slug !== undefined && metadata.slug !== current.slug) {
          slugTouchedRef.current = Boolean(metadata.slug.trim());
          setSlugTouched(slugTouchedRef.current);
          ++slugRequest.current;
        }
      }
      if (patch.slug !== undefined) {
        slugTouchedRef.current = true;
        setSlugTouched(true);
        ++slugRequest.current;
        setSlugConverting(false);
        setSlugError('');
      }
      const next = updateArticleForm(current, patch, taxonomy.current.categories, taxonomy.current.tags, {
        slugTouched: slugTouchedRef.current,
        slugLocked,
      });
      formRef.current = next;
      setForm(next);
      ++revision.current;
      dirtyRef.current = true;
      setDirty(true);
      setNotice('');
    },
    [slugLocked],
  );

  function regenerateSlug() {
    if (slugLocked || deletedRef.current || savingRef.current) return;
    slugTouchedRef.current = false;
    setSlugTouched(false);
    ++slugRequest.current;
    setSlugConverting(false);
    setSlugError('');
    setSlugGeneration((generation) => generation + 1);
    setForm((current) =>
      updateArticleForm(
        current,
        { slug: asciiSlug(current.title) },
        taxonomy.current.categories,
        taxonomy.current.tags,
        { slugTouched: false, slugLocked },
      ),
    );
    ++revision.current;
    dirtyRef.current = true;
    setDirty(true);
    setNotice('');
  }

  async function normalizeSlug() {
    if (slugLocked || deletedRef.current || savingRef.current || !slugTouchedRef.current) return;
    const text = form.slug.trim();
    if (!text) {
      regenerateSlug();
      return;
    }
    if (!hasChinese(text)) return;
    const request = ++slugRequest.current;
    setSlugConverting(true);
    setSlugError('');
    try {
      const { slug } = await adminApi.previewSlug(text);
      if (mounted.current && !deletedRef.current && request === slugRequest.current) {
        setForm((current) =>
          current.slug.trim() === text
            ? updateArticleForm(current, { slug }, taxonomy.current.categories, taxonomy.current.tags, {
                slugTouched: true,
                slugLocked,
              })
            : current,
        );
      }
    } catch {
      if (mounted.current && request === slugRequest.current) setSlugError('拼音转换失败，可以重试或手动填写 slug。');
    } finally {
      if (mounted.current && request === slugRequest.current) setSlugConverting(false);
    }
  }

  function addTag(tag: TagDto) {
    if (!mounted.current || deletedRef.current) return;
    taxonomy.current.tags = taxonomy.current.tags.some((existing) => existing.id === tag.id)
      ? taxonomy.current.tags
      : [...taxonomy.current.tags, tag];
    setAllTags((tags) => (tags.some((existing) => existing.id === tag.id) ? tags : [...tags, tag]));
    updateForm((current) => ({ tagIds: [...new Set([...current.tagIds, tag.id])] }));
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useUnsavedChanges(dirtyRef);

  useEffect(() => {
    let alive = true;
    let loadedCategories: CategoryDto[] | null = null;
    let initialCategory: { id: string; source: string | undefined } | null = null;
    const syncLoadedCategory = (current: ArticleForm): ArticleForm => {
      const initial = initialCategory;
      const parsed = readMetadata(current.content);
      if (!initial || parsed.error || parsed.metadata?.category !== initial.source) return current;
      const category = loadedCategories?.find((item) => String(item.id) === initial.id);
      return category
        ? {
            ...current,
            categoryId: initial.id,
            content: writeMetadata(current.content, { category: `#${category.slug}` }),
          }
        : current;
    };
    Promise.all([
      adminApi.listCategories(),
      adminApi.listTags(),
      isNew ? adminApi.getSettings() : Promise.resolve(null),
    ])
      .then(([categories, tags, settings]) => {
        if (!alive) return;
        loadedCategories = categories.categories;
        taxonomy.current.categories = categories.categories;
        setCategories(categories.categories);
        if (initialCategory && !restoredForm.current) setForm(syncLoadedCategory);
        // 已有文章先加载完成时，保留随后创建、选中的标签。
        setAllTags((current) => [
          ...tags.tags,
          ...current.filter((tag) => !tags.tags.some((loaded) => loaded.id === tag.id)),
        ]);
        if (isNew) {
          setForm((current) => ({ ...current, commentsEnabled: settings?.comments_default === '1' }));
          setLoading(false);
        }
      })
      .catch(() => {
        if (alive) setSaveError('分类、标签或默认设置加载失败，请刷新后重试。');
        if (alive && isNew) setLoading(false);
      });
    if (isNew)
      return () => {
        alive = false;
      };
    const numId = Number(id);
    if (!Number.isSafeInteger(numId) || numId <= 0) {
      setError('无效的文章 id');
      setLoading(false);
      return () => {
        alive = false;
      };
    }
    adminApi
      .getPost(numId)
      .then((post) => {
        if (!alive) return;
        const loaded: ArticleForm = {
          title: post.title,
          slug: post.slug,
          categoryId: post.category_id == null ? '' : String(post.category_id),
          tagIds: (post.tags ?? []).map((tag) => tag.id),
          summary: post.summary,
          commentsEnabled: post.comments_enabled,
          isPage: post.is_page,
          navOrder: post.nav_order,
          content: post.content_md,
          coverUrl: post.cover_url ?? '',
        };
        if (!readMetadata(loaded.content).error)
          loaded.content = syncArticleMetadata(loaded, loadedCategories ?? [], post.tags ?? []);
        initialCategory = { id: loaded.categoryId, source: readMetadata(loaded.content).metadata?.category };
        setForm(loaded);
        setAllTags((current) => [
          ...current,
          ...(post.tags ?? []).filter((tag) => !current.some((existing) => existing.id === tag.id)),
        ]);
        setSlugTouched(true);
        slugTouchedRef.current = true;
        setSlugLocked(post.published_at != null);
        setStatus(post.status);
        setBaseVersion(articleVersion(post));
        setSavedId(post.id);
        setLoading(false);
      })
      .catch((error) => {
        if (!alive) return;
        setError(
          error instanceof ApiError && error.status === 404
            ? '文章不存在'
            : error instanceof Error
              ? error.message
              : '加载失败',
        );
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, isNew]);

  const recovery = useArticleRecovery({
    article: savedId ?? 'new',
    ready: !loading && !error,
    dirty,
    form,
    base: baseVersion,
    slugTouched,
    apply(copy: ArticleRecovery) {
      if (dirtyRef.current || savingRef.current || deletedRef.current) return;
      restoredForm.current = true;
      const next = slugLocked ? { ...copy.form, slug: form.slug } : copy.form;
      if (slugLocked && !readMetadata(next.content).error) {
        next.content = writeMetadata(next.content, { slug: form.slug });
      }
      slugRequest.current += 1;
      setSlugConverting(false);
      setSlugError('');
      slugTouchedRef.current = slugLocked || copy.slugTouched;
      setSlugTouched(slugTouchedRef.current);
      formRef.current = next;
      setForm(next);
      revision.current += 1;
      dirtyRef.current = true;
      setDirty(true);
      setNotice('已恢复到编辑器，尚未保存或发布。');
    },
  });

  const parsed = useMemo(() => readMetadata(form.content), [form.content]);
  const metadataError =
    parsed.error ||
    (slugLocked && parsed.metadata?.slug !== undefined && parsed.metadata.slug !== form.slug
      ? '文章发布过，metadata 中的 slug 必须保留现有链接。'
      : '');
  return {
    form,
    updateForm,
    categories,
    allTags,
    addTag,
    regenerateSlug,
    normalizeSlug,
    slugLoading: slugPreview.loading || slugConverting,
    slugError: slugError || slugPreview.error,
    metadata: parsed.metadata,
    metadataError,
    loading,
    error,
    slugLocked,
    status,
    savedId,
    dirty,
    recovery,
    baseVersion,
    internal: {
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
    },
  };
}
