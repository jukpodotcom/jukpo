/**
 * The one test that drags with the mouse. It runs alone (see `playwright.config.ts`: its own project, one worker),
 * because the drag library cancels a drag when its window is resized and a window manager that re-fits windows as
 * others open does exactly that when tests run in parallel. Everything else that puts a Space in a folder goes
 * through Move to…, which is also the keyboard's way.
 */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { drag, drawn, dropped, expectRows, folder, newFolder, newSpace, shot, space, undisturbed } from "../support/ui";

test(
  "drag and drop: onto a folder " +
    "or a Space in it goes in; " +
    "onto the heading, Home or " +
    "Move out of folder comes out",
  async () => {
    const { app, close } = await launch();
    try {
      const win = await app.firstWindow();
      for (const name of ["Art", "Biology", "Chemistry"]) await newSpace(win, name);
      await newFolder(win, "Humanities");
      await newFolder(win, "Sciences");

      await drag(win, space(win, "Art"), folder(win, "Humanities"));
      await expectRows(win, ["[Humanities]", "  Art", "[Sciences]", "Biology", "Chemistry"]);

      // Onto a Space that is in a folder: into that folder.
      await drag(win, space(win, "Biology"), space(win, "Art"));
      await expectRows(win, ["[Humanities]", "  Art", "  Biology", "[Sciences]", "Chemistry"]);
      // Folder to folder.
      await drag(win, space(win, "Biology"), folder(win, "Sciences"));
      await expectRows(win, ["[Humanities]", "  Art", "[Sciences]", "  Biology", "Chemistry"]);

      // The dashed row is shown only while a Space that is in a folder is being dragged.
      await expect(win.getByText("Move out of folder")).toHaveCount(0);
      await undisturbed(win, async () => {
        const from = (await space(win, "Biology").boundingBox())!;
        await win.mouse.move(from.x + 40, from.y + from.height / 2);
        await win.mouse.down();
        await win.mouse.move(from.x + 60, from.y + from.height / 2 + 30, { steps: 4 });
        await drawn(win);
        await expect(win.getByText("Move out of folder")).toBeVisible();
        await shot(win, "shell-dragging");
        const out = (await win.getByText("Move out of folder").boundingBox())!;
        await win.mouse.move(out.x + out.width / 2, out.y + out.height / 2, { steps: 8 });
        await drawn(win);
        await win.mouse.up();
        await dropped(win);
      });
      await expectRows(win, ["[Humanities]", "  Art", "[Sciences]", "Biology", "Chemistry"]);
      await expect(win.getByText("Move out of folder")).toHaveCount(0);

      // Onto the heading, onto Home, and onto a Space at the top level: out. A Space not in a folder dropped on nothing
      // stays put.
      await drag(win, space(win, "Art"), win.getByText("Spaces", { exact: true }));
      await expectRows(win, ["[Humanities]", "[Sciences]", "Art", "Biology", "Chemistry"]);
      await drag(win, space(win, "Art"), folder(win, "Sciences"));
      await drag(win, space(win, "Art"), win.getByRole("button", { name: "Home", exact: true }));
      await expectRows(win, ["[Humanities]", "[Sciences]", "Art", "Biology", "Chemistry"]);
      await drag(win, space(win, "Biology"), folder(win, "Sciences"));
      await drag(win, space(win, "Biology"), space(win, "Chemistry"));
      await expectRows(win, ["[Humanities]", "[Sciences]", "Art", "Biology", "Chemistry"]);
    } finally {
      await close();
    }
  },
);
