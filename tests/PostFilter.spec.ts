import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chromium } from "patchright";
import { PostFilter } from "../PostFilter.js";

test("visits unique post URLs on a profile without a main landmark", async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.TEST_CHROMIUM_PATH,
  });

  try {
    const page = await browser.newPage();
    const profileURL = "https://instagram.test/profile/";
    const yesterday = new Date();
    yesterday.setHours(12, 0, 0, 0);
    yesterday.setDate(yesterday.getDate() - 1);

    const pages = new Map([
      ["/profile/", `
        <div>
          <a href="/accounts/edit/">Edit profile</a>
          <a href="/p/undated/">Undated post</a>
          <a href="/stories/profile/">Stories</a>
          <a href="https://instagram.test/reel/yesterday?source=grid">Yesterday's reel</a>
          <a href="/reel/yesterday/?source=preview">Preview of the same reel</a>
          <a href="https://example.test/p/unrelated/">External link</a>
        </div>
      `],
      ["/p/undated/", "<main><article>Post with no timestamp</article></main>"],
      ["/reel/yesterday/", `
        <main><article><time datetime="${yesterday.toISOString()}">Yesterday</time></article></main>
      `],
    ]);
    const visited: string[] = [];
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (!route.request().isNavigationRequest()) {
        await route.abort();
        return;
      }

      visited.push(url.pathname + url.search);
      if (url.origin !== new URL(profileURL).origin) {
        await route.abort();
        return;
      }

      const html = pages.get(url.pathname);
      await route.fulfill({
        status: html ? 200 : 404,
        contentType: "text/html",
        body: html ?? "",
      });
    });

    const uploads: Array<{ url: string; caption: string; signature: string }> = [];
    await PostFilter(page, profileURL, async (imagePath, caption) => {
      const image = await readFile(imagePath);
      uploads.push({
        url: page.url(),
        caption,
        signature: image.subarray(0, 8).toString("hex"),
      });
    });

    expect(visited).toEqual(["/profile/", "/p/undated/", "/reel/yesterday/"]);
    expect(uploads).toEqual([{
      url: "https://instagram.test/reel/yesterday/",
      caption: "",
      signature: "89504e470d0a1a0a",
    }]);
  } finally {
    await browser.close();
  }
});
