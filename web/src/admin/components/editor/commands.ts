import { baseKeymap, lift, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import type { Command, EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { editorSchema as schema } from './schema';
import { typingHistoryPlugin } from './typing-history';
import { inlineNavigationPlugin } from './inline-navigation';

export type EditorAction =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'highlight'
  | 'heading'
  | 'quote'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'code'
  | 'table'
  | 'rule'
  | 'undo'
  | 'redo';

export function activeMark(state: EditorState, name: string): boolean {
  const mark = schema.marks[name];
  const { from, to, empty, $from } = state.selection;
  return empty ? !!mark.isInSet(state.storedMarks || $from.marks()) : state.doc.rangeHasMark(from, to, mark);
}

function inNode(state: EditorState, name: string): boolean {
  for (let depth = state.selection.$from.depth; depth > 0; depth--)
    if (state.selection.$from.node(depth).type.name === name) return true;
  return false;
}

export function actionActive(state: EditorState, action: EditorAction): boolean {
  const marks = { bold: 'strong', italic: 'em', strike: 'strike', highlight: 'highlight' };
  if (action in marks) return activeMark(state, marks[action as keyof typeof marks]);
  if (action === 'task') {
    for (let depth = state.selection.$from.depth; depth > 0; depth--) {
      const node = state.selection.$from.node(depth);
      if (node.type === schema.nodes.list_item) return node.attrs.checked !== null;
    }
    return false;
  }
  const names = {
    heading: 'heading',
    quote: 'blockquote',
    bullet: 'bullet_list',
    ordered: 'ordered_list',
    code: 'code_block',
    table: 'table',
    task: 'list_item',
  };
  return action in names && inNode(state, names[action as keyof typeof names]);
}

/** GFM cells contain one paragraph; Tab navigates cells and extends the last row. */
function tableTab(backwards = false): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    let tableDepth = 0;
    let cellPos = -1;
    for (let depth = $from.depth; depth > 0; depth--) {
      if ($from.node(depth).type === schema.nodes.table_cell) cellPos = $from.before(depth);
      if ($from.node(depth).type === schema.nodes.table) {
        tableDepth = depth;
        break;
      }
    }
    if (!tableDepth || cellPos < 0) return false;
    const table = $from.node(tableDepth);
    const tableStart = $from.start(tableDepth);
    const cells: number[] = [];
    table.descendants((node, pos) => {
      if (node.type === schema.nodes.table_cell) cells.push(tableStart + pos);
    });
    const index = cells.indexOf(cellPos) + (backwards ? -1 : 1);
    if (index >= 0 && index < cells.length)
      dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, cells[index] + 2)).scrollIntoView());
    else if (!backwards) {
      const last = table.lastChild!;
      const contents = [];
      for (let col = 0; col < last.childCount; col++)
        contents.push(
          schema.nodes.table_cell.create(
            { align: last.child(col).attrs.align, header: false },
            schema.nodes.paragraph.create(),
          ),
        );
      const pos = $from.end(tableDepth);
      const tr = state.tr.insert(pos, schema.nodes.table_row.create(null, contents));
      dispatch?.(tr.setSelection(TextSelection.create(tr.doc, pos + 3)).scrollIntoView());
    }
    return true;
  };
}

export function runAction(view: EditorView, action: EditorAction) {
  if (!view.editable) return;
  let command: Command | undefined;
  switch (action) {
    case 'bold':
      command = toggleMark(schema.marks.strong);
      break;
    case 'italic':
      command = toggleMark(schema.marks.em);
      break;
    case 'strike':
      command = toggleMark(schema.marks.strike);
      break;
    case 'highlight':
      command = toggleMark(schema.marks.highlight);
      break;
    case 'heading':
      command = setBlockType(inNode(view.state, 'heading') ? schema.nodes.paragraph : schema.nodes.heading, {
        level: 2,
      });
      break;
    case 'quote':
      command = inNode(view.state, 'blockquote') ? lift : wrapIn(schema.nodes.blockquote);
      break;
    case 'bullet':
    case 'ordered':
      command = inNode(view.state, action === 'bullet' ? 'bullet_list' : 'ordered_list')
        ? liftListItem(schema.nodes.list_item)
        : wrapInList(schema.nodes[action === 'bullet' ? 'bullet_list' : 'ordered_list']);
      break;
    case 'task': {
      if (!inNode(view.state, 'list_item')) wrapInList(schema.nodes.bullet_list)(view.state, view.dispatch);
      const { $from } = view.state.selection;
      for (let depth = $from.depth; depth > 0; depth--) {
        const item = $from.node(depth);
        if (item.type === schema.nodes.list_item) {
          view.dispatch(
            view.state.tr.setNodeMarkup($from.before(depth), undefined, {
              checked: item.attrs.checked === null ? false : null,
            }),
          );
          break;
        }
      }
      break;
    }
    case 'code':
      command = setBlockType(inNode(view.state, 'code_block') ? schema.nodes.paragraph : schema.nodes.code_block);
      break;
    case 'undo':
      command = undo;
      break;
    case 'redo':
      command = redo;
      break;
    case 'rule':
      view.dispatch(view.state.tr.replaceSelectionWith(schema.nodes.horizontal_rule.create()).scrollIntoView());
      break;
    case 'table': {
      const row = (header: boolean) =>
        schema.nodes.table_row.create(
          null,
          Array.from({ length: 3 }, () => schema.nodes.table_cell.create({ header }, schema.nodes.paragraph.create())),
        );
      view.dispatch(
        view.state.tr.replaceSelectionWith(schema.nodes.table.create(null, [row(true), row(false)])).scrollIntoView(),
      );
      break;
    }
  }
  command?.(view.state, view.dispatch, view);
  view.focus();
}

export function editorPlugins() {
  return [
    history(),
    typingHistoryPlugin(),
    inlineNavigationPlugin(),
    keymap({
      'Mod-z': undo,
      'Mod-Shift-z': redo,
      'Mod-y': redo,
      'Mod-b': toggleMark(schema.marks.strong),
      'Mod-i': toggleMark(schema.marks.em),
      'Mod-`': toggleMark(schema.marks.code),
      Enter: splitListItem(schema.nodes.list_item),
      Tab: (state, dispatch, view) =>
        tableTab()(state, dispatch, view) || sinkListItem(schema.nodes.list_item)(state, dispatch, view),
      'Shift-Tab': (state, dispatch, view) =>
        tableTab(true)(state, dispatch, view) || liftListItem(schema.nodes.list_item)(state, dispatch, view),
      'Mod-Enter': (state, dispatch) => {
        const pos = state.selection instanceof NodeSelection ? state.selection.to : state.selection.$to.after(1);
        const tr = state.tr.insert(pos, schema.nodes.paragraph.create());
        dispatch?.(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
        return true;
      },
    }),
    keymap(baseKeymap),
  ];
}
