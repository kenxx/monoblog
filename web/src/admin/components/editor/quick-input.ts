import { Plugin } from 'prosemirror-state';
import { convertEnter } from './quick-convert';
import { convertInline } from './inline-convert';
import { QuickMenu } from './quick-menu';
import { RealtimeInlineInput } from './realtime-input';

export function quickInputPlugin(enabled: () => boolean = () => true): Plugin {
  let menu: QuickMenu | null = null;
  const input = new RealtimeInlineInput(enabled);
  return new Plugin({
    appendTransaction: (transactions, oldState, state) => input.append(transactions, oldState, state),
    props: {
      handleTextInput: (view, from, to, text, defaultTransaction) =>
        input.text(view, from, to, text, defaultTransaction),
      handleKeyDown(view, event) {
        if (
          !enabled() ||
          !view.editable ||
          view.composing ||
          event.isComposing ||
          event.keyCode === 229 ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        )
          return false;
        if (menu?.keyboard(event)) {
          event.preventDefault();
          return true;
        }
        if (event.key !== 'Enter') return false;
        const tr = convertEnter(view.state) || convertInline(view.state);
        if (!tr) return false;
        event.preventDefault();
        view.dispatch(tr);
        return true;
      },
      handleDOMEvents: {
        focus: () => {
          queueMicrotask(() => menu?.update());
          return false;
        },
        blur: () => {
          queueMicrotask(() => menu?.update());
          return false;
        },
        compositionstart: () => {
          input.startComposition();
          menu?.suspend();
          return false;
        },
        compositionend: (view) => {
          input.endComposition(view);
          queueMicrotask(() => menu?.update());
          return false;
        },
      },
    },
    view(view) {
      input.attach(view);
      menu = new QuickMenu(view, enabled);
      return {
        update: () => menu?.update(),
        destroy: () => {
          input.destroy();
          menu?.destroy();
          menu = null;
        },
      };
    },
  });
}
