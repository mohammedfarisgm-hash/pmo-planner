import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Browser-test waits that wait for a CONDITION, never for a time.
 *
 * The app is server-rendered and then hydrated by React. Until hydration has run, a field that was filled is reset when
 * React takes over and a click does nothing (there is no handler yet). On a quiet machine hydration is over before the
 * test's first action; on a busy one it is not, and the test fails for a reason that has nothing to do with the app.
 * `hydrated` waits until React has attached itself to the element: the condition that makes it safe to interact.
 */
const REACT_KEYS = ["__reactFiber$", "__reactProps$"];

export async function hydrated(locator: Locator, timeout = 30_000): Promise<void> {
  try {
    await expect
      .poll(
        () =>
          locator.evaluate(
            (el, keys) => Object.keys(el).some((k) => keys.some((p) => k.startsWith(p))),
            REACT_KEYS
          ),
        { message: "waiting for React to hydrate the page", timeout }
      )
      .toBe(true);
  } catch (e) {
    // Say what the page WAS: "it never hydrated" has more than once meant "it was not the page the test expected"
    // (a project another worker had removed gave the not-found page, which has nothing to hydrate).
    const page = locator.page();
    const seen = await page
      .evaluate(() => ({
        title: document.title,
        hasMain: !!document.querySelector("main"),
        text: (document.body?.innerText ?? "").replace(/\s+/g, " ").slice(0, 200),
      }))
      .catch((x) => ({ couldNotLookAtThePage: String(x) }));
    throw new Error(
      `${(e as Error).message}\nThe page at ${page.url()} when it gave up: ${JSON.stringify(seen)}`
    );
  }
}

/** Opens a page and waits until it has been hydrated, so the first fill or click is not lost. */
export async function gotoReady(page: Page, url: string): Promise<void> {
  await page.goto(url);
  // The first visible control of the page content (not the header, which hydrates separately, and not the hidden
  // inputs React adds to a form with a server action, which are not part of the React tree).
  const control = "button, select, textarea, input:not([type=hidden])";
  await hydrated(page.locator(`main :is(${control}), form :is(${control})`).first());
}

/**
 * The longest a dev-server round trip (a server action, or the first compile of a route) may take under load before a
 * test gives up. An assertion that uses it returns the moment it is true: this is a bound on failure, not a delay.
 */
export const SERVER_ROUND_TRIP = 30_000;

/**
 * Waits until the page shows the theme the test asked for (`localStorage.theme`) and no colour transition is still
 * running. axe measures colours: on a cold load the `dark` class can arrive a few milliseconds after the first paint, and
 * buttons then fade to their dark colours for 150 ms; a colour caught in the middle of that fade fails the contrast rule
 * for a reason that is not a defect of the page (found by a probe, Phase 10 slice 7d). A condition, not a delay.
 */
export async function themeSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const want = localStorage.getItem("theme");
          const dark = document.documentElement.classList.contains("dark");
          if ((want === "dark" || want === "light") && (want === "dark") !== dark)
            return "the theme is not applied yet";
          const running = document
            .getAnimations()
            .filter((a) => a instanceof CSSTransition && a.playState === "running").length;
          return running > 0 ? `${running} transitions are running` : "settled";
        }),
      { message: "waiting for the theme and its colour transitions to settle" }
    )
    .toBe("settled");
}
