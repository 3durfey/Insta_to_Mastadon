import type { Page } from "patchright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DateCompare } from "./DateCompare.js";
import { addToMastadon } from "./MastadonAPI.js";

/** Reposts yesterday's posts from the links loaded on an Instagram profile. */
export async function PostFilter(
  page: Page,
  postURL: string,
  publish = addToMastadon,
): Promise<void> {
  let links: string[];
  try {
    await page.goto(postURL, { waitUntil: "domcontentloaded" });
    const postLinks = page
      .getByRole("main")
      .locator('a[href^="/p/"], a[href^="/reel/"], a[href^="/reels/"]');
    await postLinks.first().waitFor({ state: "attached", timeout: 10_000 });
    links = await postLinks.evaluateAll((anchors) =>
      anchors.map((anchor) => (anchor as HTMLAnchorElement).href),
    );
  } catch (error) {
    console.log("Could not load Instagram post links:", postURL, error);
    return;
  }

  const postURLs = new Set(links.map((link) => {
    const url = new URL(link);
    return url.origin + url.pathname;
  }));

  for (const url of postURLs) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const datetime = await page
        .getByRole("main")
        .locator("time[datetime]")
        .first()
        .getAttribute("datetime", { timeout: 10_000 });
      if (!datetime || !DateCompare(datetime)) {
        continue;
      }

      const directory = await mkdtemp(join(tmpdir(), "insta-to-mastodon-"));
      try {
        const imagePath = join(directory, "post.png");
        await page.screenshot({ path: imagePath });
        await publish(imagePath, "");
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    } catch (error) {
      console.log("Could not process Instagram post:", url, error);
    }
  }
}
