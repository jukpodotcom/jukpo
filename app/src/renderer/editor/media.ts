// Pictures, videos, and other files in a Note: the image, video, and file Blocks, and every way they get in, by pasting
// or dropping files, pasting a bare link on an empty line, or the "/" menu. A Note stores only an Attachment ID or a web
// address, never a page-local URL, so the same Note renders on every Device; this module turns IDs into URLs.
import { Extension, mergeAttributes, Node, type Editor, type JSONContent } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { NodeSelection, Plugin, Selection } from "@tiptap/pm/state";
import { ATTACHMENT_MAX_BYTES } from "@jukpo/core/attachment";
import { mount, unmount } from "svelte";
import { isWebAddress, type AttachmentsBridge } from "../../bridge";
import { isSafeOpenExtension } from "../../safe-extensions";
import Icon from "../workspace/Icon.svelte";
import { parseImageFileLink, parseImageLink, parseVideoLink } from "./embeds";

/** What the "/" menu asks a link for. */
export type LinkKind = "image" | "video";

export type MediaOptions = {
  attachments: AttachmentsBridge;
  /** The Note being edited, which keeps the files added to it. */
  note: { accountId: string; spaceId: string; noteId: string };
  /** Asks for a link of `kind`; resolves undefined when the writer changes their mind. */
  askLink: (kind: LinkKind) => Promise<string | undefined>;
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
      /** Asks for a YouTube, Vimeo, or video file link and adds its player here. */
      addVideo: () => ReturnType;
      /** Asks for files of any kind and adds each here: an image as a picture, anything else as a file card. */
      addFile: () => ReturnType;
    };
  }
}

const isAttachmentId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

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

