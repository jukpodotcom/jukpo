// Pictures and other files in a Note: the image and file Blocks, and every way they get in, by pasting or dropping
// files, pasting a bare image link on an empty line, or the "/" menu. A Note stores only an Attachment ID or a web
// address, never a page-local URL, so the same Note renders on every Device; this module turns IDs into URLs.
import { Extension, mergeAttributes, Node, type Editor, type JSONContent } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { NodeSelection, Plugin, Selection, type Transaction } from "@tiptap/pm/state";
import { ATTACHMENT_MAX_BYTES } from "@jukpo/core/attachment";
import { isUuid } from "@jukpo/core/protocol";
import { mount, unmount } from "svelte";
import type { AttachmentsBridge } from "../../bridge";
import { isSafeOpenExtension } from "../../safe-extensions";
import Icon from "../workspace/Icon.svelte";
import { parseImageFileLink, parseImageLink } from "./embeds";

export type MediaOptions = {
  attachments: AttachmentsBridge;
  /** The Note being edited, which keeps the files added to it. */
  note: { accountId: string; spaceId: string; noteId: string };
  /** Asks for a web image's link; resolves undefined when the writer changes their mind. */
  askImageLink: () => Promise<string | undefined>;
  /** Calls `redraw` whenever the Space may have changed, such as when another Device's file arrived; returns a stop. */
  watchNotes: (redraw: () => void) => () => void;
  /** Hears why a file could not be added, opened, or saved, since the command that asked has already returned. */
  onerror: (error: unknown) => void;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    media: {
      /** Asks for image files on this Device and adds each here. */
      addImage: () => ReturnType;
      /** Asks for a link to a web image and adds it here. */
      addImageLink: () => ReturnType;
      /** Asks for files of any kind and adds each here: an image as a picture, anything else as a file card. */
      addFile: () => ReturnType;
    };
  }
}

const isAttachmentId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

// Copied HTML names the Space its Attachment lives in, so a paste keeps an Attachment only from this Note's own Space.
// Anything else, such as a page from the web or a Note in another Space, could name an Attachment this Space lacks.
function pastedAttachment(element: HTMLElement, spaceId: string): string | null {
  const attachment = element.getAttribute("data-attachment");
  return isUuid(attachment) && element.getAttribute("data-space") === spaceId ? attachment : null;
}

