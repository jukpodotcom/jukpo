// To-dos with Obsidian's statuses: open `[ ]`, done `[x]`, cancelled `[-]`, and question `[?]`. Hides how a status is
// typed as Markdown, ticked, or picked from the to-do's status menu, and how its box shows each status.
import { taskAttributes, taskStatusOf, taskStatusOfMarker, type TaskStatus } from "@jukpo/core/note-doc";
import { InputRule, wrappingInputRule } from "@tiptap/core";
import { TaskItem } from "@tiptap/extension-task-item";
import { Fragment } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { blockMenu } from "./block-menu";

const statusChoices: readonly { status: TaskStatus; label: string; icon: string }[] = [
  { status: "todo", label: "To do", icon: "square" },
  { status: "done", label: "Done", icon: "square-check" },
  { status: "cancelled", label: "Cancelled", icon: "square-minus" },
  { status: "question", label: "Question", icon: "circle-help" },
];

// Markdown writes a to-do as a bullet starting "[ ] ", with its status between the brackets.
const marker = /^\s*\[([ xX?-])?\]\s$/;
const statusOfMatch = (match: RegExpMatchArray): TaskStatus => taskStatusOfMarker(match[1] ?? " ") ?? "todo";

// How long a finger rests on a to-do's box before its status menu opens, as a right-click opens it with a mouse.
const longPressMs = 500;

/**
 * Typing "[ ] ", "[x] ", "[-] ", or "[?] " at the start of a bullet turns that one bullet into a to-do, splitting the
 * list around it, and at the start of a to-do gives it that status. Ticking the box makes a to-do done or open again;
 * right-clicking or pressing on the box opens the menu of every status.
 */
