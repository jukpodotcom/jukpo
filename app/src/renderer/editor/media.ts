// Pictures and other files in a Note: the image and file Blocks, and every way they get in, by pasting or dropping
// files, pasting a bare image link on an empty line, or the "/" menu. A Note stores only an Attachment ID or a web
// address, never a page-local URL, so the same Note renders on every Device; this module turns IDs into URLs.
import { Extension, mergeAttributes, Node, type Editor, type JSONContent } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, Selection } from "@tiptap/pm/state";
import type { NodeView } from "@tiptap/pm/view";
import { ATTACHMENT_MAX_BYTES } from "@jukpo/core/attachment";
import { isUuid } from "@jukpo/core/protocol";
import { mount, unmount } from "svelte";
import type { AttachmentsBridge } from "../../bridge";
import { isSafeOpenExtension } from "../../safe-extensions";
import Icon from "../workspace/Icon.svelte";
import { parseImageFileLink, parseImageLink } from "./embeds";
import { pinPosition, type Pin } from "./pins";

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
// each time the Space changes, until it succeeds or `stop` is called. A change heard while a load is under way may be
// the one that brought the bytes, so a failed load is retried at once if one was heard meanwhile.
function loadWhenArrived<T>(
  load: () => Promise<T>,
  watchNotes: MediaOptions["watchNotes"],
  loaded: (value: T) => void,
): () => void {
  let done = false;
  let loading = false;
  let changedWhileLoading = false;
  const attempt = () => {
    if (done) return;
    if (loading) {
      changedWhileLoading = true;
      return;
    }
    loading = true;
    changedWhileLoading = false;
    load().then(
      (value) => {
        loading = false;
        if (done) return;
        stop();
        loaded(value);
      },
      () => {
        loading = false;
        if (changedWhileLoading) attempt();
      },
    );
  };
  const unwatch = watchNotes(attempt);
  const stop = () => {
    done = true;
    unwatch();
  };
  attempt();
  return stop;
}

function altOf(node: ProseMirrorNode): string {
  const alt: unknown = node.attrs.alt;
  return typeof alt === "string" ? alt : "";
}

// An Attachment still on its way from the Server shows a placeholder until its URL resolves.
function attachmentImageView(options: MediaOptions, node: ProseMirrorNode, attachment: string): NodeView {
  const dom = document.createElement("img");
  dom.draggable = false;
  dom.alt = altOf(node);
  dom.classList.add("arriving");
  const arrived = () => dom.classList.remove("arriving");
  dom.addEventListener("load", arrived);
  dom.addEventListener("error", arrived);
  const stopLoading = loadWhenArrived(
    () => options.attachments.url(options.note.spaceId, attachment),
    options.watchNotes,
    (url) => (dom.src = url),
  );
  return { dom, destroy: stopLoading };
}

// A web image is fetched only once the viewer asks, so opening a Note never tells a web host who read it or when, and
// then without naming the page that showed it. `viewerLoaded` keeps the viewer's answer while the Note stays open.
function webImageView(node: ProseMirrorNode, viewerLoaded: Set<string>): NodeView {
  const src = parseImageLink(String(node.attrs.src ?? ""));
  const dom = element("div", "web-image");
  dom.contentEditable = "false";
  const show = (url: string) => {
    const image = document.createElement("img");
    image.draggable = false;
    image.referrerPolicy = "no-referrer";
    image.alt = altOf(node);
    image.src = url;
    dom.replaceChildren(image);
    dom.classList.add("loaded");
  };
  if (src !== undefined && viewerLoaded.has(src)) {
    show(src);
    return { dom, ignoreMutation: () => true };
  }

  const iconSlot = element("span", "web-image-icon");
  let icon: ReturnType<typeof mount> | undefined = mount(Icon, {
    target: iconSlot,
    props: { name: "note", icon: "image" },
  });
  const forgetIcon = () => {
    if (icon !== undefined) void unmount(icon);
    icon = undefined;
  };
  const host = src === undefined ? "" : new URL(src).hostname;
  const label = element("span", "web-image-label");
  label.append(element("span", "web-image-alt", altOf(node) || "Web image"));
  label.append(element("span", "web-image-host", host || "Not a public https: link"));
  dom.append(iconSlot, label);
  const load = element("button", "web-image-load", "Load image");
  if (src !== undefined) {
    load.title = `Fetch this image from ${host}`;
    load.addEventListener("mousedown", (event) => event.preventDefault());
    load.addEventListener("click", (event) => {
      event.stopPropagation();
      viewerLoaded.add(src);
      forgetIcon();
      show(src);
    });
    dom.append(load);
  }
  return {
    dom,
    stopEvent: (event) => event.target instanceof globalThis.Node && load.contains(event.target),
    ignoreMutation: () => true,
    destroy: forgetIcon,
  };
}