/** A size as people read it, such as "2.4 MB" or "180 kB". */
function formatFileSize(bytes: number): string {
  const megabytes = bytes / 1024 / 1024;
  if (megabytes >= 1) {
    return new Intl.NumberFormat(undefined, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(
      megabytes,
    );
  }
  const kilobytes = Math.max(1, Math.round(bytes / 1024));
  return new Intl.NumberFormat(undefined, { style: "unit", unit: "kilobyte" }).format(kilobytes);
}

// Another Device's Note can name an Attachment before its bytes reach the Server, so a load that fails is tried again
// each time the Space changes, until it succeeds or `stop` is called.
function loadWhenArrived<T>(
  load: () => Promise<T>,
  watchNotes: MediaOptions["watchNotes"],
  loaded: (value: T) => void,
): () => void {
  let done = false;
  let loading = false;
  let unwatch: (() => void) | undefined;
  const stop = () => {
    done = true;
    unwatch?.();
    unwatch = undefined;
  };
  const attempt = () => {
    if (done || loading) return;
    loading = true;
    load().then(
      (value) => {
        loading = false;
        if (done) return;
        stop();
        loaded(value);
      },
      () => {
        loading = false;
        if (!done && unwatch === undefined) unwatch = watchNotes(attempt);
      },
    );
  };
  attempt();
  return stop;
}

function noteImage(options: MediaOptions) {
  const { spaceId } = options.note;
  return Image.extend({
    addAttributes: () => ({
      attachment: { default: null, parseHTML: (element: HTMLElement) => pastedAttachment(element, spaceId) },
      src: {
        default: null,
        parseHTML: (element: HTMLElement) => parseImageLink(element.getAttribute("src") ?? "") ?? null,
      },
      alt: { default: null },
    }),
    parseHTML: () => [
      {
        tag: "img[data-attachment]",
        getAttrs: (element) => (pastedAttachment(element, spaceId) === null ? false : null),
      },
      { tag: "img[src]", getAttrs: (element) => (parseImageLink(element.getAttribute("src") ?? "") ? null : false) },
    ],
    // Copies keep the Attachment ID and its Space and drop any page-local URL.
    renderHTML: ({ node }) => {
      const attachment: unknown = node.attrs.attachment;
      const src = parseImageLink(String(node.attrs.src ?? ""));
      const alt: unknown = node.attrs.alt;
      return [
        "img",
        mergeAttributes(
          isAttachmentId(attachment) ? { "data-attachment": attachment, "data-space": spaceId } : {},
          src === undefined ? {} : { src },
          typeof alt === "string" ? { alt } : {},
        ),
      ];
    },
    addInputRules: () => [],
    // An Attachment still on its way from the Server shows a placeholder until its URL resolves. A web image is
    // fetched without telling its host which page showed it.
    addNodeView: () => (props) => {
      const dom = document.createElement("img");
      dom.draggable = false;
      dom.referrerPolicy = "no-referrer";
      let shown = { attachment: props.node.attrs.attachment, src: props.node.attrs.src };
      let stopLoading = () => {};
      const show = (node: typeof props.node): void => {
        stopLoading();
        const alt: unknown = node.attrs.alt;
        dom.alt = typeof alt === "string" ? alt : "";
        const attachment: unknown = node.attrs.attachment;
        if (isAttachmentId(attachment)) {
          dom.classList.add("arriving");
          stopLoading = loadWhenArrived(
            () => options.attachments.url(options.note.spaceId, attachment),
            options.watchNotes,
            (url) => (dom.src = url),
          );
          return;
        }
        const src = parseImageLink(String(node.attrs.src ?? ""));
        if (src !== undefined) dom.src = src;
        else dom.removeAttribute("src");
      };
      const arrived = () => dom.classList.remove("arriving");
      dom.addEventListener("load", arrived);
      dom.addEventListener("error", arrived);
      show(props.node);
      return {
        dom,
        update: (updated) => {
          if (updated.type !== props.node.type) return false;
          const next = { attachment: updated.attrs.attachment, src: updated.attrs.src };
          if (next.attachment !== shown.attachment || next.src !== shown.src) {
            shown = next;
            show(updated);
          } else {
            const alt: unknown = updated.attrs.alt;
            dom.alt = typeof alt === "string" ? alt : "";
          }
          return true;
        },
        destroy: () => stopLoading(),
      };
    },
  }).configure({ inline: false, allowBase64: false });
}

const fileType = "file";

function element(tag: string, className: string, text = ""): HTMLElement {
  const created = document.createElement(tag);
  created.className = className;
  created.textContent = text;
  return created;
}

function fileCard(options: MediaOptions) {
  const { attachments, note, onerror, watchNotes } = options;
  const saveCopy = (attachment: string) => {
    attachments.saveAs(note.spaceId, attachment).catch(onerror);
  };
  // Only a file type the OS views rather than runs opens; anything else, or one the Device refuses, saves instead.
  const openOrSave = (attachment: string, name: string) => {
    if (!isSafeOpenExtension(name)) {
      saveCopy(attachment);
      return;
    }
    attachments.open(note.spaceId, attachment).then((result) => {
      if (result.kind === "blocked-unsafe-extension") saveCopy(attachment);
    }, onerror);
  };

  return Node.create({
    name: fileType,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    // Ahead of the Blocks' own Enter, which would otherwise replace the selected card with an empty line.
    priority: 1000,

    addAttributes: () => ({
      attachment: {
        default: "",
        parseHTML: (el: HTMLElement) => pastedAttachment(el, note.spaceId) ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({
          "data-attachment": attributes.attachment,
          "data-space": note.spaceId,
        }),
      },
      name: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-name") ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-name": attributes.name }),
      },
      mime: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-mime") ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-mime": attributes.mime }),
      },
      size: {
        default: 0,
        parseHTML: (el: HTMLElement) => Number(el.getAttribute("data-size")) || 0,
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-size": attributes.size }),
      },
    }),

    parseHTML: () => [
      { tag: 'div[data-type="file"]', getAttrs: (el) => (pastedAttachment(el, note.spaceId) === null ? false : null) },
    ],
    renderHTML: ({ node, HTMLAttributes }) => [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "file" }),
      String(node.attrs.name),
    ],
    renderText: ({ node }) => String(node.attrs.name),

    addKeyboardShortcuts() {
      return {
        Enter: ({ editor }) => {
          const { selection } = editor.state;
          if (!(selection instanceof NodeSelection) || selection.node.type.name !== this.name) return false;
          const attachment: unknown = selection.node.attrs.attachment;
          if (isAttachmentId(attachment)) openOrSave(attachment, String(selection.node.attrs.name));
          return true;
        },
      };
    },

    addNodeView() {
      return ({ node }) => {
        const attachment: unknown = node.attrs.attachment;
        const name = String(node.attrs.name) || "Untitled";
        const pdf = node.attrs.mime === "application/pdf";
        const dom = element("div", pdf ? "file-card pdf" : "file-card");
        dom.dataset.type = "file";
        dom.contentEditable = "false";

        // Not a <button>, so clicking keeps the focus in the text, where Enter and Backspace act on the selected card.
        const row = element("div", "file-row");
        row.role = "button";
        row.ariaLabel = isSafeOpenExtension(name) ? `Open ${name}` : `Save a copy of ${name}`;
        row.title = row.ariaLabel;
        const icon = element("span", "file-icon");
        const save = element("button", "file-save");
        save.ariaLabel = `Save a copy of ${name}`;
        save.title = "Save copy";
        save.tabIndex = -1;
        save.addEventListener("mousedown", (event) => event.preventDefault());
        save.addEventListener("click", (event) => {
          event.stopPropagation();
          if (isAttachmentId(attachment)) saveCopy(attachment);
        });
        row.append(icon, element("span", "file-name", name), element("span", "file-size", fileSize(node)), save);
        dom.append(row);
        const icons = [
          mount(Icon, { target: icon, props: { name: "note", icon: pdf ? "file-text" : "file" } }),
          mount(Icon, { target: save, props: { name: "note", icon: "download" } }),
        ];

        const stopLoading =
          pdf && isAttachmentId(attachment)
            ? loadWhenArrived(
                () => attachments.pdfThumbnailUrl(note.spaceId, attachment),
                watchNotes,
                (url) => {
                  if (url === null) return;
                  const page = document.createElement("img");
                  page.className = "file-preview";
                  page.alt = `First page of ${name}`;
                  page.src = url;
                  page.addEventListener("error", () => page.remove());
                  dom.append(page);
                },
              )
            : () => {};
        dom.addEventListener("click", () => {
          if (isAttachmentId(attachment)) openOrSave(attachment, name);
        });

        return {
          dom,
          stopEvent: (event) => event.target instanceof globalThis.Node && save.contains(event.target),
          ignoreMutation: () => true,
          update: (updated) =>
            updated.type === node.type &&
            Object.keys(node.attrs).every((key) => updated.attrs[key] === node.attrs[key]),
          destroy: () => {
            stopLoading();
            for (const mounted of icons) void unmount(mounted);
          },
        };
      };
    },
  });
}

