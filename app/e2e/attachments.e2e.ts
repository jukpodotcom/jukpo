import { attachmentBlockTypes, NoteDoc } from "@jukpo/core/note-doc";
import { expect, type Page } from "@playwright/test";
import type { Bridge } from "../src/bridge";
import { launchApp } from "./launch";
import { test, type RunningServer } from "./real-server";
import { confirmRecoveryKey } from "./recovery";

declare global {
  interface Window {
    jukpo?: Bridge;
  }
}

const password = "attachments-pass-1";

async function setUpAdmin(page: Page, server: RunningServer): Promise<void> {
  await page.getByLabel("Server address or invite link").fill(server.origin);
  await page.getByRole("button", { name: "Connect to Server" }).click();
  await page.getByLabel("Setup code").fill(server.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Server name").fill("Studio");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmRecoveryKey(page);
  await expect(page.getByRole("button", { name: "Personal", exact: true })).toBeVisible();
}

/** A one-page, 200 × 100 point PDF filled with a red rectangle, with a correct cross-reference table. */
function redRectanglePdf(): number[] {
  const content = "1 0 0 rg 0 0 200 100 re f";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return [...new TextEncoder().encode(pdf)];
}

type Added = { accountId: string; spaceId: string; noteId: string; attachmentId: string };

/** Adds a file to a new Note and saves a body showing it, as the editor does, so the file uploads. */
async function addAttachment(page: Page, name: string, mime: string, data: number[]): Promise<Added> {
  const added = await page.evaluate(
    async ({ name, mime, data }) => {
      const bridge = window.jukpo;
      if (bridge === undefined) throw new Error("Bridge missing");
      const [entry] = await bridge.workspace.catalog();
      const space = entry?.spaces[0];
      if (entry === undefined || space === undefined) throw new Error("Expected the Personal Space");
      const note = await bridge.workspace.createNote(entry.accountId, space.id, null, `Note for ${name}`);
      const file = await bridge.attachments.add(entry.accountId, space.id, note.id, {
        name,
        mime,
        data: Uint8Array.from(data),
      });
      const snapshot = await bridge.workspace.loadNote(space.id, note.id);
      return {
        accountId: entry.accountId,
        spaceId: space.id,
        noteId: note.id,
        attachmentId: file.id,
        state: [...(snapshot?.state ?? [])],
      };
    },
    { name, mime, data },
  );
  const { state, ...shown } = added;
  const doc = new NoteDoc(Uint8Array.from(state));
  let update: number[] = [];
  doc.onEdit((edit) => {
    update = [...edit];
  });
  doc.blocks = [{ type: attachmentBlockTypes.file, attrs: { attachment: shown.attachmentId, name, mime } }];
  doc.destroy();
  await page.evaluate(
    async ({ accountId, spaceId, noteId, update }) =>
      window.jukpo?.workspace.saveNoteUpdate(accountId, spaceId, noteId, Uint8Array.from(update)),
    { ...shown, update },
  );
  return shown;
}

test("renders PDF thumbnails in isolation and serves Attachments only as passive bytes", async ({ startServer }) => {
  const server = await startServer();
  const app = await launchApp();
  try {
    const { page } = app;
    await setUpAdmin(page, server);

    const pdf = redRectanglePdf();
    const report = await addAttachment(page, "report.pdf", "application/pdf", pdf);
    const thumbUrl = await page.evaluate(
      ({ spaceId, attachmentId }) => window.jukpo?.attachments.pdfThumbnailUrl(spaceId, attachmentId),
      report,
    );
    expect(thumbUrl).toBe(`jukpo-file://pdf-thumb/${report.spaceId}/${report.attachmentId}`);

    const thumb = await app.electron.evaluate(async ({ net, nativeImage }, url) => {
      const res = await net.fetch(url);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      const { width, height } = image.getSize();
      const bitmap = image.toBitmap();
      const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
      return {
        status: res.status,
        type: res.headers.get("content-type"),
        magic: [...bytes.slice(0, 8)],
        width,
        height,
        center: [...bitmap.subarray(center, center + 4)],
      };
    }, thumbUrl ?? "");
    expect(thumb).toMatchObject({ status: 200, type: "image/png", width: 640, height: 320 });
    expect(thumb.magic).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // toBitmap is BGRA: the centre pixel is the PDF's red fill.
    expect(thumb.center).toEqual([0, 0, 255, 255]);

    const shown = await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    }, thumbUrl ?? "");
    expect(shown).toEqual({ width: 640, height: 320 });

    const pdfUrl = await page.evaluate(
      ({ spaceId, attachmentId }) => window.jukpo?.attachments.url(spaceId, attachmentId),
      report,
    );
    const served = await app.electron.evaluate(async ({ net }, url) => {
      const whole = await net.fetch(url);
      const part = await net.fetch(url, { headers: { range: "bytes=0-4" } });
      return {
        status: whole.status,
        type: whole.headers.get("content-type"),
        nosniff: whole.headers.get("x-content-type-options"),
        csp: whole.headers.get("content-security-policy"),
        length: (await whole.arrayBuffer()).byteLength,
        partStatus: part.status,
        partRange: part.headers.get("content-range"),
        partText: await part.text(),
      };
    }, pdfUrl ?? "");
    expect(served).toEqual({
      status: 200,
      type: "application/pdf",
      nosniff: "nosniff",
      csp: "sandbox",
      length: pdf.length,
      partStatus: 206,
      partRange: `bytes 0-4/${pdf.length}`,
      partText: "%PDF-",
    });

    const page2 = [...new TextEncoder().encode("<script>alert(1)</script>")];
    const html = await addAttachment(page, "page.html", "text/html", page2);
    const htmlUrl = await page.evaluate(
      ({ spaceId, attachmentId }) => window.jukpo?.attachments.url(spaceId, attachmentId),
      html,
    );
    const htmlType = await app.electron.evaluate(
      async ({ net }, url) => (await net.fetch(url)).headers.get("content-type"),
      htmlUrl ?? "",
    );
    expect(htmlType).toBe("application/octet-stream");
    expect(
      await page.evaluate(
        ({ spaceId, attachmentId }) => window.jukpo?.attachments.pdfThumbnailUrl(spaceId, attachmentId),
        html,
      ),
    ).toBeNull();
    expect(
      await page.evaluate(({ spaceId, attachmentId }) => window.jukpo?.attachments.open(spaceId, attachmentId), html),
    ).toEqual({ kind: "blocked-unsafe-extension" });

    const program = await addAttachment(page, "invoice.pdf.exe", "application/pdf", pdf);
    expect(
      await page.evaluate(
        ({ spaceId, attachmentId }) => window.jukpo?.attachments.open(spaceId, attachmentId),
        program,
      ),
    ).toEqual({ kind: "blocked-unsafe-extension" });

    const refused = await page.evaluate(async () => {
      try {
        await window.jukpo?.attachments.get("../../etc", "passwd");
        return "accepted";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
    expect(refused).toContain("Unexpected");

    const missing = await app.electron.evaluate(
      async ({ net }, url) => (await net.fetch(url)).status,
      `jukpo-file://attachment/${report.spaceId}/${crypto.randomUUID()}`,
    );
    expect(missing).toBe(404);

    await expect
      .poll(
        async () =>
          (
            await page.evaluate(
              ({ spaceId, attachmentId }) => window.jukpo?.attachments.get(spaceId, attachmentId),
              report,
            )
          )?.state,
      )
      .toBe("ready");
    expect(app.errors).toEqual([]);
  } finally {
    await app.close();
  }
});
