import { useEffect, useRef, useState } from 'react';
import type { MathfieldElement } from 'mathlive';
import { IconMath, IconKeyboard } from '@tabler/icons-react';
import 'mathlive/fonts.css';
import { Dialog } from './Dialog';
import { Btn, ErrorText, Field, Select, Textarea } from './ui';

export interface MathRequest {
  latex: string;
  display: boolean;
  onSubmit: (latex: string, display?: boolean) => void;
}

/** MathLive 只负责公式输入，Markdown 与文档选区由项目编辑器负责。 */
export function MathDialog({ request, onClose }: { request: MathRequest; onClose: () => void }) {
  const [latex, setLatex] = useState(request.latex);
  const [display, setDisplay] = useState(request.display);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const current = useRef(latex);
  current.current = latex;
  useEffect(() => {
    let alive = true;
    let input: (() => void) | undefined;
    let geometry: (() => void) | undefined;
    import('mathlive')
      .then(({ MathfieldElement }) => {
        if (!alive || !host.current) return;
        // 字体随 Vite 打包为同源资源，不从 CDN 拉字体或声音。
        MathfieldElement.fontsDirectory = null;
        MathfieldElement.soundsDirectory = null;
        MathfieldElement.locale = 'zh-CN';
        const element = new MathfieldElement();
        element.value = current.current;
        element.mathVirtualKeyboardPolicy = 'manual';
        element.setAttribute('aria-label', '可视化数学公式');
        element.className = 'block min-h-16 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xl';
        input = () => setLatex(element.value);
        element.addEventListener('input', input);
        field.current = element;
        geometry = () =>
          setKeyboardHeight(window.mathVirtualKeyboard?.visible ? window.mathVirtualKeyboard.boundingRect.height : 0);
        window.mathVirtualKeyboard?.addEventListener('geometrychange', geometry);
        host.current.replaceChildren(element);
        setLoading(false);
        element.focus();
      })
      .catch(() => {
        if (alive) {
          setError('公式输入组件加载失败，可以继续使用 LaTeX 输入。');
          setLoading(false);
        }
      });
    return () => {
      alive = false;
      if (field.current && input) field.current.removeEventListener('input', input);
      field.current?.remove();
      field.current = null;
      if (geometry) window.mathVirtualKeyboard?.removeEventListener('geometrychange', geometry);
      window.mathVirtualKeyboard?.hide();
    };
  }, []);

  return (
    <Dialog title="数学公式" onClose={onClose} bottomInset={keyboardHeight}>
      <div className="space-y-4">
        <div ref={host} />
        {loading && (
          <p role="status" className="text-sm text-neutral-500">
            正在加载公式输入…
          </p>
        )}
        <ErrorText message={error} />
        <div className="flex flex-wrap items-center gap-2">
          <Btn onClick={() => window.mathVirtualKeyboard?.show()} disabled={loading || !field.current}>
            <IconKeyboard size={18} /> 符号键盘
          </Btn>
          <Select
            aria-label="公式位置"
            value={display ? 'block' : 'inline'}
            className="w-auto"
            onChange={(event) => setDisplay(event.target.value === 'block')}
          >
            <option value="inline">行内公式</option>
            <option value="block">独立公式</option>
          </Select>
        </div>
        <Field label="LaTeX 源码" hint="支持分数、根号、积分、矩阵等；可视化输入和源码互相同步。">
          <Textarea
            value={latex}
            rows={3}
            className="font-mono"
            placeholder={'例如：x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}'}
            onChange={(event) => {
              setLatex(event.target.value);
              if (field.current) field.current.value = event.target.value;
            }}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>取消</Btn>
          <Btn
            variant="primary"
            disabled={!latex.trim()}
            onClick={() => {
              request.onSubmit(latex.trim(), display);
              onClose();
            }}
          >
            <IconMath size={18} /> 插入公式
          </Btn>
        </div>
      </div>
    </Dialog>
  );
}