function fileSize(node: { attrs: Record<string, unknown> }): string {
  const size = Number(node.attrs.size);
  return Number.isFinite(size) && size > 0 ? formatFileSize(size) : "";
}

// Adds a Block at the cursor, or in place of `range`, with the cursor on the line below it. A Note that became
// read-only while a file uploaded or a link was asked for gets nothing.
function insertBlock(editor: Editor, content: JSONContent, range?: { from: number; to: number }): void {
  if (editor.isDestroyed || !editor.isEditable) return;
  editor
    .chain()
    .focus()
    .insertContentAt(range ?? editor.state.selection, content)
    .command(({ tr, state }) => {
      const { selection } = tr;
      const paragraph = state.schema.nodes.paragraph;
      if (!(selection instanceof NodeSelection) || paragraph === undefined) return true;
      if (selection.$to.nodeAfter === null) tr.insert(selection.to, paragraph.create());
      tr.setSelection(Selection.near(tr.doc.resolve(selection.to), 1));
      return true;
    })
    .run();
}

// Uploads each file to the Note and adds it, in order, where the cursor was when they were given, followed through every
// edit made while they upload, such as the writer's typing elsewhere or another Device's change. The first file that
// cannot be added stops the rest.
async function addFiles(editor: Editor, options: MediaOptions, files: readonly File[]): Promise<void> {
  const { attachments, note } = options;
  let at = { from: editor.state.selection.from, to: editor.state.selection.to };
  const follow = (event: { transaction: Transaction; appendedTransactions: Transaction[] }) => {
    for (const { mapping } of [event.transaction, ...event.appendedTransactions]) {
      at = { from: mapping.map(at.from), to: mapping.map(at.to) };
    }
  };
  editor.on("transaction", follow);
  try {
    for (const file of files) {
      if (file.size > ATTACHMENT_MAX_BYTES) throw new RangeError("An attachment can be at most 50 MB.");
      const mime = file.type === "" ? "application/octet-stream" : file.type;
      const data = new Uint8Array(await file.arrayBuffer());
      const added = await attachments.add(note.accountId, note.spaceId, note.noteId, { name: file.name, mime, data });
      if (editor.isDestroyed || !editor.isEditable) return;
      const image = mime.startsWith("image/") && mime !== "image/svg+xml";
      insertBlock(
        editor,
        image
          ? { type: "image", attrs: { attachment: added.id, alt: file.name.replace(/\.[^.]*$/, "") } }
          : { type: fileType, attrs: { attachment: added.id, name: file.name, mime, size: file.size } },
        at,
      );
      // The next file goes below this one, where `insertBlock` left the cursor.
      at = { from: editor.state.selection.from, to: editor.state.selection.from };
    }
  } finally {
    editor.off("transaction", follow);
  }
}

