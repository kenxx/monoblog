import { useEffect, useRef, useState } from 'react';
import { aiApi, type AiAction, type AiGenerateResult } from '../api/ai';
import type { CategoryDto, TagDto } from '../api/client';
import type { ArticleForm, FormUpdate } from './article-form';
import { articleAiContext, articleAiPatch, articleAiSnapshot } from './article-ai';

export interface ArticleAiOptions {
  form: ArticleForm;
  updateForm: (update: FormUpdate) => void;
  categories: CategoryDto[];
  allTags: TagDto[];
  disabled: boolean;
  slugLocked?: boolean;
}

export interface ArticleAiProposal {
  result: AiGenerateResult;
  snapshot: string;
}
export interface ArticleAiController {
  action: AiAction | null;
  tagCount: string;
  setTagCount: (value: string) => void;
  pending: boolean;
  proposal: ArticleAiProposal | null;
  error: string;
  unconfigured: boolean;
  open: (action: AiAction) => void;
  close: () => void;
  cancel: () => void;
  generate: () => Promise<void>;
  apply: () => void;
  stale: boolean;
}

/** Suggestions own their request lifecycle; applying remains an explicit draft edit. */
export function useArticleAi(options: ArticleAiOptions): ArticleAiController {
  const current = useRef(options);
  current.current = options;
  const [action, setAction] = useState<AiAction | null>(null);
  const [tagCount, setTagCount] = useState('5');
  const [pending, setPending] = useState(false);
  const [proposal, setProposal] = useState<ArticleAiProposal | null>(null);
  const [error, setError] = useState('');
  const [unconfigured, setUnconfigured] = useState(false);
  const request = useRef<{ controller: AbortController; id: number } | null>(null);
  const version = useRef(0);
  const mounted = useRef(true);

  function cancel() {
    ++version.current;
    request.current?.controller.abort();
    request.current = null;
    setPending(false);
  }
  function close() {
    cancel();
    setAction(null);
    setProposal(null);
    setError('');
  }
  function open(next: AiAction) {
    if (current.current.disabled || (next === 'slug' && current.current.slugLocked)) return;
    cancel();
    setAction(next);
    setProposal(null);
    setError('');
    setUnconfigured(false);
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      ++version.current;
      request.current?.controller.abort();
    };
  }, []);

  async function generate() {
    if (!action || request.current || current.current.disabled) return;
    if (action === 'slug' && current.current.slugLocked) {
      setError('文章发布过，slug 保持固定，不能重新生成。');
      return;
    }
    const count = Number(tagCount);
    if (action === 'tags' && (!Number.isInteger(count) || count < 1 || count > 10)) {
      setError('标签数量必须是 1–10 的整数。');
      return;
    }
    const captured = current.current;
    const snapshot = articleAiSnapshot(captured.form);
    const id = ++version.current;
    const controller = new AbortController();
    request.current = { id, controller };
    setPending(true);
    setError('');
    setUnconfigured(false);
    setProposal(null);
    try {
      const context = articleAiContext(captured.form, captured.categories, captured.allTags);
      const settings = await aiApi.getSettings();
      if (!mounted.current || version.current !== id) return;
      if (current.current.disabled) throw new Error('文章正在处理其他操作，请稍后重新生成。');
      if (action === 'slug' && current.current.slugLocked) {
        throw new Error('文章发布过，slug 保持固定，不能重新生成。');
      }
      if (!settings.enabled || !settings.model.trim()) {
        setUnconfigured(true);
        throw new Error('请先在系统设置中配置并启用 AI 模型。');
      }
      const result = await aiApi.generate(
        { action, context, ...(action === 'tags' ? { tag_count: count } : {}) },
        controller.signal,
      );
      if (!mounted.current || version.current !== id) return;
      if (result.action !== action) throw new Error('AI 返回了不匹配的建议，请重新生成。');
      articleAiPatch(captured.form, result);
      setProposal({ result, snapshot });
    } catch (failure) {
      if (mounted.current && version.current === id && !controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'AI 生成失败，请重试。');
      }
    } finally {
      if (mounted.current && version.current === id) {
        request.current = null;
        setPending(false);
      }
    }
  }

  function apply() {
    if (!proposal || current.current.disabled) return;
    if (proposal.result.action === 'slug' && current.current.slugLocked) {
      setError('文章发布过，slug 保持固定，不能应用 AI 建议。');
      return;
    }
    if (articleAiSnapshot(current.current.form) !== proposal.snapshot) {
      setError('文章在生成建议后已有修改，请重新生成后再应用。');
      return;
    }
    current.current.updateForm((form) => {
      if (
        articleAiSnapshot(form) !== proposal.snapshot ||
        (proposal.result.action === 'slug' && current.current.slugLocked)
      )
        return {};
      return articleAiPatch(form, proposal.result);
    });
    close();
  }

  return {
    action,
    tagCount,
    setTagCount,
    pending,
    proposal,
    error,
    unconfigured,
    open,
    close,
    cancel,
    generate,
    apply,
    stale: proposal !== null && articleAiSnapshot(options.form) !== proposal.snapshot,
  };
}
