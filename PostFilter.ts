import type { Page } from "patchright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DateCompare } from "./DateCompare.js";
import { addToMastadon } from "./MastadonAPI.js";

/** Reposts yesterday's posts from the links loaded on an Instagram profile. */
export async function PostFilter(
  page: Page,
  postURL: string,
  publish = addToMastadon,
): Promise<void> {
  const profile = new URL(postURL);
  const profilePath = profile.pathname.replace(/\/$/, "");
  let status: number | undefined;
  let postURLs: string[];
  try {
    const response = await page.goto(postURL, { waitUntil: "domcontentloaded" });
    status = response?.status();
    if (status !== undefined && status >= 400) {
      throw new Error(`Profile request returned HTTP ${status}`);
    }

    // Poll from Node so the page's script policy can stay in effect.
    const deadline = Date.now() + 10_000;
    do {
      postURLs = await page.evaluate(({ origin, pathname }) => {
        if (location.origin !== origin || location.pathname.replace(/\/$/, "") !== pathname) {
          return [];
        }

        const main = document.querySelector('main, [role="main"]');
        const anchors = (main ?? document).querySelectorAll<HTMLAnchorElement>("a[href]");
        const urls = new Set<string>();
        for (const anchor of anchors) {
          if (anchor.origin === origin && /^\/(?:p|reels?)\/[\w-]+\/?$/.test(anchor.pathname)) {
            urls.add(origin + anchor.pathname.replace(/\/?$/, "/"));
          }
        }
        return [...urls];
      }, { origin: profile.origin, pathname: profilePath });

      if (postURLs.length > 0) {
        break;
      }
      await delay(250);
    } while (Date.now() < deadline);

    if (postURLs.length === 0) {
      throw new Error("No post links appeared within 10 seconds");
    }
  } catch (error) {
    const loaded = new URL(page.url());
    console.log("Could not load Instagram post links:", postURL, {
      loadedURL: loaded.protocol.startsWith("http") ? loaded.origin + loaded.pathname : loaded.protocol,
      status,
      reason: error instanceof Error ? error.message : String(error),
    });
    return;
  }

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