function noteImage(options: MediaOptions) {
  const { spaceId } = options.note;
  const viewerLoaded = new Set<string>();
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
    addNodeView: () => (props) => {
      const attachment: unknown = props.node.attrs.attachment;
      const view = isAttachmentId(attachment)
        ? attachmentImageView(options, props.node, attachment)
        : webImageView(props.node, viewerLoaded);
      return {
        ...view,
        // A different picture, or different words for it, draws afresh.
        update: (updated) =>
          updated.type === props.node.type &&
          ["attachment", "src", "alt"].every((key) => updated.attrs[key] === props.node.attrs[key]),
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

type Range = { from: number; to: number };

// Where the writer asked for a Block, found again after a wait for a file picker, a link, or an upload, through every
// edit made meanwhile, the writer's own or another Device's. Undefined once its line was deleted.
type Target = { range(): Range | undefined; release(): void };

function pinSelection(editor: Editor): Target {
  const { from, to } = editor.state.selection;
  const pins: [Pin, Pin] = [pinPosition(editor, from), pinPosition(editor, to)];
  return {
    range: () => {
      const at = pins[0].at();
      return at === undefined ? undefined : { from: at, to: Math.max(at, pins[1].at() ?? at) };
    },
    release: () => {
      for (const pin of pins) pin.release();
    },
  };
}

// Adds a Block in place of `range`, with the cursor on the line below it, and returns whether it did. A Note that
// closed or became read-only while a file uploaded or a link was asked for gets nothing.
function insertBlock(editor: Editor, content: JSONContent, range: Range): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  return editor
    .chain()
    .focus()
    .insertContentAt(range, content)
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

// Uploads each file to the Note and adds it, in order, at `target`, which it releases. A file whose line was deleted
// meanwhile, or whose Note closed or became read-only, is not added and is discarded, so it never uploads. The first
// file that cannot be added stops the rest.
async function addFiles(editor: Editor, options: MediaOptions, files: readonly File[], target: Target): Promise<void> {
  const { attachments, note } = options;
  try {
    for (const file of files) {
      if (editor.isDestroyed || !editor.isEditable || target.range() === undefined) return;
      if (file.size > ATTACHMENT_MAX_BYTES) throw new RangeError("An attachment can be at most 50 MB.");
      const mime = file.type === "" ? "application/octet-stream" : file.type;
      const data = new Uint8Array(await file.arrayBuffer());
      const added = await attachments.add(note.accountId, note.spaceId, note.noteId, { name: file.name, mime, data });
      const image = mime.startsWith("image/") && mime !== "image/svg+xml";
      const block = image
        ? { type: "image", attrs: { attachment: added.id, alt: file.name.replace(/\.[^.]*$/, "") } }
        : { type: fileType, attrs: { attachment: added.id, name: file.name, mime, size: file.size } };
      const range = target.range();
      if (range === undefined || !insertBlock(editor, block, range)) {
        try {
          await attachments.discard(note.spaceId, added.id);
        } catch {
          // If the session or Space was torn down while staging, startup sweep or account cleanup handles it.
        }
        return;
      }
      // The next file goes below this one, where `insertBlock` left the cursor.
      target.release();
      target = pinSelection(editor);
    }
  } finally {
    target.release();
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
        discard: () => Promise.resolve(),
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
    // Each pins where it was asked for before it waits, since the writer, or another Device, can edit meanwhile. A "/"
    // menu pick runs these before its deletion of the typed "/" lands, which the pin then follows.
    const refocus = () => {
      if (!editor.isDestroyed) editor.commands.focus();
    };
    const pick = (accept: string) => {
      const target = pinSelection(editor);
      pickFiles(accept)
        .then((files) => {
          if (files.length === 0) refocus();
          return addFiles(editor, options, files, target);
        })
        .catch(options.onerror)
        .finally(() => target.release());
      return true;
    };
    return {
      addImage:
        () =>
        ({ dispatch }) =>
          dispatch === undefined ? true : pick("image/*"),
      addFile:
        () =>
        ({ dispatch }) =>
          dispatch === undefined ? true : pick(""),
      addImageLink:
        () =>
        ({ dispatch }) => {
          if (dispatch === undefined) return true;
          const target = pinSelection(editor);
          options
            .askImageLink()
            .then((link) => {
              const src = link === undefined ? undefined : parseImageLink(link);
              const range = target.range();
              if (src === undefined || range === undefined) refocus();
              else insertBlock(editor, { type: "image", attrs: { src } }, range);
            }, options.onerror)
            .finally(() => target.release());
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    const add = (files: File[]) => {
      addFiles(editor, options, files, pinSelection(editor)).catch(options.onerror);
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