function noteImage(options: MediaOptions) {
  return Image.extend({
    addAttributes: () => ({
      attachment: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-attachment") },
      src: {
        default: null,
        parseHTML: (element: HTMLElement) => parseImageLink(element.getAttribute("src") ?? "") ?? null,
      },
      alt: { default: null },
    }),
    parseHTML: () => [
      { tag: "img[data-attachment]" },
      { tag: "img[src]", getAttrs: (element) => (parseImageLink(element.getAttribute("src") ?? "") ? null : false) },
    ],
    // Copies keep the Attachment ID and drop any page-local URL.
    renderHTML: ({ node }) => {
      const attachment: unknown = node.attrs.attachment;
      const src = parseImageLink(String(node.attrs.src ?? ""));
      const alt: unknown = node.attrs.alt;
      return [
        "img",
        mergeAttributes(
          isAttachmentId(attachment) ? { "data-attachment": attachment } : {},
          src === undefined ? {} : { src },
          typeof alt === "string" ? { alt } : {},
        ),
      ];
    },
    addInputRules: () => [],
    // An Attachment still on its way from the Server shows a placeholder until its URL resolves.
    addNodeView: () => (props) => {
      const dom = document.createElement("img");
      dom.draggable = false;
      let shown = { attachment: props.node.attrs.attachment, src: props.node.attrs.src };
      const show = (node: typeof props.node): void => {
        const alt: unknown = node.attrs.alt;
        dom.alt = typeof alt === "string" ? alt : "";
        const attachment: unknown = node.attrs.attachment;
        if (isAttachmentId(attachment)) {
          dom.classList.add("arriving");
          options.attachments.url(options.note.spaceId, attachment).then(
            (url) => {
              if (shown.attachment === attachment) dom.src = url;
            },
            (error: unknown) => {
              dom.classList.remove("arriving");
              options.onerror(error);
            },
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
      };
    },
  }).configure({ inline: false, allowBase64: false });
}

const videoType = "video";

// Holds the link as given, so a player jukpo learns later can show links already in Notes.
const VideoBlock = Node.create({
  name: videoType,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    link: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-link") ?? "",
      renderHTML: (attributes: Record<string, unknown>) => ({ "data-link": attributes.link }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-type="video"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-type": "video" })],
  renderText: ({ node }) => String(node.attrs.link),
  addNodeView:
    () =>
    ({ node, editor, getPos }) => {
      const dom = document.createElement("div");
      dom.dataset.type = "video";
      dom.contentEditable = "false";
      const link = String(node.attrs.link);
      // Drawn for a Reader too, since a role can change with the Note open; editor-styles.css hides it from Readers.
      const asLink = document.createElement("button");
      asLink.type = "button";
      asLink.className = "as-link";
      asLink.textContent = "Show as link";
      asLink.addEventListener("click", () => {
        const pos = getPos();
        if (pos !== undefined) showVideoAsLink(editor, { from: pos, to: pos + node.nodeSize }, link);
      });
      dom.append(asLink);
      const text = document.createElement("span");
      text.className = "video-link";
      text.textContent = link;
      dom.append(text);
      const video = parseVideoLink(link);
      if (video?.kind === "file") {
        const player = document.createElement("video");
        player.controls = true;
        player.preload = "metadata";
        player.src = video.src;
        player.title = "Video";
        dom.append(player);
      } else if (video !== undefined) {
        const frame = document.createElement("iframe");
        frame.src = video.embed;
        frame.title = video.kind === "youtube" ? "YouTube video" : "Vimeo video";
        frame.allow = "fullscreen; picture-in-picture; encrypted-media";
        frame.allowFullscreen = true;
        frame.loading = "lazy";
        dom.append(frame);
      }
      return {
        dom,
        stopEvent: (event: Event) =>
          event.target instanceof HTMLMediaElement ||
          (event.target instanceof Element && event.target.closest(".as-link") !== null),
        ignoreMutation: () => true,
        update: (updated) => updated.type === node.type && updated.attrs.link === node.attrs.link,
      };
    },
});

// The video's place becomes a line holding its link, with the cursor after it.
function showVideoAsLink(editor: Editor, range: { from: number; to: number }, link: string): void {
  if (!editor.isEditable) return;
  const marks = isWebAddress(link) ? [{ type: "link", attrs: { href: link } }] : [];
  const line = { type: "paragraph", content: [{ type: "text", text: link, marks }] };
  editor.chain().focus().insertContentAt(range, line).run();
}

const fileType = "file";

function element(tag: string, className: string, text = ""): HTMLElement {
  const created = document.createElement(tag);
  created.className = className;
  created.textContent = text;
  return created;
}

function fileCard(options: MediaOptions) {
  const { attachments, note, onerror } = options;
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
        parseHTML: (el: HTMLElement) => el.getAttribute("data-attachment") ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-attachment": attributes.attachment }),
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

    parseHTML: () => [{ tag: 'div[data-type="file"]' }],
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

        if (pdf && isAttachmentId(attachment)) {
          attachments.pdfThumbnailUrl(note.spaceId, attachment).then(
            (url) => {
              if (url === null) return;
              const page = document.createElement("img");
              page.className = "file-preview";
              page.alt = `First page of ${name}`;
              page.src = url;
              page.addEventListener("error", () => page.remove());
              dom.append(page);
            },
            () => undefined,
          );
        }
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

// Uploads each file to the Note and adds it at the cursor, in order. The first file that cannot be added stops the rest.
async function addFiles(editor: Editor, options: MediaOptions, files: readonly File[]): Promise<void> {
  const { attachments, note } = options;
  for (const file of files) {
    if (file.size > ATTACHMENT_MAX_BYTES) throw new RangeError("An attachment can be at most 50 MB.");
    const mime = file.type === "" ? "application/octet-stream" : file.type;
    const data = new Uint8Array(await file.arrayBuffer());
    const added = await attachments.add(note.accountId, note.spaceId, note.noteId, { name: file.name, mime, data });
    const image = mime.startsWith("image/") && mime !== "image/svg+xml";
    insertBlock(
      editor,
      image
        ? { type: "image", attrs: { attachment: added.id, alt: file.name.replace(/\.[^.]*$/, "") } }
        : { type: fileType, attrs: { attachment: added.id, name: file.name, mime, size: file.size } },
    );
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

// The Block a bare link pasted on an empty line becomes; any other link stays text.
function embedFor(text: string): JSONContent | undefined {
  if (parseVideoLink(text) !== undefined) return { type: videoType, attrs: { link: text.trim() } };
  const src = parseImageFileLink(text);
  return src === undefined ? undefined : { type: "image", attrs: { src } };
}

/** The image, video, and file Blocks, the paste, drop, and "/" menu commands that add them. */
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
      askLink: () => Promise.resolve(undefined),
      onerror: () => {},
    };
  },

  addExtensions() {
    return [noteImage(this.options), VideoBlock, fileCard(this.options)];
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
    const insertAsked = (kind: LinkKind, block: (link: string) => JSONContent | undefined) => () => () => {
      options.askLink(kind).then((link) => {
        if (editor.isDestroyed) return;
        const content = link === undefined ? undefined : block(link);
        if (content === undefined) editor.commands.focus();
        else insertBlock(editor, content);
      }, options.onerror);
      return true;
    };
    return {
      addImage: () => () => pick("image/*"),
      addFile: () => () => pick(""),
      addImageLink: insertAsked("image", (link) => {
        const src = parseImageLink(link);
        return src === undefined ? undefined : { type: "image", attrs: { src } };
      }),
      addVideo: insertAsked("video", (link) =>
        parseVideoLink(link) === undefined ? undefined : { type: videoType, attrs: { link: link.trim() } },
      ),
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