export const ToDo = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      status: {
        default: "todo",
        keepOnSplit: false,
        parseHTML: (element) =>
          taskStatusOf({
            checked: element.getAttribute("data-checked") === "true",
            status: element.getAttribute("data-task-status"),
          }),
        renderHTML: (attributes) => ({ "data-task-status": attributes.status }),
      },
    };
  },

  addInputRules() {
    const bulletToDo = new InputRule({
      find: marker,
      handler: ({ state, range, match }) => {
        const { tr } = state;
        const $start = tr.doc.resolve(range.from);
        const { taskList } = state.schema.nodes;
        const firstLine = $start.depth >= 2 && $start.index(-1) === 0;
        const attributes = taskAttributes(statusOfMatch(match));
        if (firstLine && $start.node(-1).type === this.type) {
          tr.delete(range.from, range.to);
          for (const [name, value] of Object.entries(attributes)) tr.setNodeAttribute($start.before(-1), name, value);
          return;
        }
        const inBullet = firstLine && $start.node(-1).type.name === "listItem";
        if (taskList === undefined || !inBullet || $start.node(-2).type.name !== "bulletList") return null;
        const list = $start.node(-2);
        const index = $start.index(-2);
        const line = $start.parent.cut(range.to - $start.start());
        const content = $start.node(-1).content.replaceChild(0, line);
        const bullets = (from: number, to: number) => list.copy(Fragment.from(list.children.slice(from, to)));
        const before = index > 0 ? [bullets(0, index)] : [];
        const after = index < list.childCount - 1 ? [bullets(index + 1, list.childCount)] : [];
        const toDo = taskList.create(null, this.type.create(attributes, content));
        const listStart = $start.before(-2);
        const toDoStart = listStart + (before[0]?.nodeSize ?? 0);
        tr.replaceWith(listStart, $start.after(-2), [...before, toDo, ...after]);
        const joins = tr.steps.length;
        // A to-do list right before or after takes the new to-do in, as TaskItem's own rule does.
        const betweenToDos = (pos: number) => {
          const $pos = tr.doc.resolve(pos);
          return $pos.nodeBefore?.type === taskList && $pos.nodeAfter?.type === taskList;
        };
        const toDoEnd = toDoStart + toDo.nodeSize;
        if (betweenToDos(toDoEnd)) tr.join(toDoEnd);
        if (betweenToDos(toDoStart)) tr.join(toDoStart);
        tr.setSelection(TextSelection.create(tr.doc, tr.mapping.slice(joins).map(toDoStart + 3)));
      },
    });
    const lineToDo = wrappingInputRule({
      find: marker,
      type: this.type,
      getAttributes: (match) => taskAttributes(statusOfMatch(match)),
    });
    return [bulletToDo, lineToDo];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const item = document.createElement("li");
      item.dataset.type = this.name;
      const box = document.createElement("label");
      box.contentEditable = "false";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.setAttribute("aria-haspopup", "menu");
      const content = document.createElement("div");
      const menu = blockMenu("To-do status", item);
      box.append(checkbox);
      item.append(box, content, menu.element);

      let shown = node;
      let longPress: number | undefined;
      let clearPressedLong: number | undefined;
      let pressedLong = false;

      const write = (status: TaskStatus) => {
        const pos = getPos();
        if (typeof pos !== "number" || !editor.isEditable) return;
        const { tr } = editor.state;
        for (const [name, value] of Object.entries(taskAttributes(status))) tr.setNodeAttribute(pos, name, value);
        editor.view.dispatch(tr);
      };

      const visibleWords = () => {
        const first = shown.firstChild;
        if (first === null) return "";
        let text = "";
        first.descendants((child) => {
          if (child.isText && !child.marks.some((mark) => mark.type.name === "hiddenComment")) {
            text += child.text ?? "";
          }
          return child.type.name !== "hiddenCommentBlock";
        });
        return text.trim();
      };

      const draw = () => {
        const status = taskStatusOf(shown.attrs);
        item.dataset.checked = String(status === "done");
        item.dataset.taskStatus = status;
        checkbox.checked = status === "done";
        if (!editor.isEditable) menu.close();
        const words = visibleWords() || "empty task item";
        const named = status === "cancelled" || status === "question" ? ` (${status})` : "";
        checkbox.setAttribute("aria-label", `Task item checkbox for ${words}${named}`);
      };

      const openMenu = () => {
        if (!editor.isEditable) return;
        const status = taskStatusOf(shown.attrs);
        menu.open([
          statusChoices.map((choice) => ({
            ...choice,
            checked: choice.status === status,
            pick: () => write(choice.status),
          })),
        ]);
      };

      const cancelTimer = () => {
        window.clearTimeout(longPress);
        longPress = undefined;
      };

      const endPress = () => {
        cancelTimer();
        if (pressedLong) {
          window.clearTimeout(clearPressedLong);
          clearPressedLong = window.setTimeout(() => {
            pressedLong = false;
            clearPressedLong = undefined;
          }, 0);
        }
      };

      checkbox.addEventListener("mousedown", (event) => event.preventDefault());
      checkbox.addEventListener("click", (event) => {
        // A long press opened the menu, so the tap that ends it ticks nothing.
        if (pressedLong) event.preventDefault();
        pressedLong = false;
      });
      checkbox.addEventListener("change", () => {
        if (editor.isEditable) write(checkbox.checked ? "done" : "todo");
        else draw();
      });
      box.addEventListener("contextmenu", (event) => {
        if (!editor.isEditable) return;
        event.preventDefault();
        cancelTimer();
        openMenu();
      });
      box.addEventListener("pointerdown", (event) => {
        if (event.pointerType !== "touch" || !editor.isEditable) return;
        pressedLong = false;
        window.clearTimeout(clearPressedLong);
        clearPressedLong = undefined;
        cancelTimer();
        longPress = window.setTimeout(() => {
          longPress = undefined;
          pressedLong = true;
          openMenu();
        }, longPressMs);
      });
      for (const end of ["pointerup", "pointercancel", "pointerleave"] as const) box.addEventListener(end, endPress);
      editor.on("update", draw);
      draw();

      return {
        dom: item,
        contentDOM: content,
        stopEvent: (event) => event.target instanceof globalThis.Node && !content.contains(event.target),
        ignoreMutation: (mutation) => mutation.type !== "selection" && !content.contains(mutation.target),
        update: (updated) => {
          if (updated.type !== this.type) return false;
          shown = updated;
          draw();
          return true;
        },
        destroy: () => {
          editor.off("update", draw);
          cancelTimer();
          window.clearTimeout(clearPressedLong);
          menu.close();
        },
      };
    };
  },
});