function pickFiles(accept: string): Promise<File[]> {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = accept;
  return new Promise((resolve) => {
    input.addEventListener("change", () => resolve([...(input.files ?? [])]));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

// The Block a bare image link pasted on an empty line becomes; any other link stays text.
function embedFor(text: string): JSONContent | undefined {
  const src = parseImageFileLink(text);
  return src === undefined ? undefined : { type: "image", attrs: { src } };
}

/** The image and file Blocks, the paste, drop, and "/" menu commands that add them. */
export const Media = Extension.create<MediaOptions>({
  name: "media",

  addOptions() {
    return {
      attachments: {
        add: () => Promise.reject(new Error("No way to keep a file")),
        get: () => Promise.resolve(undefined),
        url: () => Promise.reject(new Error("No way to show a file")),
        pdfThumbnailUrl: () => Promise.resolve(null),
        open: () => Promise.reject(new Error("No way to open a file")),
        saveAs: () => Promise.reject(new Error("No way to save a file")),
      },
      note: { accountId: "", spaceId: "", noteId: "" },
      askImageLink: () => Promise.resolve(undefined),
      watchNotes: () => () => {},
      onerror: () => {},
    };
  },

  addExtensions() {
    return [noteImage(this.options), fileCard(this.options)];
  },

  addCommands() {
    const { editor, options } = this;
    const pick = (accept: string) => {
      pickFiles(accept)
        .then((files) => {
          if (files.length === 0) editor.commands.focus();
          return addFiles(editor, options, files);
        })
        .catch(options.onerror);
      return true;
    };
    return {
      addImage: () => () => pick("image/*"),
      addFile: () => () => pick(""),
      addImageLink: () => () => {
        options.askImageLink().then((link) => {
          if (editor.isDestroyed) return;
          const src = link === undefined ? undefined : parseImageLink(link);
          if (src === undefined) editor.commands.focus();
          else insertBlock(editor, { type: "image", attrs: { src } });
        }, options.onerror);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    const add = (files: File[]) => {
      addFiles(editor, options, files).catch(options.onerror);
    };
    return [
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (data === null || !view.editable) return false;
            // Office apps put a picture of copied text beside the text itself; only a copied file comes alone.
            if (data.files.length > 0 && !data.types.includes("text/plain")) {
              add([...data.files]);
              return true;
            }
            const { $from, empty } = view.state.selection;
            const embed = embedFor(data.getData("text/plain"));
            const line = $from.parent;
            if (embed === undefined || !empty || line.type.name !== "paragraph" || line.content.size > 0) return false;
            insertBlock(editor, embed, { from: $from.before(), to: $from.after() });
            return true;
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (moved || files.length === 0 || !view.editable) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (at !== null) editor.commands.setTextSelection(at.pos);
            add(files);
            return true;
          },
        },
      }),
    ];
  },
});
